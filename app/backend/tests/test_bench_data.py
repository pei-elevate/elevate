"""The bench volume used to measure the endpoints (ELEV-92, ELEV-94)."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import User
from api.elevators import views
from scripts.bench.data import BENCH_USERS, load

TODAY = date(2026, 12, 5)


def test_loads_the_volume(db: Session):
    counts = load(db, 50, TODAY)

    assert counts["elevators_approved"] == 50
    assert counts["elevators_pending"] == 1
    assert counts["bench_users"] == 4
    # Every inspected elevator (four in five) keeps its seed request plus two older ones, and
    # the open requests are the waiting ones (i % 10 == 0, five) and the scheduled ones
    # (i % 20 == 5, three).
    assert counts["requests"] == 50 * 4 // 5 * 3 + 5 + 3
    assert counts["inspections"] == 50 * 4 // 5 * 3


def test_running_again_gives_the_same_counts(db: Session):
    first = load(db, 30, TODAY)
    second = load(db, 30, TODAY)

    assert second == first


def test_the_small_owner_has_two_elevators(db: Session):
    load(db, 50, TODAY)
    owner = db.scalar(select(User).where(User.external_id == BENCH_USERS["owner_small"]))

    assert len(views.list_elevators(db, owner, TODAY)) == 2
