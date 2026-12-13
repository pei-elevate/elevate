"""Check Request / Inspection Status: the owner, the maintenance company and the municipal
manager follow the inspection requests (ELEV-55)."""

from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, User, UserRole
from api.elevators.models import Elevator, EquipmentType
from api.inspections import service
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)

URL = "/api/inspections/requests"
MAINTENANCE_A = {"X-User-Id": "maintenance-a"}
MAINTENANCE_B = {"X-User-Id": "maintenance-b"}
MANAGER = {"X-User-Id": "manager"}
OWNER_A = {"X-User-Id": "owner-a"}
OWNER_B = {"X-User-Id": "owner-b"}


@pytest.fixture
def maintenance_companies(db: Session) -> list[MaintenanceCompany]:
    companies = [
        MaintenanceCompany(name="Elevar, Lda.", phone="234000000", email="ema@ex.pt"),
        MaintenanceCompany(name="Ascensores Ria, Lda."),
    ]
    db.add_all(companies)
    db.flush()
    db.add_all(
        [
            User(
                external_id=external_id,
                name=external_id,
                email=f"{external_id}@ex.pt",
                role=UserRole.MAINTENANCE,
                maintenance_company_id=company.id,
            )
            for external_id, company in zip(
                ["maintenance-a", "maintenance-b"], companies, strict=True
            )
        ]
        + [
            User(
                external_id="manager",
                name="manager",
                email="manager@ex.pt",
                role=UserRole.MUNICIPAL_MANAGER,
            )
        ]
    )
    db.flush()
    return companies


@pytest.fixture
def inspection_company(db: Session) -> InspectionCompany:
    company = InspectionCompany(
        name="Inspeave, Lda.",
        phone="234111111",
        email="geral@inspeave.pt",
        contract_start=date(2026, 1, 1),
    )
    db.add(company)
    db.flush()
    return company


@pytest.fixture
def elevators(db: Session, maintenance_companies: list[MaintenanceCompany]) -> list[Elevator]:
    owners = [
        Owner(name="Condomínio Gravito 18", nif="900000001", email="owner-a@ex.pt"),
        Owner(name="Condomínio Viseu 30", nif="900000002", email="owner-b@ex.pt"),
    ]
    db.add_all(owners)
    db.flush()
    db.add_all(
        [
            User(
                external_id=external_id,
                name=external_id,
                email=f"{external_id}@ex.pt",
                role=UserRole.OWNER,
                owner_id=owner.id,
            )
            for external_id, owner in zip(["owner-a", "owner-b"], owners, strict=True)
        ]
    )
    a, b = maintenance_companies
    elevators = [
        Elevator(
            internal_reference=reference,
            owner_id=owner.id,
            maintenance_company_id=company.id,
            address=address,
            postal_code="3810-000",
            parish="Glória e Vera Cruz",
            service_date=date(2020, 1, 1),
            dge_number=f"DGE-10{reference[-3:]}",
        )
        for reference, address, company, owner in [
            ("01.05.0203", "Rua do Gravito 18", a, owners[0]),
            ("01.05.0154", "Avenida Lourenço Peixinho 50", a, owners[0]),
            ("01.05.0112", "Rua de Viseu 30", b, owners[1]),
        ]
    ]
    db.add_all(elevators)
    db.flush()
    return elevators


def make_request(
    db: Session,
    number: str,
    elevator: Elevator,
    company: InspectionCompany,
    status: RequestStatus = RequestStatus.AWAITING_SCHEDULING,
    submitted_at: datetime = datetime(2026, 10, 1),
    scheduled_at: datetime | None = None,
    updated_at: datetime | None = None,
) -> InspectionRequest:
    request = InspectionRequest(
        process_number=number,
        elevator_id=elevator.id,
        inspection_company_id=company.id,
        type=RequestType.PERIODIC,
        equipment_type=EquipmentType.ELEVATOR,
        status=status,
        submitted_at=submitted_at,
        scheduled_at=scheduled_at,
    )
    if updated_at is not None:
        request.updated_at = updated_at
    db.add(request)
    db.flush()
    return request


@pytest.fixture
def requests(
    db: Session, inspection_company: InspectionCompany, elevators: list[Elevator]
) -> list[InspectionRequest]:
    gravito, peixinho, viseu = elevators
    company = inspection_company
    requests = [
        make_request(
            db,
            "2026/0341",
            peixinho,
            company,
            RequestStatus.SCHEDULED,
            datetime(2026, 10, 2),
            datetime(2026, 11, 19, 10, 0),
            # Scheduled after the other requests arrived.
            updated_at=datetime(2026, 10, 20, 9, 30),
        ),
        make_request(db, "2026/0377", gravito, company, submitted_at=datetime(2026, 10, 8)),
        make_request(
            db,
            "2025/0118",
            gravito,
            company,
            RequestStatus.COMPLETED,
            datetime(2025, 1, 14),
            datetime(2025, 3, 3, 10, 0),
        ),
        # The other maintenance company's elevator.
        make_request(db, "2026/0400", viseu, company, submitted_at=datetime(2026, 10, 5)),
    ]
    db.add(
        Inspection(
            request_id=requests[2].id,
            performed_date=date(2025, 3, 3),
            result=InspectionResult.FAILED,
            correction_deadline=date(2025, 4, 2),
            nonconformities="Iluminação da cabina insuficiente.",
            report_file="relatorio-2025-0118.pdf",
        )
    )
    db.flush()
    return requests


def numbers(response) -> list[str]:
    assert response.status_code == 200
    return [r["process_number"] for r in response.json()["items"]]


def test_requires_a_user(client: TestClient, requests):
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers={"X-User-Id": "unknown"}).status_code == 401


@pytest.mark.parametrize("role", [UserRole.URBAN_PLANNING, UserRole.INSPECTION])
def test_other_profiles_may_not_see_it(client: TestClient, db: Session, requests, role):
    db.add(User(external_id="other", name="other", email="other@ex.pt", role=role))
    db.flush()

    assert client.get(URL, headers={"X-User-Id": "other"}).status_code == 403


def test_a_maintenance_company_only_sees_its_elevators(client: TestClient, requests):
    assert numbers(client.get(URL, headers=MAINTENANCE_A)) == [
        "2026/0377",
        "2026/0341",
        "2025/0118",
    ]
    assert numbers(client.get(URL, headers=MAINTENANCE_B)) == ["2026/0400"]


def test_the_municipal_manager_sees_every_request(client: TestClient, requests):
    assert numbers(client.get(URL, headers=MANAGER)) == [
        "2026/0400",
        "2026/0377",
        "2026/0341",
        "2025/0118",
    ]


def test_returns_where_the_request_stands_and_who_handles_it(client: TestClient, requests):
    scheduled = client.get(URL, headers=MAINTENANCE_A).json()["items"][1]

    assert scheduled["status"] == "scheduled"
    assert scheduled["type"] == "periodic"
    assert scheduled["submitted_at"] == "2026-10-02T00:00:00"
    assert scheduled["scheduled_at"] == "2026-11-19T10:00:00"
    assert scheduled["inspection"] is None
    assert scheduled["inspection_company"] == {
        "name": "Inspeave, Lda.",
        "phone": "234111111",
        "email": "geral@inspeave.pt",
    }
    assert scheduled["elevator"]["internal_reference"] == "01.05.0154"
    assert scheduled["elevator"]["dge_number"] == "DGE-10154"
    assert scheduled["elevator"]["address"] == "Avenida Lourenço Peixinho 50"
    assert scheduled["elevator"]["maintenance_company"]["name"] == "Elevar, Lda."
    assert isinstance(scheduled["elevator"]["id"], int)
    assert "owner" not in str(scheduled)


def test_a_completed_request_has_its_result(client: TestClient, requests):
    completed = client.get(URL, headers=MAINTENANCE_A).json()["items"][2]

    assert completed["status"] == "completed"
    assert completed["inspection"] == {
        "performed_date": "2025-03-03",
        "result": "failed",
        "valid_until": None,
        "correction_deadline": "2025-04-02",
    }


@pytest.mark.parametrize(
    ("headers", "status", "expected"),
    [
        (MAINTENANCE_A, "awaiting_scheduling", ["2026/0377"]),
        (MAINTENANCE_A, "scheduled", ["2026/0341"]),
        (MAINTENANCE_A, "completed", ["2025/0118"]),
        (MANAGER, "awaiting_scheduling", ["2026/0400", "2026/0377"]),
    ],
)
def test_filters_by_status(client: TestClient, requests, headers, status, expected):
    assert numbers(client.get(URL, headers=headers, params={"status": status})) == expected


def test_rejects_an_unknown_status(client: TestClient, requests):
    assert client.get(URL, headers=MANAGER, params={"status": "lost"}).status_code == 422


@pytest.mark.parametrize(
    ("headers", "text", "expected"),
    [
        (MAINTENANCE_A, "2026/03", ["2026/0377", "2026/0341"]),  # Process number
        (MAINTENANCE_A, "01.05.0203", ["2026/0377", "2025/0118"]),  # Internal reference
        (MAINTENANCE_A, " lourenço ", ["2026/0341"]),  # Address, any case, spaces ignored
        (MAINTENANCE_A, "viseu", []),  # Another maintenance company's elevator
        (MANAGER, "viseu", ["2026/0400"]),
        (MANAGER, "_", []),  # Searched for, not a wildcard
    ],
)
def test_searches_by_text(client: TestClient, requests, headers, text, expected):
    assert numbers(client.get(URL, headers=headers, params={"q": text})) == expected


def test_empty_list(client: TestClient, maintenance_companies):
    assert numbers(client.get(URL, headers=MAINTENANCE_A)) == []
    assert numbers(client.get(URL, headers=MANAGER)) == []


def test_a_maintenance_user_without_a_company_sees_nothing(
    client: TestClient, db: Session, requests
):
    db.add(User(external_id="new", name="new", email="new@ex.pt", role=UserRole.MAINTENANCE))
    db.flush()

    assert numbers(client.get(URL, headers={"X-User-Id": "new"})) == []


def test_the_service_gives_other_profiles_nothing(db: Session, requests):
    planner = User(external_id="u", name="u", email="u@ex.pt", role=UserRole.URBAN_PLANNING)

    assert service.list_requests(db, planner) == ([], 0)


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        (MAINTENANCE_A, ["2026/0377", "2026/0341"]),
        (MANAGER, ["2026/0400", "2026/0377", "2026/0341"]),
    ],
)
def test_open_leaves_out_the_completed_ones(client: TestClient, requests, headers, expected):
    assert numbers(client.get(URL, headers=headers, params={"open": "true"})) == expected


def test_an_owner_only_sees_their_elevators(client: TestClient, requests):
    assert numbers(client.get(URL, headers=OWNER_A)) == ["2026/0377", "2026/0341", "2025/0118"]
    assert numbers(client.get(URL, headers=OWNER_B)) == ["2026/0400"]


def test_an_owner_sees_when_the_inspection_is_and_its_result(client: TestClient, requests):
    scheduled, completed = client.get(URL, headers=OWNER_A).json()["items"][1:]

    # When the inspection will occur, and who comes.
    assert scheduled["status"] == "scheduled"
    assert scheduled["scheduled_at"] == "2026-11-19T10:00:00"
    assert scheduled["inspection_company"]["name"] == "Inspeave, Lda."
    # The official result, once submitted.
    assert completed["status"] == "completed"
    assert completed["inspection"]["result"] == "failed"
    assert completed["inspection"]["correction_deadline"] == "2025-04-02"


def test_an_owner_user_without_an_owner_sees_nothing(client: TestClient, db: Session, requests):
    db.add(User(external_id="new", name="new", email="new@ex.pt", role=UserRole.OWNER))
    db.flush()

    assert numbers(client.get(URL, headers={"X-User-Id": "new"})) == []


def test_newest_first_with_their_result(client: TestClient, requests):
    newest = {"sort": "submitted_at", "dir": "desc", "size": 3}
    response = client.get(URL, headers=MANAGER, params=newest)

    # Newest submitted first, completed ones included, so the dashboard shows the result.
    assert numbers(response) == ["2026/0377", "2026/0400", "2026/0341"]
    owner = client.get(URL, headers=OWNER_A, params=newest | {"size": 5}).json()["items"]
    assert [r["process_number"] for r in owner] == ["2026/0377", "2026/0341", "2025/0118"]
    assert owner[2]["inspection"]["result"] == "failed"


# Pages and sorting (ELEV-64)


def test_requests_page_has_total(client: TestClient, requests):
    page = client.get(URL, headers=MANAGER, params={"size": 2, "page": 2}).json()
    assert page["total"] == 4
    assert (page["page"], page["size"]) == (2, 2)
    assert [r["process_number"] for r in page["items"]] == ["2026/0341", "2025/0118"]


@pytest.mark.parametrize("params", [{"size": 0}, {"size": 101}, {"page": 0}])
def test_requests_page_is_bounded(client: TestClient, requests, params):
    assert client.get(URL, headers=MANAGER, params=params).status_code == 422


@pytest.mark.parametrize(
    ("direction", "expected"),
    [
        ("asc", ["2025/0118", "2026/0341", "2026/0377", "2026/0400"]),
        ("desc", ["2026/0341", "2025/0118", "2026/0377", "2026/0400"]),
    ],
)
def test_requests_sort_by_scheduled_at_puts_unscheduled_last(
    client: TestClient, requests, direction, expected
):
    params = {"sort": "scheduled_at", "dir": direction}
    assert numbers(client.get(URL, headers=MANAGER, params=params)) == expected


def test_requests_sort_by_process_number_desc(client: TestClient, requests):
    params = {"sort": "process_number", "dir": "desc"}
    assert numbers(client.get(URL, headers=MANAGER, params=params)) == [
        "2026/0400",
        "2026/0377",
        "2026/0341",
        "2025/0118",
    ]


def test_requests_sort_by_last_update(client: TestClient, requests):
    """The owner's cards show the requests that changed last first (ELEV-87)."""
    params = {"sort": "updated_at", "dir": "desc"}
    response = client.get(URL, headers=MANAGER, params=params)

    assert numbers(response) == ["2026/0341", "2026/0377", "2026/0400", "2025/0118"]
    assert response.json()["items"][0]["updated_at"] == "2026-10-20T09:30:00"


def test_a_new_request_was_last_updated_when_it_was_submitted(db: Session, requests):
    assert requests[1].updated_at == requests[1].submitted_at


def test_requests_unknown_sort_is_422(client: TestClient, requests):
    assert client.get(URL, headers=MANAGER, params={"sort": "address"}).status_code == 422


def test_requests_search_matches_maintenance_company_name(client: TestClient, requests):
    assert numbers(client.get(URL, headers=MANAGER, params={"q": "ascensores"})) == ["2026/0400"]


@pytest.mark.parametrize("text", ["%", "\\"])
def test_requests_search_escapes_like_wildcards(client: TestClient, requests, text):
    assert numbers(client.get(URL, headers=MANAGER, params={"q": text})) == []


def test_requests_status_repeatable(client: TestClient, requests):
    response = client.get(f"{URL}?status=scheduled&status=completed", headers=MANAGER)
    assert numbers(response) == ["2026/0341", "2025/0118"]


def test_recent_param_removed(client: TestClient, requests):
    page = client.get(URL, headers=MANAGER, params={"recent": 6}).json()
    assert page["total"] == 4
    assert len(page["items"]) == 4


# Counts (ELEV-64)


def test_request_counts_by_status_scoped(client: TestClient, requests):
    response = client.get(f"{URL}/counts", headers=MAINTENANCE_A)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "total": 3,
        "by_status": {"awaiting_scheduling": 1, "scheduled": 1, "completed": 1},
    }
    manager = client.get(f"{URL}/counts", headers=MANAGER, params={"open": "true"}).json()
    assert manager == {
        "total": 3,
        "by_status": {"awaiting_scheduling": 2, "scheduled": 1, "completed": 0},
    }


def test_request_counts_for_user_without_scope(client: TestClient, db: Session, requests):
    db.add(User(external_id="new", name="new", email="new@ex.pt", role=UserRole.OWNER))
    db.flush()
    counts = client.get(f"{URL}/counts", headers={"X-User-Id": "new"}).json()
    assert counts["total"] == 0
    assert set(counts["by_status"].values()) == {0}
