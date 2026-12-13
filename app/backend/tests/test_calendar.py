"""The inspection calendar on the manager's dashboard (ELEV-85)."""

from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, User, UserRole
from api.elevators import views
from api.elevators.models import Elevator, EquipmentType, RegistrationStatus
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)

URL = "/api/elevators/calendar"
MANAGER = {"X-User-Id": "manager"}
TODAY = date(2026, 12, 13)


class Town:
    """Builds elevators, requests and inspections with only what the calendar reads."""

    def __init__(self, db: Session):
        self.db = db
        self.owner = Owner(name="Condomínio Ria", nif="900000001", email="ria@ex.pt")
        self.maintenance = MaintenanceCompany(name="Elevar, Lda.", email="elevar@ex.pt")
        self.company = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2020, 1, 1))
        db.add_all([self.owner, self.maintenance, self.company])
        for role in UserRole:
            external_id = "manager" if role == UserRole.MUNICIPAL_MANAGER else role.value
            db.add(User(external_id=external_id, name="n", email=f"{external_id}@ex.pt", role=role))
        db.flush()
        self.requests = 0

    def elevator(self, reference: str, status=RegistrationStatus.APPROVED) -> Elevator:
        elevator = Elevator(
            internal_reference=reference,
            owner_id=self.owner.id,
            maintenance_company_id=self.maintenance.id,
            address=f"Rua {reference}",
            postal_code="3810-000",
            parish="Esgueira",
            service_date=date(2015, 1, 1),
            registration_status=status,
        )
        self.db.add(elevator)
        self.db.flush()
        return elevator

    def request(
        self, elevator: Elevator, scheduled: datetime | None, status=RequestStatus.SCHEDULED
    ) -> InspectionRequest:
        self.requests += 1
        request = InspectionRequest(
            process_number=f"2026/{self.requests:04}",
            elevator_id=elevator.id,
            inspection_company_id=self.company.id,
            type=RequestType.PERIODIC,
            equipment_type=EquipmentType.ELEVATOR,
            status=status,
            submitted_at=datetime(2026, 1, 1),
            scheduled_at=scheduled,
        )
        self.db.add(request)
        self.db.flush()
        return request

    def certificate(
        self,
        elevator: Elevator,
        valid_until: date | None,
        performed: date = date(2025, 1, 1),
        result: InspectionResult = InspectionResult.APPROVED,
    ) -> None:
        request = self.request(
            elevator, datetime.combine(performed, datetime.min.time()), RequestStatus.COMPLETED
        )
        self.db.add(
            Inspection(
                request_id=request.id,
                performed_date=performed,
                result=result,
                valid_until=valid_until,
                report_file="r.pdf",
            )
        )
        self.db.flush()


@pytest.fixture
def town(db: Session) -> Town:
    return Town(db)


def get_month(client: TestClient, year: int, month: int) -> dict:
    response = client.get(URL, params={"year": year, "month": month}, headers=MANAGER)
    assert response.status_code == 200, response.text
    return response.json()


def test_scheduled_inspections_of_the_month(client: TestClient, town: Town):
    elevator = town.elevator("01.05.0001")
    last = town.request(elevator, datetime(2026, 12, 31, 23, 59))
    first = town.request(elevator, datetime(2026, 12, 1))
    town.request(elevator, datetime(2026, 11, 30, 23, 59))
    town.request(elevator, datetime(2027, 1, 1))
    # Only what is still scheduled.
    town.request(elevator, datetime(2026, 12, 5), RequestStatus.COMPLETED)
    town.request(elevator, None, RequestStatus.AWAITING_SCHEDULING)

    body = get_month(client, 2026, 12)
    assert [i["request_id"] for i in body["inspections"]] == [first.id, last.id]
    assert body["inspections"][0] == {
        "request_id": first.id,
        "type": "periodic",
        "scheduled_at": "2026-12-01T00:00:00",
        "elevator": {
            "id": elevator.id,
            "internal_reference": "01.05.0001",
            "address": "Rua 01.05.0001",
        },
    }


def test_certificates_that_end_in_the_month(client: TestClient, town: Town):
    today = date.today()
    ends = {
        "01.05.0001": date(today.year + 2, 2, 1),
        "01.05.0002": date(today.year + 2, 2, 28),
        "01.05.0003": date(today.year + 2, 1, 31),
        "01.05.0004": date(today.year + 2, 3, 1),
    }
    elevators = {reference: town.elevator(reference) for reference in ends}
    for reference, end in ends.items():
        town.certificate(elevators[reference], end)

    body = get_month(client, today.year + 2, 2)
    assert body["inspections"] == []
    assert body["certificates"] == [
        {
            "valid_until": ends[reference].isoformat(),
            "certificate_status": "valid",
            "elevator": {
                "id": elevators[reference].id,
                "internal_reference": reference,
                "address": f"Rua {reference}",
            },
        }
        for reference in ("01.05.0001", "01.05.0002")
    ]


def test_only_the_last_inspection_gives_the_certificate(db: Session, town: Town):
    renewed = town.elevator("01.05.0001")
    town.certificate(renewed, date(2026, 12, 20), performed=date(2024, 12, 20))
    town.certificate(renewed, date(2028, 12, 1), performed=date(2026, 12, 1))
    failed = town.elevator("01.05.0002")
    town.certificate(failed, date(2026, 12, 20), performed=date(2024, 12, 20))
    town.certificate(failed, None, date(2026, 12, 2), InspectionResult.FAILED)

    assert views.calendar_month(db, date(2026, 12, 1), TODAY).certificates == []


def test_elevators_not_approved_are_left_out(db: Session, town: Town):
    pending = town.elevator("01.05.0001", RegistrationStatus.PENDING_APPROVAL)
    town.request(pending, datetime(2026, 12, 5, 10))
    town.certificate(pending, date(2026, 12, 20))

    calendar = views.calendar_month(db, date(2026, 12, 1), TODAY)
    assert (calendar.inspections, calendar.certificates) == ([], [])
    assert all(not m.scheduled for m in views.calendar_year(db, 2026, TODAY))


def test_the_status_depends_on_today(db: Session, town: Town):
    for reference, days in (("01.05.0001", -1), ("01.05.0002", 0), ("01.05.0003", 1)):
        town.certificate(town.elevator(reference), TODAY + timedelta(days=days))

    calendar = views.calendar_month(db, date(2026, 12, 1), TODAY)
    assert [c.certificate_status.value for c in calendar.certificates] == [
        "overdue",
        "due_soon",
        "due_soon",
    ]


def test_the_year_counts_match_the_months(db: Session, town: Town):
    elevator = town.elevator("01.05.0001")
    town.request(elevator, datetime(2026, 1, 1))
    town.request(elevator, datetime(2026, 12, 31, 18))
    town.request(elevator, datetime(2027, 1, 1))
    for n, end in enumerate(
        (date(2026, 12, 1), date(2026, 12, 31), date(2025, 12, 31), date(2027, 1, 1))
    ):
        town.certificate(town.elevator(f"02.01.000{n}"), end)

    year = views.calendar_year(db, 2026, TODAY)
    assert [m.month for m in year] == list(range(1, 13))
    for m in year:
        calendar = views.calendar_month(db, date(2026, m.month, 1), TODAY)
        assert m.scheduled == len(calendar.inspections)
        assert sum(m.certificates.values()) == len(calendar.certificates)
    assert (year[0].scheduled, year[0].certificates) == (1, {})
    assert year[11].scheduled == 1
    assert {s.value: n for s, n in year[11].certificates.items()} == {"overdue": 1, "due_soon": 1}


def test_the_year_endpoint(client: TestClient, town: Town):
    town.request(town.elevator("01.05.0001"), datetime(2026, 3, 5, 10))

    response = client.get(f"{URL}/months", params={"year": 2026}, headers=MANAGER)
    assert response.status_code == 200, response.text
    assert len(response.json()) == 12
    assert response.json()[2] == {"month": 3, "scheduled": 1, "certificates": {}}


@pytest.mark.parametrize("user", ["owner", "maintenance", "urban_planning", "inspection"])
@pytest.mark.parametrize("path", ["?year=2026&month=12", "/months?year=2026"])
def test_only_for_the_manager(client: TestClient, town: Town, user, path):
    assert client.get(f"{URL}{path}", headers={"X-User-Id": user}).status_code == 403


@pytest.mark.parametrize("path", ["", "?year=2026&month=13", "?year=0&month=1", "/months?year=0"])
def test_invalid_months_are_rejected(client: TestClient, town: Town, path):
    assert client.get(f"{URL}{path}", headers=MANAGER).status_code == 422
