"""View Elevator Information: each profile sees its own elevators (ELEV-54)."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from api.accounts.models import (
    InspectionCompany,
    MaintenanceCompany,
    Owner,
    OwnerType,
    User,
    UserRole,
)
from api.elevators import repository
from api.elevators.models import Elevator, EquipmentType, RegistrationStatus
from api.elevators.schemas import ElevatorInspectionOut
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)

URL = "/api/elevators"
OWNER_A = {"X-User-Id": "owner-a"}
OWNER_B = {"X-User-Id": "owner-b"}
MAINTENANCE_A = {"X-User-Id": "maintenance-a"}
MANAGER = {"X-User-Id": "manager"}


@dataclass
class World:
    owner_a: Owner
    owner_b: Owner
    maintenance_a: MaintenanceCompany
    maintenance_b: MaintenanceCompany
    users: dict[str, User]
    # By internal reference; the pending one is under "pending".
    elevators: dict[str, Elevator]


@pytest.fixture
def world(db: Session) -> World:
    owner_a = Owner(
        type=OwnerType.CONDOMINIUM,
        name="Condomínio Edifício Ria",
        nif="900000001",
        email="ria@ex.pt",
        phone="234100001",
    )
    owner_b = Owner(
        type=OwnerType.CONDOMINIUM, name="Condomínio Beringela", nif="900000002", email="b@ex.pt"
    )
    maintenance_a = MaintenanceCompany(name="Elevar, Lda.", email="elevar@ex.pt", phone="234000001")
    maintenance_b = MaintenanceCompany(name="Ascende, Lda.", email="ascende@ex.pt")
    db.add_all([owner_a, owner_b, maintenance_a, maintenance_b])
    db.flush()

    users = {
        "owner-a": User(role=UserRole.OWNER, owner_id=owner_a.id),
        "owner-b": User(role=UserRole.OWNER, owner_id=owner_b.id),
        "maintenance-a": User(role=UserRole.MAINTENANCE, maintenance_company_id=maintenance_a.id),
        "manager": User(role=UserRole.MUNICIPAL_MANAGER),
        "urban": User(role=UserRole.URBAN_PLANNING),
        "inspection": User(role=UserRole.INSPECTION),
    }
    for external_id, user in users.items():
        user.external_id = external_id
        user.name = external_id
        user.email = f"{external_id}@ex.pt"
    db.add_all(users.values())

    def elevator(reference, owner, maintenance, status=RegistrationStatus.APPROVED, **fields):
        return Elevator(
            internal_reference=reference,
            owner_id=owner.id,
            maintenance_company_id=maintenance.id,
            address=f"Rua {reference}",
            postal_code="3810-000",
            parish="Glória e Vera Cruz",
            service_date=date(2015, 1, 1),
            registration_status=status,
            **fields,
        )

    elevators = {
        "01.05.0154": elevator("01.05.0154", owner_a, maintenance_a),
        "01.05.0079": elevator(
            "01.05.0079",
            owner_a,
            maintenance_a,
            dge_number="DGE-10079",
            building="Bloco A",
            equipment_type=EquipmentType.ELEVATOR,
        ),
        "01.05.0247": elevator("01.05.0247", owner_b, maintenance_b),
        "01.05.0112": elevator("01.05.0112", owner_b, maintenance_a),
        "pending": elevator(None, owner_a, maintenance_a, RegistrationStatus.PENDING_APPROVAL),
    }
    db.add_all(elevators.values())
    db.flush()
    return World(owner_a, owner_b, maintenance_a, maintenance_b, users, elevators)


@pytest.fixture
def in_force(db: Session) -> InspectionCompany:
    company = InspectionCompany(
        name="Inspeave, Lda.",
        email="inspeave@ex.pt",
        phone="234000003",
        contract_start=date(2025, 1, 1),
    )
    db.add(company)
    db.flush()
    return company


@pytest.fixture
def expired(db: Session) -> InspectionCompany:
    company = InspectionCompany(
        name="Antiga Inspeção, S.A.",
        contract_start=date(2020, 1, 1),
        contract_end=date(2024, 12, 31),
    )
    db.add(company)
    db.flush()
    return company


def make_request(
    db: Session,
    elevator: Elevator,
    number: str,
    company: InspectionCompany,
    submitted: datetime,
    status: RequestStatus = RequestStatus.COMPLETED,
    type_: RequestType = RequestType.PERIODIC,
) -> InspectionRequest:
    request = InspectionRequest(
        process_number=number,
        elevator_id=elevator.id,
        inspection_company_id=company.id,
        type=type_,
        equipment_type=EquipmentType.ELEVATOR,
        status=status,
        submitted_at=submitted,
    )
    db.add(request)
    db.flush()
    return request


def make_inspection(
    db: Session,
    elevator: Elevator,
    number: str,
    company: InspectionCompany,
    performed: date,
    result: InspectionResult,
    valid_until: date | None = None,
    submitted: datetime | None = None,
) -> Inspection:
    request = make_request(
        db, elevator, number, company, submitted or datetime.combine(performed, datetime.min.time())
    )
    inspection = Inspection(
        request_id=request.id,
        performed_date=performed,
        result=result,
        valid_until=valid_until,
        report_file=f"relatorio-{number.replace('/', '-')}.pdf",
    )
    db.add(inspection)
    db.flush()
    return inspection


def references(response) -> list[str]:
    assert response.status_code == 200, response.text
    return [e["internal_reference"] for e in response.json()["items"]]


def by_reference(response, reference: str) -> dict:
    assert response.status_code == 200, response.text
    return next(e for e in response.json()["items"] if e["internal_reference"] == reference)


# List


def test_owner_sees_only_own_approved_elevators(client: TestClient, world: World):
    assert references(client.get(URL, headers=OWNER_A)) == ["01.05.0079", "01.05.0154"]


def test_maintenance_sees_its_contract(client: TestClient, world: World):
    assert references(client.get(URL, headers=MAINTENANCE_A)) == [
        "01.05.0079",
        "01.05.0112",
        "01.05.0154",
    ]


def test_manager_sees_all_approved(client: TestClient, world: World):
    assert references(client.get(URL, headers=MANAGER)) == [
        "01.05.0079",
        "01.05.0112",
        "01.05.0154",
        "01.05.0247",
    ]


def test_user_without_entity_sees_nothing(client: TestClient, db: Session, world: World):
    db.add(User(external_id="lost", name="lost", email="lost@ex.pt", role=UserRole.OWNER))
    db.flush()
    page = client.get(URL, headers={"X-User-Id": "lost"}).json()
    assert page["items"] == []
    assert page["total"] == 0


@pytest.mark.parametrize("user", ["urban", "inspection"])
def test_other_roles_are_forbidden(client: TestClient, world: World, user):
    assert client.get(URL, headers={"X-User-Id": user}).status_code == 403


def test_requires_a_user(client: TestClient, world: World):
    assert client.get(URL).status_code == 401


def test_summary_fields(client: TestClient, world: World, in_force: InspectionCompany):
    elevator = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert elevator["id"] == world.elevators["01.05.0079"].id
    assert elevator["dge_number"] == "DGE-10079"
    assert elevator["address"] == "Rua 01.05.0079"
    assert elevator["postal_code"] == "3810-000"
    assert elevator["parish"] == "Glória e Vera Cruz"
    assert elevator["building"] == "Bloco A"
    assert elevator["owner"] == {"name": "Condomínio Edifício Ria"}
    assert elevator["maintenance_company"] == {"name": "Elevar, Lda."}


def test_status_uses_latest_inspection(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    elevator = world.elevators["01.05.0079"]
    valid_until = date.today() + timedelta(days=30)
    make_inspection(db, elevator, "2025/0001", in_force, date(2025, 5, 1), InspectionResult.FAILED)
    make_inspection(
        db,
        elevator,
        "2026/0001",
        in_force,
        date(2026, 5, 1),
        InspectionResult.APPROVED,
        valid_until,
    )

    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert summary["certificate_status"] == "due_soon"
    assert summary["valid_until"] == valid_until.isoformat()


def test_same_day_inspections_use_highest_id(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    elevator = world.elevators["01.05.0079"]
    day = date(2026, 5, 1)
    make_inspection(
        db, elevator, "2026/0001", in_force, day, InspectionResult.APPROVED, date(2030, 1, 1)
    )
    make_inspection(db, elevator, "2026/0002", in_force, day, InspectionResult.FAILED)

    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert summary["certificate_status"] == "failed"
    assert summary["valid_until"] is None


def test_without_inspections_is_not_inspected(client: TestClient, world: World):
    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0154")
    assert summary["certificate_status"] == "not_inspected"
    assert summary["valid_until"] is None
    assert summary["latest_request"] is None


def test_latest_request_is_most_recent_in_any_status(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    elevator = world.elevators["01.05.0079"]
    make_inspection(
        db,
        elevator,
        "2025/0118",
        in_force,
        date(2025, 3, 3),
        InspectionResult.APPROVED,
        date(2030, 3, 3),
        submitted=datetime(2025, 1, 14),
    )
    make_request(
        db,
        elevator,
        "2026/0341",
        in_force,
        datetime(2026, 10, 2, 9, 30),
        RequestStatus.AWAITING_SCHEDULING,
        RequestType.REINSPECTION,
    )

    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert summary["latest_request"] == {
        "process_number": "2026/0341",
        "submitted_at": "2026-10-02T09:30:00",
        "type": "reinspection",
    }
    assert summary["certificate_status"] == "valid"


def test_inspection_company_is_the_one_in_force(
    client: TestClient, world: World, in_force: InspectionCompany, expired: InspectionCompany
):
    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert summary["inspection_company"] == {"name": "Inspeave, Lda."}


def test_no_inspection_company_in_force(
    client: TestClient, world: World, expired: InspectionCompany
):
    summary = by_reference(client.get(URL, headers=OWNER_A), "01.05.0079")
    assert summary["inspection_company"] is None


def test_more_ids_than_postgres_parameters(db: Session, world: World, in_force: InspectionCompany):
    """Postgres takes at most 65,535 parameters per statement, so the ids cannot go one per
    parameter (ELEV-74)."""
    elevator = world.elevators["01.05.0079"]
    inspection = make_inspection(
        db, elevator, "2026/0001", in_force, date(2026, 5, 1), InspectionResult.APPROVED
    )
    ids = list(range(elevator.id, elevator.id + 70_000))

    assert repository.last_inspections(db, ids) == {elevator.id: inspection}
    assert repository.latest_requests(db, ids) == {
        elevator.id: db.get(InspectionRequest, inspection.request_id)
    }


# Detail


@pytest.fixture
def permit(db: Session, world: World):
    from api.permits.models import Permit

    permit = Permit(
        created_by=world.users["urban"].id,
        owner_id=world.owner_a.id,
        permit_number="104/2026",
        permit_date=date(2026, 9, 24),
        address="Rua 01.05.0079",
        postal_code="3810-000",
        parish="Glória e Vera Cruz",
        num_elevators=1,
    )
    db.add(permit)
    db.flush()
    world.elevators["01.05.0079"].permit_id = permit.id
    db.flush()
    return permit


def detail_url(world: World, reference: str) -> str:
    return f"{URL}/{world.elevators[reference].id}"


def test_detail_has_full_data(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    make_inspection(
        db,
        world.elevators["01.05.0079"],
        "2025/0118",
        in_force,
        date(2025, 3, 3),
        InspectionResult.APPROVED,
        date(2030, 3, 3),
    )
    response = client.get(detail_url(world, "01.05.0079"), headers=OWNER_A)
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["internal_reference"] == "01.05.0079"
    assert detail["dge_number"] == "DGE-10079"
    assert detail["equipment_type"] == "elevator"
    assert detail["service_date"] == "2015-01-01"
    assert detail["created_at"] is not None
    assert detail["owner"]["nif"] == "900000001"
    assert detail["owner"]["email"] == "ria@ex.pt"
    assert detail["owner"]["type"] == "condominium"
    assert detail["owner"]["phone"] == "234100001"
    assert detail["maintenance_company"] == {
        "name": "Elevar, Lda.",
        "email": "elevar@ex.pt",
        "phone": "234000001",
    }
    assert detail["inspection_company"] == {
        "name": "Inspeave, Lda.",
        "email": "inspeave@ex.pt",
        "phone": "234000003",
    }
    assert detail["last_inspection"] == {"performed_date": "2025-03-03", "result": "approved"}
    assert detail["certificate_status"] == "valid"
    assert detail["valid_until"] == "2030-03-03"


def test_detail_permit_only_for_manager(client: TestClient, world: World, permit):
    url = detail_url(world, "01.05.0079")
    assert client.get(url, headers=MANAGER).json()["permit"]["permit_number"] == "104/2026"
    assert client.get(url, headers=OWNER_A).json()["permit"] is None
    assert client.get(url, headers=MAINTENANCE_A).json()["permit"] is None


def test_detail_of_other_owner_is_404(client: TestClient, world: World):
    response = client.get(detail_url(world, "01.05.0079"), headers=OWNER_B)
    assert response.status_code == 404
    assert response.json() == {"detail": "Elevator not found"}


def test_detail_of_other_maintenance_company_is_404(client: TestClient, world: World):
    response = client.get(detail_url(world, "01.05.0247"), headers=MAINTENANCE_A)
    assert response.status_code == 404


def test_detail_of_pending_is_404(client: TestClient, world: World):
    assert client.get(detail_url(world, "pending"), headers=MANAGER).status_code == 404


def test_detail_unknown_is_404(client: TestClient, world: World):
    assert client.get(f"{URL}/999999", headers=MANAGER).status_code == 404


def test_detail_other_roles_are_forbidden(client: TestClient, world: World):
    url = detail_url(world, "01.05.0079")
    assert client.get(url, headers={"X-User-Id": "urban"}).status_code == 403


# Histories


def test_inspections_only_completed_newest_first(
    client: TestClient,
    db: Session,
    world: World,
    in_force: InspectionCompany,
    expired: InspectionCompany,
):
    elevator = world.elevators["01.05.0079"]
    make_inspection(
        db,
        elevator,
        "2023/0050",
        expired,
        date(2023, 3, 3),
        InspectionResult.FAILED,
        submitted=datetime(2023, 1, 10),
    )
    make_inspection(
        db,
        elevator,
        "2025/0118",
        in_force,
        date(2025, 3, 3),
        InspectionResult.APPROVED,
        date(2027, 3, 3),
        submitted=datetime(2025, 1, 14),
    )
    make_request(
        db,
        elevator,
        "2026/0341",
        in_force,
        datetime(2026, 10, 2),
        RequestStatus.AWAITING_SCHEDULING,
    )
    # Another elevator's inspection never shows up.
    make_inspection(
        db,
        world.elevators["01.05.0154"],
        "2025/0200",
        in_force,
        date(2025, 6, 1),
        InspectionResult.APPROVED,
        date(2027, 6, 1),
    )

    response = client.get(f"{detail_url(world, '01.05.0079')}/inspections", headers=OWNER_A)
    assert response.status_code == 200, response.text
    body = response.json()
    # Each one says which request to download its report from (ELEV-56).
    assert all(isinstance(h.pop("request_id"), int) for h in body)
    assert body == [
        {
            "process_number": "2025/0118",
            "submitted_at": "2025-01-14T00:00:00",
            "type": "periodic",
            "inspection_company": {"name": "Inspeave, Lda."},
            "performed_date": "2025-03-03",
            "result": "approved",
            "valid_until": "2027-03-03",
            "report_file": "relatorio-2025-0118.pdf",
        },
        {
            "process_number": "2023/0050",
            "submitted_at": "2023-01-10T00:00:00",
            "type": "periodic",
            "inspection_company": {"name": "Antiga Inspeção, S.A."},
            "performed_date": "2023-03-03",
            "result": "failed",
            "valid_until": None,
            "report_file": "relatorio-2023-0050.pdf",
        },
    ]


def test_notices_of_the_elevator_newest_first(
    client: TestClient, db: Session, world: World, permit
):
    from api.notices.models import Notice, NoticeType

    elevator = world.elevators["01.05.0079"]

    def notice(type_, subject, created, elevator_id=elevator.id, permit_id=None):
        return Notice(
            type=type_,
            elevator_id=elevator_id,
            permit_id=permit_id,
            subject=subject,
            body=f"Corpo de {subject}",
            recipients="Condomínio Edifício Ria <ria@ex.pt>",
            created_at=created,
        )

    db.add_all(
        [
            notice(NoticeType.INSPECTION_DUE, "Prazo", datetime(2026, 10, 13, 9, 0)),
            notice(NoticeType.INSPECTION_REQUIRED, "Manual", datetime(2026, 11, 2, 11, 30)),
            notice(
                NoticeType.INSPECTION_DUE,
                "Outro elevador",
                datetime(2026, 11, 5),
                world.elevators["01.05.0154"].id,
            ),
            notice(
                NoticeType.MISSING_REGISTRATION,
                "Sem registo",
                datetime(2026, 11, 6),
                None,
                permit.id,
            ),
        ]
    )
    db.flush()

    response = client.get(f"{detail_url(world, '01.05.0079')}/notices", headers=OWNER_A)
    assert response.status_code == 200, response.text
    notices = response.json()
    assert [(n["type"], n["subject"]) for n in notices] == [
        ("inspection_required", "Manual"),
        ("inspection_due", "Prazo"),
    ]
    assert notices[0]["body"] == "Corpo de Manual"
    assert notices[0]["recipients"] == "Condomínio Edifício Ria <ria@ex.pt>"
    assert notices[0]["created_at"] == "2026-11-02T11:30:00"
    assert isinstance(notices[0]["id"], int)


@pytest.mark.parametrize("history", ["inspections", "notices"])
def test_histories_of_other_owner_are_404(client: TestClient, world: World, history):
    response = client.get(f"{detail_url(world, '01.05.0079')}/{history}", headers=OWNER_B)
    assert response.status_code == 404
    assert response.json() == {"detail": "Elevator not found"}


@pytest.mark.parametrize("history", ["inspections", "notices"])
def test_histories_of_pending_are_404(client: TestClient, world: World, history):
    response = client.get(f"{detail_url(world, 'pending')}/{history}", headers=MANAGER)
    assert response.status_code == 404
    assert response.json() == {"detail": "Elevator not found"}


# Search and filter (ELEV-64)


def add_elevator(db: Session, world: World, reference: str, **fields) -> Elevator:
    values = {
        "owner_id": world.owner_a.id,
        "maintenance_company_id": world.maintenance_a.id,
        "address": f"Rua {reference}",
        "postal_code": "3810-000",
        "parish": "Glória e Vera Cruz",
        "service_date": date(2015, 1, 1),
        "registration_status": RegistrationStatus.APPROVED,
    } | fields
    elevator = Elevator(internal_reference=reference, **values)
    db.add(elevator)
    db.flush()
    return elevator


def page_of(response) -> dict:
    assert response.status_code == 200, response.text
    return response.json()


def test_list_is_a_page_with_total(client: TestClient, db: Session, world: World):
    for i in range(8):
        add_elevator(db, world, f"02.01.{i:04}")
    page = page_of(client.get(URL, params={"size": 5, "page": 3}, headers=MANAGER))
    assert len(page["items"]) == 2
    assert (page["total"], page["page"], page["size"]) == (12, 3, 5)


def test_default_page_size_is_10(client: TestClient, db: Session, world: World):
    for i in range(8):
        add_elevator(db, world, f"02.01.{i:04}")
    page = page_of(client.get(URL, headers=MANAGER))
    assert len(page["items"]) == 10
    assert page["total"] == 12
    assert page["size"] == 10


@pytest.mark.parametrize("params", [{"size": 0}, {"size": 101}, {"page": 0}, {"q": "x" * 101}])
def test_invalid_page_params_are_422(client: TestClient, world: World, params):
    assert client.get(URL, params=params, headers=MANAGER).status_code == 422


def test_search_ignores_accents_and_case(client: TestClient, db: Session, world: World):
    add_elevator(db, world, "02.01.0001", address="Rua de São Bento")
    assert references(client.get(URL, params={"q": "sao BENTO"}, headers=MANAGER)) == ["02.01.0001"]


def test_search_takes_percent_and_underscore_literally(
    client: TestClient, db: Session, world: World
):
    add_elevator(db, world, "02.01.0001", building="Bloco 100% acessível")
    add_elevator(db, world, "02.01.0002", building="Bloco_B")
    assert references(client.get(URL, params={"q": "100%"}, headers=MANAGER)) == ["02.01.0001"]
    assert references(client.get(URL, params={"q": "%"}, headers=MANAGER)) == ["02.01.0001"]
    assert references(client.get(URL, params={"q": "o_b"}, headers=MANAGER)) == ["02.01.0002"]


def test_filter_options_sort_accented_names_as_before(
    client: TestClient, db: Session, world: World
):
    """By code point, whatever the database's collation: "Santa" before "São"."""
    add_elevator(db, world, "02.01.0001", parish="São Bernardo")
    add_elevator(db, world, "02.01.0002", parish="Santa Joana")
    add_elevator(db, world, "02.01.0003", parish="aradas")
    parishes = client.get(f"{URL}/filters", headers=MANAGER).json()["parishes"]
    assert parishes == ["Glória e Vera Cruz", "Santa Joana", "São Bernardo", "aradas"]


def test_search_matches_owner_and_company_names(client: TestClient, world: World):
    assert references(client.get(URL, params={"q": "beringela"}, headers=MANAGER)) == [
        "01.05.0112",
        "01.05.0247",
    ]
    assert references(client.get(URL, params={"q": "ascende"}, headers=MANAGER)) == ["01.05.0247"]


def test_search_matches_reference_dge_building_and_process(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    make_request(db, world.elevators["01.05.0154"], "2026/0777", in_force, datetime(2026, 1, 1))
    for q, expected in [
        ("0247", ["01.05.0247"]),
        ("dge-10079", ["01.05.0079"]),
        ("bloco a", ["01.05.0079"]),
        ("2026/0777", ["01.05.0154"]),
    ]:
        assert references(client.get(URL, params={"q": q}, headers=MANAGER)) == expected, q


def test_filter_by_certificate_status_repeatable(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    past = date.today() - timedelta(days=1)
    make_inspection(
        db, world.elevators["01.05.0079"], "1", in_force, date(2020, 1, 1),
        InspectionResult.APPROVED, past,
    )  # fmt: skip
    make_inspection(
        db, world.elevators["01.05.0112"], "2", in_force, date(2025, 1, 1),
        InspectionResult.FAILED,
    )  # fmt: skip
    make_inspection(
        db, world.elevators["01.05.0154"], "3", in_force, date(2026, 1, 1),
        InspectionResult.APPROVED, date.today() + timedelta(days=400),
    )  # fmt: skip
    response = client.get(f"{URL}?status=overdue&status=failed", headers=MANAGER)
    assert references(response) == ["01.05.0079", "01.05.0112"]


def test_filter_by_parish_company_and_year(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    add_elevator(db, world, "02.01.0001", parish="Esgueira")
    add_elevator(db, world, "02.01.0002", parish="Esgueira")
    make_request(db, world.elevators["01.05.0079"], "2025/1", in_force, datetime(2025, 3, 1))
    make_request(db, world.elevators["01.05.0247"], "2026/1", in_force, datetime(2026, 3, 1))

    assert references(client.get(URL, params={"parish": "Esgueira"}, headers=MANAGER)) == [
        "02.01.0001",
        "02.01.0002",
    ]
    company = world.maintenance_b.id
    assert references(client.get(URL, params={"company": company}, headers=MANAGER)) == [
        "01.05.0247"
    ]
    assert references(client.get(URL, params={"year": 2025}, headers=MANAGER)) == ["01.05.0079"]


def test_sort_by_valid_until_desc_puts_uninspected_last(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    make_inspection(
        db, world.elevators["01.05.0247"], "1", in_force, date(2025, 1, 1),
        InspectionResult.APPROVED, date(2027, 1, 1),
    )  # fmt: skip
    make_inspection(
        db, world.elevators["01.05.0112"], "2", in_force, date(2025, 1, 1),
        InspectionResult.APPROVED, date(2028, 1, 1),
    )  # fmt: skip
    for direction, expected in [
        ("desc", ["01.05.0112", "01.05.0247", "01.05.0079", "01.05.0154"]),
        ("asc", ["01.05.0247", "01.05.0112", "01.05.0079", "01.05.0154"]),
    ]:
        params = {"sort": "valid_until", "dir": direction}
        assert references(client.get(URL, params=params, headers=MANAGER)) == expected


def test_sort_by_urgency(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    """What needs action first: overdue, failed, due soon, never inspected and valid; within
    each status, the earliest end of the certificate first (ELEV-85)."""
    today = date.today()

    def inspected(reference: str, days: int | None):
        result = InspectionResult.FAILED if days is None else InspectionResult.APPROVED
        valid_until = None if days is None else today + timedelta(days=days)
        make_inspection(db, add_elevator(db, world, reference), reference, in_force,
                        today - timedelta(days=700), result, valid_until)  # fmt: skip

    inspected("02.01.0001", 400)
    inspected("02.01.0002", 300)
    inspected("02.01.0003", 50)
    inspected("02.01.0004", 0)
    inspected("02.01.0005", None)
    inspected("02.01.0006", -1)
    inspected("02.01.0007", -90)
    urgent = [f"02.01.000{n}" for n in (7, 6, 5, 4, 3)]
    uninspected = ["01.05.0079", "01.05.0112", "01.05.0154"]
    valid = ["02.01.0002", "02.01.0001"]

    params = {"sort": "urgency", "size": 20}
    assert references(client.get(URL, params=params, headers=MAINTENANCE_A)) == [
        *urgent,
        *uninspected,
        *valid,
    ]
    params = {"sort": "urgency", "size": 5}
    assert references(client.get(URL, params=params, headers=MAINTENANCE_A)) == urgent


def test_sort_by_reference_desc(client: TestClient, world: World):
    params = {"sort": "reference", "dir": "desc"}
    assert references(client.get(URL, params=params, headers=MANAGER)) == [
        "01.05.0247",
        "01.05.0154",
        "01.05.0112",
        "01.05.0079",
    ]


def test_unknown_sort_is_422(client: TestClient, world: World):
    assert client.get(URL, params={"sort": "owner"}, headers=MANAGER).status_code == 422


def test_unknown_status_is_422(client: TestClient, world: World):
    assert client.get(URL, params={"status": "foo"}, headers=MANAGER).status_code == 422


def test_owner_only_sees_own_even_when_searching_other_reference(client: TestClient, world: World):
    page = page_of(client.get(URL, params={"q": "0247"}, headers=OWNER_A))
    assert page["total"] == 0
    assert page["items"] == []


# Filter options and counts (ELEV-64)


def test_filter_options_only_from_scope(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    add_elevator(db, world, "02.01.0001", parish="Esgueira")
    add_elevator(
        db, world, "02.01.0002", parish="Aradas", maintenance_company_id=world.maintenance_b.id
    )
    make_request(db, world.elevators["01.05.0079"], "2025/1", in_force, datetime(2025, 3, 1))
    make_request(db, world.elevators["01.05.0154"], "2026/1", in_force, datetime(2026, 3, 1))
    make_request(db, world.elevators["01.05.0247"], "2024/1", in_force, datetime(2024, 3, 1))

    response = client.get(f"{URL}/filters", headers=MAINTENANCE_A)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "parishes": ["Esgueira", "Glória e Vera Cruz"],
        "maintenance_companies": [{"id": world.maintenance_a.id, "name": "Elevar, Lda."}],
        "years": [2026, 2025],
    }

    manager = client.get(f"{URL}/filters", headers=MANAGER).json()
    assert manager["parishes"] == ["Aradas", "Esgueira", "Glória e Vera Cruz"]
    assert [c["name"] for c in manager["maintenance_companies"]] == [
        "Ascende, Lda.",
        "Elevar, Lda.",
    ]
    assert manager["years"] == [2026, 2025, 2024]


def test_counts_cover_every_status(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    make_inspection(
        db, world.elevators["01.05.0112"], "2", in_force, date(2025, 1, 1),
        InspectionResult.FAILED,
    )  # fmt: skip
    response = client.get(f"{URL}/counts", headers=MANAGER)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "total": 4,
        "by_status": {
            "valid": 0,
            "due_soon": 0,
            "overdue": 0,
            "failed": 1,
            "not_inspected": 3,
        },
    }


def test_counts_scoped_for_owner(client: TestClient, world: World):
    counts = client.get(f"{URL}/counts", headers=OWNER_B).json()
    assert counts["total"] == 2
    assert sum(counts["by_status"].values()) == 2


@pytest.mark.parametrize("path", ["filters", "counts"])
def test_options_and_counts_forbidden_for_other_roles(client: TestClient, world: World, path):
    assert client.get(f"{URL}/{path}", headers={"X-User-Id": "inspection"}).status_code == 403


# Indicators on the manager's dashboard (ELEV-67)


def test_indicators_count_what_is_pending_today(
    client: TestClient, db: Session, world: World, in_force: InspectionCompany
):
    today = date.today()

    def inspected(reference: str, valid_until: date, result=InspectionResult.APPROVED):
        elevator = add_elevator(db, world, reference)
        make_inspection(db, elevator, reference, in_force, today - timedelta(days=700), result,
                        valid_until)  # fmt: skip

    inspected("02.01.0001", today + timedelta(days=30))  # Last reminder: urgent.
    inspected("02.01.0002", today)  # Ends today: urgent, not yet overdue.
    inspected("02.01.0003", today + timedelta(days=31))  # Due soon, but not urgent yet.
    inspected("02.01.0004", today - timedelta(days=1))  # Overdue.
    inspected("02.01.0005", today + timedelta(days=10), InspectionResult.FAILED)  # Failed.
    add_elevator(db, world, None, registration_status=RegistrationStatus.PENDING_APPROVAL)
    add_elevator(db, world, None, registration_status=RegistrationStatus.REJECTED)

    response = client.get(f"{URL}/indicators", headers=MANAGER)
    assert response.status_code == 200, response.text
    # The world already has one registration waiting for review.
    assert response.json() == {
        "pending_validations": 2,
        "urgent_notices": 2,
        "overdue_inspections": 1,
    }


def test_indicators_are_zero_without_data(client: TestClient, db: Session):
    db.add(User(external_id="manager", name="manager", email="m@ex.pt",
                role=UserRole.MUNICIPAL_MANAGER))  # fmt: skip
    db.flush()
    assert client.get(f"{URL}/indicators", headers=MANAGER).json() == {
        "pending_validations": 0,
        "urgent_notices": 0,
        "overdue_inspections": 0,
    }


@pytest.mark.parametrize("user", ["owner-a", "maintenance-a", "urban", "inspection"])
def test_indicators_only_for_the_manager(client: TestClient, world: World, user):
    response = client.get(f"{URL}/indicators", headers={"X-User-Id": user})
    assert response.status_code == 403


def test_the_history_rejects_a_request_without_an_inspection():
    with pytest.raises(ValueError, match="has no inspection"):
        ElevatorInspectionOut.from_request(InspectionRequest(id=1))


def test_listing_joins_inspections_and_requests_only_when_used():
    """A LATERAL runs once per elevator even when nothing reads it, so a plain page or count
    of 30 000 elevators must not join them (ELEV-94)."""
    listing = repository.elevator_listing(date(2026, 12, 12))

    def sql(stmt) -> str:
        return str(stmt.compile(dialect=postgresql.dialect()))

    plain = sql(listing.select(func.count(), order_by=[Elevator.internal_reference]))
    assert "LATERAL" not in plain
    assert "owners" not in plain
    by_status = sql(listing.select(func.count(), where=[listing.status == "valid"]))
    assert "last_inspection" in by_status
    assert "latest_request" not in by_status
    by_validity = sql(listing.select(Elevator.id, order_by=[listing.valid_until]))
    assert "last_inspection" in by_validity


def test_owner_without_owner_record_sees_nothing(client: TestClient, db: Session, world: World):
    db.add(User(role=UserRole.OWNER, external_id="unlinked", name="u", email="unlinked@ex.pt"))
    db.flush()
    headers = {"X-User-Id": "unlinked"}
    assert page_of(client.get(URL, headers=headers))["total"] == 0
    assert client.get(f"{URL}/counts", headers=headers).json()["total"] == 0
    assert client.get(f"{URL}/filters", headers=headers).json() == {
        "parishes": [],
        "maintenance_companies": [],
        "years": [],
    }
