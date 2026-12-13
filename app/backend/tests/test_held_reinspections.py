"""A re-inspection requested before the correction is confirmed is held from the inspection
company until the maintenance company confirms it (ELEV-76). The owner and the municipal
manager see it all along."""

from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, User, UserRole
from api.elevators.models import Elevator, EquipmentType
from api.inspections.models import (
    FailedInspectionStatus,
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)

INSPECTION = {"X-User-Id": "inspection"}
MAINTENANCE = {"X-User-Id": "maintenance"}
OWNER = {"X-User-Id": "owner"}
MANAGER = {"X-User-Id": "manager"}
LISBON = ZoneInfo("Europe/Lisbon")


@pytest.fixture(autouse=True)
def reports_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The PDFs go to a temporary folder instead of the Docker volume."""
    from api.config import settings

    monkeypatch.setattr(settings, "reports_dir", tmp_path / "reports")
    return tmp_path / "reports"


@dataclass
class Requests:
    held: InspectionRequest  # re-inspection of a failure still awaiting correction
    released: InspectionRequest  # re-inspection of a failure already corrected
    periodic: InspectionRequest
    pending_failure: Inspection


def user(external_id: str, role: UserRole, **fields) -> User:
    return User(
        external_id=external_id,
        name=external_id,
        email=f"{external_id}@ex.pt",
        role=role,
        **fields,
    )


@pytest.fixture
def requests(db: Session) -> Requests:
    maintenance = MaintenanceCompany(name="Elevar, Lda.", email="geral@elevar.pt")
    owner = Owner(name="Condomínio da Pega", nif="900000001", email="owner@ex.pt")
    inspector = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2026, 1, 1))
    db.add_all([maintenance, owner, inspector])
    db.flush()
    db.add_all(
        [
            user("inspection", UserRole.INSPECTION, inspection_company_id=inspector.id),
            user("maintenance", UserRole.MAINTENANCE, maintenance_company_id=maintenance.id),
            user("owner", UserRole.OWNER, owner_id=owner.id),
            user("manager", UserRole.MUNICIPAL_MANAGER),
        ]
    )

    def elevator(reference: str) -> Elevator:
        return Elevator(
            internal_reference=reference,
            owner_id=owner.id,
            maintenance_company_id=maintenance.id,
            address=f"Rua {reference}",
            postal_code="3810-000",
            parish="Esgueira",
            service_date=date(2020, 1, 1),
        )

    pending_lift, resolved_lift, periodic_lift = (
        elevator("01.05.0285"),
        elevator("01.05.0231"),
        elevator("01.05.0079"),
    )
    db.add_all([pending_lift, resolved_lift, periodic_lift])
    db.flush()

    def request(number: str, on: Elevator, type_: RequestType, **fields) -> InspectionRequest:
        made = InspectionRequest(
            process_number=number,
            elevator_id=on.id,
            inspection_company_id=inspector.id,
            type=type_,
            equipment_type=EquipmentType.ELEVATOR,
            status=fields.pop("status", RequestStatus.AWAITING_SCHEDULING),
            submitted_at=datetime(2026, 12, 1),
            **fields,
        )
        db.add(made)
        db.flush()
        return made

    def failed(number: str, on: Elevator, status: FailedInspectionStatus) -> Inspection:
        done = request(number, on, RequestType.PERIODIC, status=RequestStatus.COMPLETED)
        inspection = Inspection(
            request_id=done.id,
            performed_date=date(2026, 11, 27),
            result=InspectionResult.FAILED,
            correction_deadline=date(2026, 12, 27),
            nonconformities="Iluminação da cabina insuficiente.",
            failed_status=status,
            report_file=f"{number[-4:]}.pdf",
        )
        db.add(inspection)
        db.flush()
        return inspection

    pending = failed("2026/0385", pending_lift, FailedInspectionStatus.ACTION_REQUIRED)
    resolved = failed("2026/0270", resolved_lift, FailedInspectionStatus.RESOLVED)
    return Requests(
        held=request(
            "2026/0410", pending_lift, RequestType.REINSPECTION, original_inspection_id=pending.id
        ),
        released=request(
            "2026/0411", resolved_lift, RequestType.REINSPECTION, original_inspection_id=resolved.id
        ),
        periodic=request("2026/0412", periodic_lift, RequestType.PERIODIC),
        pending_failure=pending,
    )


def numbers(response) -> set[str]:
    return {r["process_number"] for r in response.json()["items"]}


def test_the_inspection_company_does_not_see_a_held_reinspection(
    client: TestClient, requests: Requests
):
    response = client.get("/api/inspections/assigned", headers=INSPECTION)

    assert "2026/0410" not in numbers(response)
    assert {"2026/0411", "2026/0412"} <= numbers(response)


def test_a_held_reinspection_is_not_counted(client: TestClient, requests: Requests):
    counts = client.get("/api/inspections/assigned/counts", headers=INSPECTION).json()

    # The open ones: the released re-inspection and the periodic request, not the held one.
    assert counts["by_status"]["awaiting_scheduling"] == 2


def test_a_held_reinspection_cannot_be_opened_or_scheduled(client: TestClient, requests: Requests):
    held = requests.held.id

    assert client.get(f"/api/inspections/assigned/{held}", headers=INSPECTION).status_code == 404
    response = client.post(
        f"/api/inspections/requests/{held}/schedule",
        json={"scheduled_at": "2030-01-10T10:00:00"},
        headers=INSPECTION,
    )
    assert response.status_code == 404


def test_a_held_reinspection_already_scheduled_cannot_take_a_result(
    client: TestClient, db: Session, requests: Requests
):
    requests.held.status = RequestStatus.SCHEDULED
    requests.held.scheduled_at = datetime(2026, 12, 5, 10, 0)
    db.flush()

    response = client.post(
        f"/api/inspections/requests/{requests.held.id}/result",
        data={"result": "approved", "performed_date": "2026-12-05", "valid_until": "2028-12-05"},
        files={"report": ("r.pdf", b"%PDF-1.4\n%%EOF\n", "application/pdf")},
        headers=INSPECTION,
    )

    assert response.status_code == 404


def test_it_reaches_the_inspection_company_once_corrected(client: TestClient, requests: Requests):
    resolved = client.post(
        f"/api/inspections/failed/{requests.pending_failure.id}/resolve",
        json={"correction_notes": "Iluminação reparada."},
        headers=MAINTENANCE,
    )
    assert resolved.status_code == 200

    assert "2026/0410" in numbers(client.get("/api/inspections/assigned", headers=INSPECTION))
    response = client.post(
        f"/api/inspections/requests/{requests.held.id}/schedule",
        json={"scheduled_at": "2030-01-10T10:00:00"},
        headers=INSPECTION,
    )
    assert response.status_code == 200


@pytest.mark.parametrize("headers", [OWNER, MANAGER], ids=["owner", "manager"])
def test_the_owner_and_the_manager_see_the_held_reinspection(
    client: TestClient, requests: Requests, headers: dict
):
    response = client.get("/api/inspections/requests", headers=headers)

    assert "2026/0410" in numbers(response)


# The marks the owner and the manager see on a re-inspection request (ELEV-76).


def marks(client: TestClient, headers: dict) -> dict[str, tuple[bool, bool]]:
    items = client.get("/api/inspections/requests", headers=headers).json()["items"]
    return {r["process_number"]: (r["correction_pending"], r["past_deadline"]) for r in items}


@pytest.mark.parametrize("headers", [OWNER, MANAGER], ids=["owner", "manager"])
def test_a_reinspection_awaiting_the_correction_is_marked(
    client: TestClient, requests: Requests, headers: dict
):
    seen = marks(client, headers)

    assert seen["2026/0410"] == (True, False)  # held: correction not confirmed yet
    assert seen["2026/0411"] == (False, False)  # the failure was already corrected
    assert seen["2026/0412"] == (False, False)  # not a re-inspection


def test_a_reinspection_requested_after_the_deadline_is_marked(
    client: TestClient, db: Session, requests: Requests
):
    # Requested in MyDoc the day after the deadline (27/12/2026).
    requests.held.submitted_at = datetime(2026, 12, 28, 9, 0)
    db.flush()

    assert marks(client, MANAGER)["2026/0410"] == (True, True)


def test_requested_on_the_last_day_is_not_late(client: TestClient, db: Session, requests: Requests):
    requests.held.submitted_at = datetime(2026, 12, 27, 23, 0)
    db.flush()

    assert marks(client, MANAGER)["2026/0410"] == (True, False)


def test_the_mark_goes_once_corrected(client: TestClient, requests: Requests):
    client.post(
        f"/api/inspections/failed/{requests.pending_failure.id}/resolve",
        json={"correction_notes": "Iluminação reparada."},
        headers=MAINTENANCE,
    )

    assert marks(client, OWNER)["2026/0410"] == (False, False)


def test_confirming_the_correction_updates_the_reinspection(
    client: TestClient, db: Session, requests: Requests
):
    """The owner's card of the re-inspection loses the mark, so it moves to the top of the
    dashboard with the new date (ELEV-87). The other requests keep theirs."""
    before = datetime.now(LISBON).replace(tzinfo=None)
    client.post(
        f"/api/inspections/failed/{requests.pending_failure.id}/resolve",
        json={"correction_notes": "Iluminação reparada."},
        headers=MAINTENANCE,
    )
    after = datetime.now(LISBON).replace(tzinfo=None)

    for request in (requests.held, requests.released, requests.periodic):
        db.refresh(request)
    assert before <= requests.held.updated_at <= after
    assert requests.released.updated_at == requests.released.submitted_at
    assert requests.periodic.updated_at == requests.periodic.submitted_at


def test_the_inspection_company_gets_no_marks(client: TestClient, requests: Requests):
    item = client.get("/api/inspections/assigned", headers=INSPECTION).json()["items"][0]

    assert "correction_pending" not in item
    assert "past_deadline" not in item
