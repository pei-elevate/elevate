"""Times the list endpoints at a bench volume, to measure ELEV-92 and ELEV-94.

Run it by hand, in the backend container, with the stack up and after the normal seed:

    docker compose exec backend python -m api.seed
    docker compose exec backend python -m scripts.bench.data --count 2000
    docker compose exec backend python -m scripts.bench.measure --label before --count 2000

The API runs in-process through FastAPI's TestClient against the development database, so the
numbers are the server's work without the network. Each endpoint gets 3 warm-up calls (thrown
away) and 30 timed ones; every call is counted in SQL statements, response bytes and, when the
response is a page, its total. It writes scripts/bench/results/<label>-<count>.md and prints
the same table. Development only: it needs the bench volume loaded.
"""

import argparse
import math
import time
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.engine import Engine

from api.database import engine
from api.main import app
from scripts.bench.data import BENCH_USERS

# Every route of the app sits behind this prefix (api.main).
API_PREFIX = "/api"
WARM_UP = 3
SAMPLES = 30
# Flagged in the table: a 30 000 request above 100 ms p50 is what a cache has to fix.
OUTLIER_VOLUME = 30000
OUTLIER_MS = 100.0

# Profile to the paths it loads in the app, copied from the ELEV-92 plan.
MATRIX: dict[str, tuple[str, ...]] = {
    "manager": (
        "/elevators?size=10",
        "/elevators?size=10&q=rua",
        "/elevators?size=10&sort=valid_until&dir=asc",
        "/elevators?size=10&page=50",
        "/elevators/counts",
        "/elevators/filters",
        "/elevators/indicators",
        "/elevators/calendar?year=2026&month=12",
        "/elevators/calendar/months?year=2026",
        "/elevators/{id}",
        "/elevators/{id}/inspections",
        "/elevators/{id}/notices",
        "/inspections/requests?size=10",
        "/inspections/requests?sort=submitted_at&dir=desc&size=5&open=true",
        "/inspections/requests/counts",
        "/inspections/failed?size=10",
        "/registrations",
        "/permits",
    ),
    "owner": (
        "/elevators?size=10",
        "/elevators?sort=urgency&size=5",
        "/elevators/counts",
        "/elevators/{id}",
        "/inspections/requests?size=10",
        "/inspections/requests/counts",
    ),
    "owner_small": (
        "/elevators?size=10",
        "/elevators?sort=urgency&size=5",
        "/elevators/counts",
        "/elevators/{id}",
        "/inspections/requests?size=10",
        "/inspections/requests/counts",
    ),
    "maintenance": (
        "/elevators?size=10",
        "/elevators?sort=urgency&size=5",
        "/elevators/counts",
        "/elevators/filters",
        "/inspections/failed?size=10",
        "/registrations?status=pending_approval&status=rejected",
    ),
    "inspection": ("/inspections/assigned?size=10", "/inspections/assigned/counts"),
}


@dataclass(frozen=True)
class PageLoad:
    """A screen of the frontend, as the requests it makes on opening."""

    name: str
    profile: str
    paths: tuple[str, ...]


# Summed into one row per page: what the user waits for is every request it fires.
PAGE_LOADS: tuple[PageLoad, ...] = (
    PageLoad(
        name="elevators",
        profile="manager",
        paths=("/elevators?size=10", "/elevators/counts", "/elevators/filters"),
    ),
    PageLoad(
        name="dashboard",
        profile="manager",
        paths=(
            "/elevators/counts",
            "/elevators/indicators",
            "/elevators/calendar?year=2026&month=12",
            "/inspections/requests?sort=submitted_at&dir=desc&size=5&open=true",
        ),
    ),
    PageLoad(name="elevators", profile="owner", paths=("/elevators?size=10", "/elevators/counts")),
    PageLoad(
        name="elevators",
        profile="owner_small",
        paths=("/elevators?size=10", "/elevators/counts"),
    ),
    PageLoad(
        name="elevators",
        profile="maintenance",
        paths=(
            "/elevators?size=10",
            "/elevators/counts",
            "/elevators/filters",
        ),
    ),
    PageLoad(
        name="dashboard",
        profile="maintenance",
        paths=(
            "/elevators?sort=urgency&size=5",
            "/elevators/counts",
        ),
    ),
)

COLUMNS = (
    "volume",
    "profile",
    "path",
    "p50 ms",
    "p95 ms",
    "max ms",
    "SQL",
    "bytes",
    "total",
    "outlier",
)
EMPTY_CELL = "-"
OUTLIER_MARK = "\u26a0"

# Lists that carry the bench volume itself: an empty one means the run has nothing to time.
# The per-elevator lists are not here; an elevator without inspections or notices is normal.
REQUIRED_LISTS = ("/registrations", "/permits")


@dataclass(frozen=True)
class Measurement:
    """What one endpoint cost, from the timed calls only."""

    path: str
    p50: float
    p95: float
    longest: float
    statements: int
    size: int
    total: int | None


@dataclass(frozen=True)
class Row:
    """One line of the table: an endpoint, or a page load summing its endpoints."""

    volume: int
    profile: str
    path: str
    p50: float
    p95: float | None
    longest: float | None
    statements: int
    size: int
    total: int | None
    outlier: bool


class StatementCounter:
    """Counts the SQL statements the engine runs, reset before each call."""

    def __init__(self, target: Engine) -> None:
        self.count = 0
        event.listen(target, "before_cursor_execute", self._count)

    def reset(self) -> None:
        self.count = 0

    def _count(self, *_args: object) -> None:
        self.count += 1


def headers(profile: str) -> dict[str, str]:
    """Who the request is for: the provisional X-User-Id of the bench user."""
    return {"X-User-Id": BENCH_USERS[profile]}


def percentile(values: Sequence[float], fraction: float) -> float:
    """Nearest-rank percentile of the samples, so a p95 is always a call that happened."""
    ordered = sorted(values)
    rank = max(1, min(len(ordered), math.ceil(len(ordered) * fraction)))
    return ordered[rank - 1]


def payload_of(response: httpx.Response) -> object:
    """The decoded body, or None when the response carries no JSON."""
    if "json" not in response.headers.get("content-type", ""):
        return None
    return response.json()


def check_status(response: httpx.Response, profile: str, path: str) -> None:
    """Stop the run unless the profile may see this endpoint and it has volume to show.

    A 401, 403 or 422 would otherwise be timed as if it were fast, and a list filtered down to
    an empty scope as if pagination did the work.
    """
    if response.status_code != httpx.codes.OK:
        raise SystemExit(f"{profile} {path}: HTTP {response.status_code}: {response.text[:500]}")
    payload = payload_of(response)
    empty = (isinstance(payload, dict) and payload.get("total") == 0) or (
        isinstance(payload, list) and not payload and path.partition("?")[0] in REQUIRED_LISTS
    )
    if empty:
        raise SystemExit(f"{profile} {path}: the list is empty; is the bench volume loaded?")


def measure(client: TestClient, counter: StatementCounter, profile: str, path: str) -> Measurement:
    """Time one endpoint: WARM_UP calls thrown away, then SAMPLES calls recorded."""
    url = f"{API_PREFIX}{path}"
    request_headers = headers(profile)
    for _ in range(WARM_UP):
        check_status(client.get(url, headers=request_headers), profile, path)

    durations: list[float] = []
    statements = 0
    size = 0
    total: int | None = None
    for _ in range(SAMPLES):
        counter.reset()
        started = time.perf_counter()
        response = client.get(url, headers=request_headers)
        durations.append((time.perf_counter() - started) * 1000)
        check_status(response, profile, path)
        payload = payload_of(response)
        total = payload.get("total") if isinstance(payload, dict) else None
        statements = counter.count
        size = len(response.content)

    return Measurement(
        path=path,
        p50=percentile(durations, 0.50),
        p95=percentile(durations, 0.95),
        longest=max(durations),
        statements=statements,
        size=size,
        total=total,
    )


def resolve_elevator(client: TestClient, profile: str) -> int:
    """The id of the first elevator the profile sees, for the paths that take one."""
    path = "/elevators?size=1"
    response = client.get(f"{API_PREFIX}{path}", headers=headers(profile))
    check_status(response, profile, path)
    return response.json()["items"][0]["id"]


def is_outlier(volume: int, p50: float) -> bool:
    """A 30 000 request above 100 ms p50 is an outlier; quieter volumes are not judged."""
    return volume == OUTLIER_VOLUME and p50 > OUTLIER_MS


def row_of(volume: int, profile: str, found: Measurement) -> Row:
    return Row(
        volume=volume,
        profile=profile,
        path=found.path,
        p50=found.p50,
        p95=found.p95,
        longest=found.longest,
        statements=found.statements,
        size=found.size,
        total=found.total,
        outlier=is_outlier(volume, found.p50),
    )


def page_row(volume: int, page: PageLoad, parts: Iterable[Measurement]) -> Row:
    """A page load: the sum of the requests the page makes on opening.

    Only the p50 and the SQL are summed. A p95 or a max taken across the separate requests of
    a page would not be a page percentile, so those columns stay empty.
    """
    found = list(parts)
    p50 = sum(part.p50 for part in found)
    return Row(
        volume=volume,
        profile=page.profile,
        path=f"page {page.name} ({len(found)} requests)",
        p50=p50,
        p95=None,
        longest=None,
        statements=sum(part.statements for part in found),
        size=sum(part.size for part in found),
        total=None,
        outlier=is_outlier(volume, p50),
    )


def render(rows: Iterable[Row]) -> str:
    """The Markdown table the report uses, also printed to the screen."""
    lines = [
        "| " + " | ".join(COLUMNS) + " |",
        "|" + "|".join("---" for _ in COLUMNS) + "|",
    ]
    lines.extend(_row_line(row) for row in rows)
    return "\n".join(lines)


def _row_line(row: Row) -> str:
    cells = (
        str(row.volume),
        row.profile,
        row.path,
        _ms(row.p50),
        _ms(row.p95),
        _ms(row.longest),
        str(row.statements),
        str(row.size),
        EMPTY_CELL if row.total is None else str(row.total),
        OUTLIER_MARK if row.outlier else "",
    )
    return "| " + " | ".join(cells) + " |"


def _ms(value: float | None) -> str:
    """A millisecond cell, or the empty mark when the row has no such percentile."""
    return EMPTY_CELL if value is None else f"{value:.1f}"


def results_path(label: str, count: int) -> Path:
    """scripts/bench/results/<label>-<count>.md, next to this module."""
    return Path(__file__).resolve().parent / "results" / f"{label}-{count}.md"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--label", required=True, help="run name, e.g. before or after a cache")
    parser.add_argument("--count", type=int, required=True, help="elevators in the bench volume")
    args = parser.parse_args()

    counter = StatementCounter(engine)
    # No `with`: entering TestClient runs the lifespan, and its reminder scheduler and MyDoc
    # poller would add their queries to the counts.
    client = TestClient(app)

    rows: list[Row] = []
    measured: dict[tuple[str, str], Measurement] = {}
    for profile, paths in MATRIX.items():
        elevator = resolve_elevator(client, profile) if any("{id}" in p for p in paths) else None
        for template in paths:
            path = template.format(id=elevator)
            found = measure(client, counter, profile, path)
            measured[profile, path] = found
            rows.append(row_of(args.count, profile, found))

    rows.extend(
        page_row(args.count, page, (measured[page.profile, p] for p in page.paths))
        for page in PAGE_LOADS
    )

    table = render(rows)
    destination = results_path(args.label, args.count)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(f"{table}\n", encoding="utf-8")
    print(table)
    print(f"\nWritten to {destination}")


if __name__ == "__main__":
    main()
