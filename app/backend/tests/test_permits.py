from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from api.accounts.models import MaintenanceCompany, Owner, User, UserRole
from api.config import settings
from api.elevators.models import Elevator, RegistrationStatus
from api.inspections.schemas import LOCAL_TIME
from api.notices.models import EmailStatus, Notice, NoticeEmail, NoticeType
from api.permits import repository, service
from api.permits.models import Permit
from api.permits.service import permit_counts

NOW = datetime(2026, 10, 20, 15, 0)


def add_user(db: Session, role: UserRole) -> dict[str, str]:
    db.add(User(external_id=role.value, name=role.value, email=f"{role.value}@ex.pt", role=role))
    db.flush()
    return {"X-User-Id": role.value}


def test_lists_the_permits_newest_first(client: TestClient, db: Session):
    headers = add_user(db, UserRole.MUNICIPAL_MANAGER)
    planner = add_user(db, UserRole.URBAN_PLANNING)
    creator = db.query(User).filter_by(role=UserRole.URBAN_PLANNING).one()
    owner = Owner(name="Condomínio Viseu 30", nif="900000001", email="a@ex.pt")
    db.add(owner)
    db.flush()
    db.add_all(
        Permit(
            created_by=creator.id,
            owner_id=owner.id,
            permit_number=number,
            permit_date=permit_date,
            address="Rua de Viseu 30",
            postal_code="3810-000",
            parish="Glória e Vera Cruz",
            num_elevators=1,
        )
        for number, permit_date in [
            ("097/2026", date(2026, 9, 11)),
            ("118/2026", date(2026, 10, 7)),
        ]
    )
    db.flush()

    for user in [headers, planner]:
        response = client.get("/api/permits", headers=user)

        assert response.status_code == 200
        assert [p["permit_number"] for p in response.json()] == ["118/2026", "097/2026"]


def test_other_roles_cannot_list_permits(client: TestClient, db: Session):
    for role in [UserRole.OWNER, UserRole.MAINTENANCE, UserRole.INSPECTION]:
        assert client.get("/api/permits", headers=add_user(db, role)).status_code == 403


def add_permit(db: Session, number: str, num_elevators: int = 1) -> Permit:
    creator = db.query(User).filter_by(role=UserRole.URBAN_PLANNING).one_or_none()
    if creator is None:
        add_user(db, UserRole.URBAN_PLANNING)
        creator = db.query(User).filter_by(role=UserRole.URBAN_PLANNING).one()
    nif = "9" + number.replace("/", "").rjust(8, "0")  # 097/2026 gives 900972026
    owner = Owner(name="Condomínio Viseu 30", nif=nif, email="a@ex.pt")
    db.add(owner)
    db.flush()
    permit = Permit(
        created_by=creator.id,
        owner_id=owner.id,
        permit_number=number,
        permit_date=date(2026, 9, 11),
        address="Rua de Viseu 30",
        postal_code="3810-000",
        parish="Glória e Vera Cruz",
        num_elevators=num_elevators,
    )
    db.add(permit)
    db.flush()
    return permit


def add_linked_elevator(db: Session, permit: Permit, status: RegistrationStatus) -> Elevator:
    company = MaintenanceCompany(name="Elevar, Lda.")
    db.add(company)
    db.flush()
    elevator = Elevator(
        owner_id=permit.owner_id,
        maintenance_company_id=company.id,
        permit_id=permit.id,
        address=permit.address,
        postal_code=permit.postal_code,
        parish=permit.parish,
        service_date=date(2026, 10, 1),
        registration_status=status,
    )
    db.add(elevator)
    db.flush()
    return elevator


def add_notice(
    db: Session,
    permit: Permit,
    type_: NoticeType,
    created_at: datetime,
    sent_by: int | None = None,
) -> None:
    db.add(
        Notice(
            type=type_,
            permit_id=permit.id,
            sent_by=sent_by,
            subject="Elevador sem registo",
            body="...",
            recipients="Condomínio Viseu 30 <a@ex.pt>",
            created_at=created_at,
        )
    )
    db.flush()


@pytest.mark.parametrize(
    ("num", "registered", "pending", "expected"),
    [
        (2, 0, 0, (2, "missing")),
        (2, 1, 0, (1, "missing")),
        (2, 1, 1, (0, "pending")),
        (1, 0, 1, (0, "pending")),
        (2, 2, 0, (0, "registered")),
        (1, 3, 0, (0, "registered")),
    ],
)
def test_permit_counts(num, registered, pending, expected):
    assert permit_counts(num, registered, pending) == expected


def test_lists_counts_and_status_from_the_linked_elevators(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    permit = add_permit(db, "097/2026", num_elevators=3)
    for status in [
        RegistrationStatus.APPROVED,
        RegistrationStatus.PENDING_APPROVAL,
        RegistrationStatus.REJECTED,
    ]:
        add_linked_elevator(db, permit, status)
    # Notices must not multiply the elevator counts.
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, datetime(2026, 9, 28, 10, 0))
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, datetime(2026, 10, 5, 10, 0))

    [p] = client.get("/api/permits", headers=manager).json()

    assert (p["registered"], p["pending"], p["missing"], p["status"]) == (1, 1, 1, "missing")
    assert p["owner_name"] == "Condomínio Viseu 30"
    assert p["parish"] == "Glória e Vera Cruz"
    assert p["postal_code"] == "3810-000"


def test_last_alert_is_the_newest_missing_registration_notice(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    permit = add_permit(db, "097/2026")
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, datetime(2026, 9, 28, 10, 0))
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, datetime(2026, 10, 5, 10, 0))
    add_notice(db, permit, NoticeType.INSPECTION_DUE, datetime(2026, 11, 1, 10, 0))

    [p] = client.get("/api/permits", headers=manager).json()

    assert p["last_alert_at"].startswith("2026-10-05")


def test_a_permit_without_alerts_or_elevators(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    add_permit(db, "097/2026")

    [p] = client.get("/api/permits", headers=manager).json()

    assert p["last_alert_at"] is None
    assert p["status"] == "missing"
    assert p["missing"] == 1


BODY = {
    "permit_number": "200/2026",
    "permit_date": "2026-11-02",
    "address": "Rua Nova 1",
    "postal_code": "3800-100",
    "parish": "Esgueira",
    "num_elevators": 2,
    "owner_name": "Condomínio Rua Nova",
    "owner_nif": "900000099",
    "owner_email": "rua.nova@ex.pt",
    "owner_phone": None,
}


def test_creates_a_permit_waiting_for_registration(client: TestClient, db: Session):
    urban = add_user(db, UserRole.URBAN_PLANNING)
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)

    response = client.post("/api/permits", headers=urban, json=BODY | {"owner_phone": "912345678"})

    assert response.status_code == 201
    db.rollback()  # only what the endpoint committed is left
    body = response.json()
    assert (body["status"], body["missing"], body["registered"], body["pending"]) == (
        "missing",
        2,
        0,
        0,
    )
    assert body["owner_name"] == "Condomínio Rua Nova"
    assert body["last_alert_at"] is None
    permit = db.scalar(select(Permit).where(Permit.permit_number == "200/2026"))
    creator = db.query(User).filter_by(role=UserRole.URBAN_PLANNING).one()
    assert permit.created_by == creator.id
    assert permit.maintenance_company_id is None
    assert (permit.permit_date, permit.num_elevators) == (date(2026, 11, 2), 2)
    assert (permit.address, permit.postal_code, permit.parish) == (
        "Rua Nova 1",
        "3800-100",
        "Esgueira",
    )
    owner = db.get(Owner, permit.owner_id)
    assert (owner.name, owner.nif) == ("Condomínio Rua Nova", "900000099")
    assert (owner.type, owner.email, owner.phone) == (None, "rua.nova@ex.pt", "912345678")
    listed = client.get("/api/permits", headers=manager).json()
    assert [p["permit_number"] for p in listed] == ["200/2026"]


def test_reuses_the_owner_with_the_same_nif_without_changing_it(client: TestClient, db: Session):
    urban = add_user(db, UserRole.URBAN_PLANNING)
    existing = Owner(name="Nome antigo", nif="900000099", email="antigo@ex.pt")
    db.add(existing)
    db.flush()

    response = client.post(
        "/api/permits",
        headers=urban,
        json=BODY | {"owner_name": "Outro", "owner_email": "x@ex.pt", "owner_phone": "912345678"},
    )

    assert response.status_code == 201
    assert response.json()["owner_name"] == "Nome antigo"
    assert db.scalar(select(func.count()).select_from(Owner).where(Owner.nif == "900000099")) == 1
    db.refresh(existing)
    assert (existing.name, existing.email, existing.phone) == ("Nome antigo", "antigo@ex.pt", None)
    permit = db.scalar(select(Permit).where(Permit.permit_number == "200/2026"))
    assert permit.owner_id == existing.id


def test_reuses_an_owner_created_by_another_request_meanwhile(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
):
    urban = add_user(db, UserRole.URBAN_PLANNING)
    existing = Owner(name="Condomínio Rua Nova", nif="900000099", email="rua.nova@ex.pt")
    db.add(existing)
    db.flush()
    # The first search runs before the other request commits, so it finds nothing.
    search = repository.get_owner_by_nif
    results = iter([None])
    monkeypatch.setattr(
        repository, "get_owner_by_nif", lambda db, nif: next(results, search(db, nif))
    )

    response = client.post("/api/permits", headers=urban, json=BODY)

    assert response.status_code == 201
    permit = db.scalar(select(Permit).where(Permit.permit_number == "200/2026"))
    assert permit.owner_id == existing.id


def test_a_repeated_number_is_a_conflict_and_creates_nothing(client: TestClient, db: Session):
    urban = add_user(db, UserRole.URBAN_PLANNING)
    client.post("/api/permits", headers=urban, json=BODY)

    response = client.post(
        "/api/permits",
        headers=urban,
        json=BODY | {"permit_number": " 200/2026 ", "owner_nif": "900000098"},
    )

    assert response.status_code == 409
    assert db.scalar(select(Owner).where(Owner.nif == "900000098")) is None
    count = select(func.count()).select_from(Permit).where(Permit.permit_number == "200/2026")
    assert db.scalar(count) == 1


def test_strips_whitespace(client: TestClient, db: Session):
    urban = add_user(db, UserRole.URBAN_PLANNING)

    response = client.post(
        "/api/permits",
        headers=urban,
        json=BODY
        | {"permit_number": " 200/2026 ", "address": "  Rua Nova 1  ", "owner_phone": "  "},
    )

    assert response.status_code == 201
    assert response.json()["address"] == "Rua Nova 1"
    assert response.json()["permit_number"] == "200/2026"
    assert db.scalar(select(Owner.phone).where(Owner.nif == "900000099")) is None


@pytest.mark.parametrize(
    "change",
    [
        {"owner_nif": "12345678"},
        {"postal_code": "3800100"},
        {"owner_email": "a@b"},
        {"permit_date": (date.today() + timedelta(days=1)).isoformat()},
        {"num_elevators": 0},
        {"address": "   "},
        {"permit_number": ""},
        {"parish": ""},
        {"owner_name": " "},
    ],
)
def test_invalid_data_is_rejected(client: TestClient, db: Session, change: dict):
    urban = add_user(db, UserRole.URBAN_PLANNING)

    assert client.post("/api/permits", headers=urban, json=BODY | change).status_code == 422


@pytest.mark.parametrize("role", [r for r in UserRole if r != UserRole.URBAN_PLANNING])
def test_only_urban_planning_creates(client: TestClient, db: Session, role: UserRole):
    assert client.post("/api/permits", headers=add_user(db, role), json=BODY).status_code == 403


def test_creating_requires_a_user(client: TestClient):
    assert client.post("/api/permits", json=BODY).status_code == 401


def _manager(db: Session) -> User:
    add_user(db, UserRole.MUNICIPAL_MANAGER)
    return db.query(User).filter_by(role=UserRole.MUNICIPAL_MANAGER).one()


def test_manager_alerts_the_owner(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    permit = add_permit(db, "097/2026", num_elevators=3)
    add_linked_elevator(db, permit, RegistrationStatus.APPROVED)
    add_linked_elevator(db, permit, RegistrationStatus.PENDING_APPROVAL)
    response = client.post(f"/api/permits/{permit.id}/alerts", headers=manager)
    assert response.status_code == 201
    db.rollback()  # only what the endpoint committed is left
    body = response.json()
    assert body["last_alert_at"] is not None
    assert body["alert_allowed_from"] == str(
        date.fromisoformat(body["last_alert_at"][:10]) + timedelta(days=15)
    )
    notice = db.scalars(select(Notice)).one()
    assert (notice.type, notice.permit_id, notice.elevator_id) == (
        NoticeType.MISSING_REGISTRATION,
        permit.id,
        None,
    )
    assert notice.sent_by == db.query(User).filter_by(role=UserRole.MUNICIPAL_MANAGER).one().id
    assert notice.recipients == "Condomínio Viseu 30 <a@ex.pt>"
    assert "prevê 3 elevadores em" in notice.body
    assert "falta registar 1 elevador no" in notice.body
    email = db.scalars(select(NoticeEmail)).one()
    assert (email.notice_id, email.to_address, email.status) == (
        notice.id,
        "a@ex.pt",
        EmailStatus.PENDING,
    )


def test_only_the_manager_can_alert(client: TestClient, db: Session):
    permit = add_permit(db, "097/2026")  # creates the urban planning user
    for role in [UserRole.OWNER, UserRole.MAINTENANCE, UserRole.INSPECTION]:
        assert (
            client.post(f"/api/permits/{permit.id}/alerts", headers=add_user(db, role)).status_code
            == 403
        )
    # Urban planning was already created by add_permit.
    assert (
        client.post(
            f"/api/permits/{permit.id}/alerts", headers={"X-User-Id": UserRole.URBAN_PLANNING.value}
        ).status_code
        == 403
    )


def test_alerting_an_unknown_permit_is_404(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    assert client.post("/api/permits/999/alerts", headers=manager).status_code == 404


def test_permit_without_missing_elevators_cannot_be_alerted(client: TestClient, db: Session):
    manager = _manager(db)
    pending = add_permit(db, "097/2026")
    add_linked_elevator(db, pending, RegistrationStatus.PENDING_APPROVAL)
    approved = add_permit(db, "098/2026")
    add_linked_elevator(db, approved, RegistrationStatus.APPROVED)

    with pytest.raises(service.NothingMissing):
        service.alert_owner(db, manager, pending.id, NOW)
    assert db.scalar(select(func.count()).select_from(Notice)) == 0
    assert db.scalar(select(func.count()).select_from(NoticeEmail)) == 0
    headers = {"X-User-Id": manager.external_id}
    assert client.post(f"/api/permits/{pending.id}/alerts", headers=headers).status_code == 409


def test_a_rejected_registration_still_counts_as_missing(db: Session):
    manager = _manager(db)
    permit = add_permit(db, "097/2026")
    add_linked_elevator(db, permit, RegistrationStatus.REJECTED)
    out = service.alert_owner(db, manager, permit.id, NOW)
    assert (out.status, out.missing) == ("missing", 1)


def test_second_alert_within_the_interval_is_refused(db: Session):
    manager = _manager(db)
    permit = add_permit(db, "097/2026")
    service.alert_owner(db, manager, permit.id, NOW)
    with pytest.raises(service.AlertTooSoon) as refused:
        service.alert_owner(db, manager, permit.id, NOW + timedelta(days=14))
    assert (refused.value.last, refused.value.allowed_from) == (
        date(2026, 10, 20),
        date(2026, 11, 4),
    )
    assert len(db.scalars(select(Notice)).all()) == 1


def test_alert_allowed_again_on_the_last_day_plus_interval(db: Session):
    manager = _manager(db)
    permit = add_permit(db, "097/2026")
    service.alert_owner(db, manager, permit.id, NOW)
    out = service.alert_owner(db, manager, permit.id, datetime(2026, 11, 4, 8, 0))
    assert out.alert_allowed_from == date(2026, 11, 19)


def test_interval_counts_calendar_days_from_the_last_alert(db: Session):
    manager = _manager(db)
    permit = add_permit(db, "097/2026")
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, datetime(2026, 10, 1, 23, 30))
    out = service.alert_owner(db, manager, permit.id, datetime(2026, 10, 16, 0, 5))  # allowed
    assert out.alert_allowed_from == date(2026, 10, 31)


def test_too_soon_via_http_is_409_with_the_dates(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    permit = add_permit(db, "097/2026")
    now = datetime.now(LOCAL_TIME).replace(tzinfo=None)
    today = now.date()
    add_notice(db, permit, NoticeType.MISSING_REGISTRATION, now)
    response = client.post(f"/api/permits/{permit.id}/alerts", headers=manager)
    assert response.status_code == 409
    assert response.json()["detail"] == (
        f"An alert was already sent on {today.isoformat()}; a new one is allowed from "
        f"{(today + timedelta(days=15)).isoformat()}"
    )


def test_list_returns_alert_allowed_from(client: TestClient, db: Session):
    manager = add_user(db, UserRole.MUNICIPAL_MANAGER)
    add_permit(db, "097/2026")
    alerted = add_permit(db, "098/2026")
    add_notice(db, alerted, NoticeType.MISSING_REGISTRATION, datetime(2026, 10, 5, 10, 0))
    by_number = {p["permit_number"]: p for p in client.get("/api/permits", headers=manager).json()}
    assert by_number["097/2026"]["alert_allowed_from"] is None
    assert by_number["098/2026"]["alert_allowed_from"] == "2026-10-20"


def test_interval_comes_from_the_settings(db: Session, monkeypatch):
    monkeypatch.setattr(settings, "missing_registration_alert_interval_days", 7)
    manager = _manager(db)
    permit = add_permit(db, "097/2026")
    service.alert_owner(db, manager, permit.id, NOW)
    out = service.alert_owner(db, manager, permit.id, NOW + timedelta(days=7))
    assert out.alert_allowed_from == date(2026, 11, 3)
