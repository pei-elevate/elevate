"""The whole process through the API, from the permit to the approved re-inspection (ELEV-68).

The rules of each step have their own tests. This one checks that each step leaves what the
next one needs, with the requests coming from the real app/mydoc-fake.
"""

import importlib.util
from contextlib import nullcontext
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, User, UserRole
from api.config import settings
from api.elevators.models import ReferenceCounter
from api.mydoc.client import fetch_registos
from api.mydoc.poller import PollState, run_once
from api.mydoc.schemas import LOCAL_TIME
from api.mydoc.service import Kind

MYDOC_FAKE = Path(__file__).parents[2] / "mydoc-fake" / "main.py"

URBAN = UserRole.URBAN_PLANNING
MANAGER = UserRole.MUNICIPAL_MANAGER
MAINTENANCE = UserRole.MAINTENANCE
INSPECTION = UserRole.INSPECTION

ELEVATOR = {
    "address": "Rua Nova 1",
    "postal_code": "3800-100",
    "parish": "Esgueira",
    "owner_name": "Condomínio Rua Nova",
    "owner_nif": "900000099",
    "owner_email": "rua.nova@ex.pt",
}


@pytest.fixture
def mydoc() -> TestClient:
    """The fake MyDoc, in memory and without its initial requests."""
    spec = importlib.util.spec_from_file_location("mydoc_fake", MYDOC_FAKE)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.app.state.data_file = None
    module.app.state.registos = []
    return TestClient(module.app)


@pytest.fixture
def users(db: Session) -> None:
    maintenance = MaintenanceCompany(name="Elevar, Lda.")
    inspection = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2025, 1, 1))
    db.add_all([maintenance, inspection, ReferenceCounter(prefix="01.05", last_number=285)])
    db.flush()
    companies = {
        MAINTENANCE: {"maintenance_company_id": maintenance.id},
        INSPECTION: {"inspection_company_id": inspection.id},
    }
    db.add_all(
        User(
            external_id=role.value,
            name=role.value,
            email=f"{role.value}@ex.pt",
            role=role,
            **companies.get(role, {}),
        )
        for role in [URBAN, MANAGER, MAINTENANCE, INSPECTION]
    )
    db.flush()


def test_from_the_permit_to_the_approved_reinspection(
    client: TestClient,
    db: Session,
    users: None,
    mydoc: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "reports_dir", tmp_path)
    today = datetime.now(LOCAL_TIME).date()
    polling = PollState()

    def call(role: UserRole, method: str, path: str, **body):
        response = client.request(method, f"/api{path}", headers={"X-User-Id": role.value}, **body)
        assert response.is_success, response.text
        return response.json()

    def permit_status() -> str:
        [permit] = call(MANAGER, "GET", "/permits")
        return permit["status"]

    def certificate() -> str:
        return call(MANAGER, "GET", f"/elevators/{elevator['id']}")["certificate_status"]

    def failed_inspection() -> dict:
        [failed] = call(MAINTENANCE, "GET", "/inspections/failed")["items"]
        return failed

    def ask_mydoc(request: httpx.Request) -> httpx.Response:
        answer = mydoc.get(request.url.raw_path.decode())
        return httpx.Response(answer.status_code, content=answer.content)

    def request_in_mydoc(kind: str) -> None:
        """The owner submits the form in MyDoc and Elevate's next polling cycle reads it."""
        form = {"registo": elevator["internal_reference"], "tipo_inspecao": kind}
        assert mydoc.post("/registos", json=form).status_code == 201
        outcomes = run_once(
            lambda since: fetch_registos(
                since,
                base_url="http://mydoc",
                timeout=1,
                transport=httpx.MockTransport(ask_mydoc),
            ),
            lambda: nullcontext(db),
            polling,
        )
        assert outcomes[-1].kind == Kind.CREATED, outcomes[-1].reason

    def inspect(**result: str) -> None:
        """The inspection company schedules the only request it has to schedule, and submits
        its result."""
        path = "/inspections/assigned?status=awaiting_scheduling"
        [request] = call(INSPECTION, "GET", path)["items"]
        url = f"/inspections/requests/{request['id']}"
        scheduled_at = f"{today + timedelta(days=1)}T10:00:00"
        call(INSPECTION, "POST", f"{url}/schedule", json={"scheduled_at": scheduled_at})
        call(
            INSPECTION,
            "POST",
            f"{url}/result",
            data={"performed_date": today.isoformat(), **result},
            files={"report": ("relatorio.pdf", b"%PDF-1.4\n%%EOF\n", "application/pdf")},
        )

    # The permit waits for its elevator, which is registered and approved.
    permit = {"permit_number": "200/2026", "permit_date": "2026-01-02", "num_elevators": 1}
    call(URBAN, "POST", "/permits", json=ELEVATOR | permit)
    assert permit_status() == "missing"

    registration = {"owner_type": "condominium", "service_date": "2026-02-01"}
    elevator = call(MAINTENANCE, "POST", "/registrations", json=ELEVATOR | registration)
    assert permit_status() == "pending"

    elevator = call(
        MANAGER,
        "POST",
        f"/registrations/{elevator['id']}/approve",
        json={"permit_id": elevator["permit"]["id"]},
    )
    assert permit_status() == "registered"
    assert certificate() == "not_inspected"

    # The first inspection fails and the maintenance company corrects it.
    request_in_mydoc("periodic")
    inspect(result="failed", nonconformities="Porta de patamar sem encravamento.")
    assert certificate() == "failed"
    failed = failed_inspection()
    assert failed["substatus"] == "awaiting_correction"

    notes = {"correction_notes": "Encravamento substituído."}
    call(MAINTENANCE, "POST", f"/inspections/failed/{failed['id']}/resolve", json=notes)
    assert failed_inspection()["substatus"] == "awaiting_reinspection_request"

    # The re-inspection passes.
    request_in_mydoc("reinspection")
    assert failed_inspection()["substatus"] == "reinspection_in_progress"
    inspect(result="approved", valid_until=(today + timedelta(days=730)).isoformat())
    assert failed_inspection()["substatus"] == "reinspection_approved"
    assert certificate() == "valid"
