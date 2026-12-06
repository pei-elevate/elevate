"""Manage Failed Inspection: the maintenance company sees its failed inspections and the
municipal manager all of them (ELEV-62)."""

from dataclasses import dataclass
from datetime import date, datetime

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

URL = "/api/inspections/failed"
MAINTENANCE_A = {"X-User-Id": "maintenance-a"}
MAINTENANCE_B = {"X-User-Id": "maintenance-b"}
MAINTENANCE_NONE = {"X-User-Id": "maintenance-none"}
MANAGER = {"X-User-Id": "manager"}
OWNER = {"X-User-Id": "owner"}
INSPECTION = {"X-User-Id": "inspection"}
URBAN_PLANNING = {"X-User-Id": "urban-planning"}


@dataclass
class Failures:
    """A's pending and resolved failures, B's pending one, and an approved one of A."""

    a_pending: Inspection
    a_resolved: Inspection
    b_pending: Inspection
    a_approved: Inspection


def user(external_id: str, role: UserRole, **fields) -> User:
    return User(
        external_id=external_id,
        name=external_id,
        email=f"{external_id}@ex.pt",
        role=role,
        **fields,
    )


@pytest.fixture
def failures(db: Session) -> Failures:
    a = MaintenanceCompany(name="Elevar, Lda.")
    b = MaintenanceCompany(name="Ascensores Ria, Lda.")
    owner = Owner(name="Condomínio Gravito 18", nif="900000001", email="owner@ex.pt")
    inspector = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2026, 1, 1))
    db.add_all([a, b, owner, inspector])
    db.flush()
    db.add_all(
        [
            user("maintenance-a", UserRole.MAINTENANCE, maintenance_company_id=a.id),
            user("maintenance-b", UserRole.MAINTENANCE, maintenance_company_id=b.id),
            user("maintenance-none", UserRole.MAINTENANCE),
            user("manager", UserRole.MUNICIPAL_MANAGER),
            user("owner", UserRole.OWNER, owner_id=owner.id),
            user("inspection", UserRole.INSPECTION, inspection_company_id=inspector.id),
            user("urban-planning", UserRole.URBAN_PLANNING),
        ]
    )

    def elevator(reference: str, address: str, company: MaintenanceCompany) -> Elevator:
        return Elevator(
            internal_reference=reference,
            dge_number=f"DGE-10{reference[-3:]}",
            owner_id=owner.id,
            maintenance_company_id=company.id,
            address=address,
            postal_code="3810-000",
            parish="Glória e Vera Cruz",
            service_date=date(2020, 1, 1),
        )

    a1 = elevator("01.05.0285", "Rua da Pega 14", a)
    a2 = elevator("01.05.0231", "Rua Eng. Von Haff 40", a)
    a3 = elevator("01.05.0079", "Rua de Viseu 12", a)
    b1 = elevator("01.05.0247", "Rua Direita 64", b)
    db.add_all([a1, a2, a3, b1])
    db.flush()

    def inspected(number: str, on: Elevator, **fields) -> Inspection:
        request = InspectionRequest(
            process_number=number,
            elevator_id=on.id,
            inspection_company_id=inspector.id,
            type=RequestType.PERIODIC,
            equipment_type=EquipmentType.ELEVATOR,
            status=RequestStatus.COMPLETED,
            submitted_at=datetime(2026, 10, 1),
        )
        db.add(request)
        db.flush()
        inspection = Inspection(request_id=request.id, report_file=f"{number[-4:]}.pdf", **fields)
        db.add(inspection)
        db.flush()
        return inspection

    def failed(number: str, on: Elevator, performed: date, status: FailedInspectionStatus):
        return inspected(
            number,
            on,
            performed_date=performed,
            result=InspectionResult.FAILED,
            correction_deadline=date(performed.year, performed.month + 1, performed.day),
            nonconformities="Iluminação da cabina insuficiente.\nBotão de alarme sem resposta.",
            failed_status=status,
        )

    result = Failures(
        a_pending=failed(
            "2026/0385", a1, date(2026, 11, 27), FailedInspectionStatus.ACTION_REQUIRED
        ),
        a_resolved=failed("2026/0270", a2, date(2026, 9, 18), FailedInspectionStatus.RESOLVED),
        b_pending=failed(
            "2026/0290", b1, date(2026, 10, 2), FailedInspectionStatus.ACTION_REQUIRED
        ),
        a_approved=inspected(
            "2025/0118",
            a3,
            performed_date=date(2025, 3, 3),
            result=InspectionResult.APPROVED,
            valid_until=date(2027, 3, 3),
        ),
    )
    result.a_resolved.correction_notes = "Encravamento substituído."
    result.a_resolved.resolved_at = datetime(2026, 10, 10, 9, 30)
    # The owner already requested the re-inspection of A's resolved failure.
    db.add(
        InspectionRequest(
            process_number="2026/0362",
            elevator_id=a2.id,
            inspection_company_id=inspector.id,
            original_inspection_id=result.a_resolved.id,
            type=RequestType.REINSPECTION,
            equipment_type=EquipmentType.ELEVATOR,
            status=RequestStatus.AWAITING_SCHEDULING,
            submitted_at=datetime(2026, 10, 12),
        )
    )
    db.flush()
    return result


def ids(response) -> list[int]:
    return [row["id"] for row in response.json()["items"]]


def test_maintenance_sees_only_its_failed_inspections(client: TestClient, failures: Failures):
    response = client.get(URL, headers=MAINTENANCE_A)

    assert response.status_code == 200
    assert response.json()["total"] == 2
    assert set(ids(response)) == {failures.a_pending.id, failures.a_resolved.id}


def test_the_manager_sees_all_failed_inspections(client: TestClient, failures: Failures):
    response = client.get(URL, headers=MANAGER)

    assert set(ids(response)) == {
        failures.a_pending.id,
        failures.a_resolved.id,
        failures.b_pending.id,
    }


def test_pending_ones_come_first_then_by_deadline(client: TestClient, failures: Failures):
    response = client.get(URL, headers=MANAGER)

    assert ids(response) == [failures.b_pending.id, failures.a_pending.id, failures.a_resolved.id]


@pytest.mark.parametrize(
    ("status", "expected"),
    [("action_required", "a_pending"), ("resolved", "a_resolved")],
)
def test_filter_by_failed_status(
    client: TestClient, failures: Failures, status: str, expected: str
):
    response = client.get(URL, params={"failed_status": status}, headers=MAINTENANCE_A)

    assert ids(response) == [getattr(failures, expected).id]


@pytest.mark.parametrize("text", ["0285", "pega", "2026/0385", "DGE-10285"])
def test_search_by_reference_address_process_or_dge(
    client: TestClient, failures: Failures, text: str
):
    response = client.get(URL, params={"q": text}, headers=MAINTENANCE_A)

    assert ids(response) == [failures.a_pending.id]


def test_paginated(client: TestClient, failures: Failures):
    response = client.get(URL, params={"size": 1, "page": 2}, headers=MANAGER)

    body = response.json()
    assert (body["total"], body["page"], body["size"]) == (3, 2, 1)
    assert ids(response) == [failures.a_pending.id]


def test_the_reinspection_status_is_shown(client: TestClient, failures: Failures):
    rows = {row["id"]: row for row in client.get(URL, headers=MAINTENANCE_A).json()["items"]}

    assert rows[failures.a_resolved.id]["reinspection_status"] == "awaiting_scheduling"
    assert rows[failures.a_pending.id]["reinspection_status"] is None


def test_fields_of_a_row(client: TestClient, failures: Failures):
    rows = {row["id"]: row for row in client.get(URL, headers=MAINTENANCE_A).json()["items"]}
    pending, resolved = rows[failures.a_pending.id], rows[failures.a_resolved.id]

    assert pending == {
        "id": failures.a_pending.id,
        "request_id": failures.a_pending.request_id,
        "process_number": "2026/0385",
        "elevator": {
            "id": pending["elevator"]["id"],
            "internal_reference": "01.05.0285",
            "address": "Rua da Pega 14",
            "maintenance_company": {"name": "Elevar, Lda."},
        },
        "performed_date": "2026-11-27",
        "correction_deadline": "2026-12-27",
        "nonconformities": "Iluminação da cabina insuficiente.\nBotão de alarme sem resposta.",
        "failed_status": "action_required",
        "correction_notes": None,
        "resolved_at": None,
        "reinspection_status": None,
    }
    assert resolved["correction_notes"] == "Encravamento substituído."
    assert resolved["resolved_at"] == "2026-10-10T09:30:00"


@pytest.mark.parametrize(
    "headers", [OWNER, INSPECTION, URBAN_PLANNING], ids=["owner", "inspection", "urban planning"]
)
def test_other_profiles_cannot_list_failed_inspections(
    client: TestClient, failures: Failures, headers: dict
):
    assert client.get(URL, headers=headers).status_code == 403


def test_maintenance_user_without_company_sees_nothing(client: TestClient, failures: Failures):
    response = client.get(URL, headers=MAINTENANCE_NONE)

    assert response.status_code == 200
    assert response.json()["total"] == 0
    assert ids(response) == []


def test_an_unknown_failed_status_is_refused(client: TestClient, failures: Failures):
    response = client.get(URL, params={"failed_status": "maybe"}, headers=MAINTENANCE_A)

    assert response.status_code == 422


# Confirming the correction (ELEV-62): only the maintenance company of the elevator, once.


def resolve(client: TestClient, inspection: Inspection, notes: str, headers: dict = MAINTENANCE_A):
    return client.post(
        f"{URL}/{inspection.id}/resolve", json={"correction_notes": notes}, headers=headers
    )


def lisbon_now() -> datetime:
    from api.inspections.schemas import LOCAL_TIME

    return datetime.now(LOCAL_TIME).replace(tzinfo=None)


def test_maintenance_confirms_the_correction(client: TestClient, db: Session, failures: Failures):
    before = lisbon_now()
    response = resolve(client, failures.a_pending, "  Iluminação reparada.\nAlarme testado.  ")
    after = lisbon_now()

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == failures.a_pending.id
    assert body["failed_status"] == "resolved"
    assert body["correction_notes"] == "Iluminação reparada.\nAlarme testado."
    assert body["process_number"] == "2026/0385"
    db.refresh(failures.a_pending)
    assert failures.a_pending.failed_status == FailedInspectionStatus.RESOLVED
    assert failures.a_pending.correction_notes == "Iluminação reparada.\nAlarme testado."
    # The server's clock, Aveiro's time without a time zone; never sent by the client.
    assert before <= failures.a_pending.resolved_at <= after


def test_the_date_sent_by_the_client_is_ignored(
    client: TestClient, db: Session, failures: Failures
):
    response = client.post(
        f"{URL}/{failures.a_pending.id}/resolve",
        json={"correction_notes": "Reparado.", "resolved_at": "2020-01-01T00:00:00"},
        headers=MAINTENANCE_A,
    )

    assert response.status_code == 200
    db.refresh(failures.a_pending)
    assert failures.a_pending.resolved_at.year == lisbon_now().year


def test_the_service_records_the_time_it_is_given(db: Session, failures: Failures):
    from sqlalchemy import select

    from api.inspections import service

    maintenance = db.scalar(select(User).where(User.external_id == "maintenance-a"))
    now = datetime(2026, 12, 7, 10, 32)

    inspection = service.resolve_failed(db, maintenance, failures.a_pending.id, "Reparado.", now)

    assert inspection.resolved_at == now
    assert inspection.failed_status == FailedInspectionStatus.RESOLVED


def test_another_companys_failed_inspection_is_not_found(
    client: TestClient, db: Session, failures: Failures
):
    response = resolve(client, failures.b_pending, "Reparado.")

    assert response.status_code == 404
    db.refresh(failures.b_pending)
    assert failures.b_pending.failed_status == FailedInspectionStatus.ACTION_REQUIRED
    assert failures.b_pending.correction_notes is None


@pytest.mark.parametrize("which", ["a_approved", "missing"])
def test_only_a_failed_inspection_can_be_resolved(
    client: TestClient, failures: Failures, which: str
):
    url = f"{URL}/999999/resolve" if which == "missing" else None
    if url is None:
        response = resolve(client, getattr(failures, which), "Reparado.")
    else:
        response = client.post(url, json={"correction_notes": "Reparado."}, headers=MAINTENANCE_A)

    assert response.status_code == 404


def test_an_already_resolved_one_is_refused(client: TestClient, db: Session, failures: Failures):
    response = resolve(client, failures.a_resolved, "Outra vez.")

    assert response.status_code == 409
    db.refresh(failures.a_resolved)
    assert failures.a_resolved.correction_notes == "Encravamento substituído."
    assert failures.a_resolved.resolved_at == datetime(2026, 10, 10, 9, 30)


def test_confirming_twice_keeps_the_first(client: TestClient, db: Session, failures: Failures):
    assert resolve(client, failures.a_pending, "Primeira.").status_code == 200
    assert resolve(client, failures.a_pending, "Segunda.").status_code == 409

    db.refresh(failures.a_pending)
    assert failures.a_pending.correction_notes == "Primeira."


@pytest.mark.parametrize(
    "notes", ["", "   ", "x" * 2001], ids=["empty", "only spaces", "over 2000 characters"]
)
def test_what_was_corrected_is_required_and_bounded(
    client: TestClient, db: Session, failures: Failures, notes: str
):
    response = resolve(client, failures.a_pending, notes)

    assert response.status_code == 422
    db.refresh(failures.a_pending)
    assert failures.a_pending.failed_status == FailedInspectionStatus.ACTION_REQUIRED
    assert failures.a_pending.correction_notes is None


def test_2000_characters_are_accepted(client: TestClient, failures: Failures):
    assert resolve(client, failures.a_pending, "x" * 2000).status_code == 200


@pytest.mark.parametrize(
    "headers",
    [MANAGER, OWNER, INSPECTION, URBAN_PLANNING],
    ids=["manager", "owner", "inspection", "urban planning"],
)
def test_only_the_maintenance_company_confirms(
    client: TestClient, db: Session, failures: Failures, headers: dict
):
    response = resolve(client, failures.a_pending, "Reparado.", headers=headers)

    assert response.status_code == 403
    db.refresh(failures.a_pending)
    assert failures.a_pending.failed_status == FailedInspectionStatus.ACTION_REQUIRED


def test_a_maintenance_user_without_company_finds_nothing(client: TestClient, failures: Failures):
    assert resolve(client, failures.a_pending, "Reparado.", MAINTENANCE_NONE).status_code == 404


def test_the_list_shows_the_correction(client: TestClient, failures: Failures):
    resolve(client, failures.a_pending, "Reparado.")

    response = client.get(URL, params={"failed_status": "resolved"}, headers=MAINTENANCE_A)

    rows = {row["id"]: row for row in response.json()["items"]}
    assert rows[failures.a_pending.id]["correction_notes"] == "Reparado."


# The owner is told when the correction is confirmed (ELEV-62, part 2).


def correction_notices(db: Session, inspection: Inspection) -> list:
    from sqlalchemy import select

    from api.notices.models import Notice, NoticeType

    elevator_id = db.get(InspectionRequest, inspection.request_id).elevator_id
    return db.scalars(
        select(Notice).where(
            Notice.type == NoticeType.CORRECTION_CONFIRMED, Notice.elevator_id == elevator_id
        )
    ).all()


def emails_of(db: Session, notice) -> list:
    from sqlalchemy import select

    from api.notices.models import NoticeEmail

    return db.scalars(select(NoticeEmail).where(NoticeEmail.notice_id == notice.id)).all()


def resolve_on(db: Session, failures: Failures, inspection: Inspection, now: datetime):
    from sqlalchemy import select

    from api.inspections import service

    maintenance = db.scalar(select(User).where(User.external_id == "maintenance-a"))
    return service.resolve_failed(db, maintenance, inspection.id, "Iluminação reparada.", now)


def test_without_a_request_the_owner_gets_a_notice_and_an_email(db: Session, failures: Failures):
    from api.notices.models import EmailStatus

    resolve_on(db, failures, failures.a_pending, datetime(2026, 12, 7, 10, 32))

    [notice] = correction_notices(db, failures.a_pending)
    assert notice.subject == "Correção da inspeção reprovada confirmada"
    assert notice.sent_by is None  # Automatic.
    assert notice.recipients == "Condomínio Gravito 18 <owner@ex.pt>"
    assert notice.created_at == datetime(2026, 12, 7, 10, 32)
    assert "Elevar, Lda. confirmou a 07/12/2026" in notice.body
    assert "01.05.0285" in notice.body
    assert "Rua da Pega 14" in notice.body
    assert "Iluminação reparada." in notice.body
    assert "Pode pedir a reinspeção à Câmara Municipal de Aveiro até 27/12/2026." in notice.body
    [email] = emails_of(db, notice)
    assert email.to_address == "owner@ex.pt"
    assert email.status == EmailStatus.PENDING


def test_after_the_deadline_the_owner_is_told_to_request_it_soon(db: Session, failures: Failures):
    resolve_on(db, failures, failures.a_pending, datetime(2026, 12, 28, 9, 0))

    [notice] = correction_notices(db, failures.a_pending)
    assert (
        "O prazo para pedir a reinspeção terminou a 27/12/2026: peça-a o quanto antes."
        in notice.body
    )
    assert "Pode pedir a reinspeção" not in notice.body
    assert len(emails_of(db, notice)) == 1


def test_on_the_last_day_the_owner_can_still_request_it(db: Session, failures: Failures):
    resolve_on(db, failures, failures.a_pending, datetime(2026, 12, 27, 18, 0))

    [notice] = correction_notices(db, failures.a_pending)
    assert "até 27/12/2026" in notice.body


def test_with_a_request_already_made_the_owner_gets_a_notice_only(db: Session, failures: Failures):
    request = db.get(InspectionRequest, failures.a_pending.request_id)
    db.add(
        InspectionRequest(
            process_number="2026/0400",
            elevator_id=request.elevator_id,
            inspection_company_id=request.inspection_company_id,
            original_inspection_id=failures.a_pending.id,
            type=RequestType.REINSPECTION,
            equipment_type=EquipmentType.ELEVATOR,
            status=RequestStatus.AWAITING_SCHEDULING,
            submitted_at=datetime(2026, 12, 2),
        )
    )
    db.flush()

    resolve_on(db, failures, failures.a_pending, datetime(2026, 12, 7, 10, 32))

    [notice] = correction_notices(db, failures.a_pending)
    assert "A reinspeção que já pediu segue para agendamento." in notice.body
    assert "Pode pedir a reinspeção" not in notice.body
    assert emails_of(db, notice) == []


@pytest.mark.parametrize(
    ("which", "notes", "status"),
    [
        ("b_pending", "Reparado.", 404),
        ("a_resolved", "Reparado.", 409),
        ("a_pending", "   ", 422),
    ],
    ids=["another company", "already resolved", "empty text"],
)
def test_a_refused_correction_tells_nobody(
    client: TestClient, db: Session, failures: Failures, which: str, notes: str, status: int
):
    inspection = getattr(failures, which)

    assert resolve(client, inspection, notes).status_code == status
    assert correction_notices(db, inspection) == []


def test_the_owner_and_the_manager_see_the_notice_on_the_elevator(
    client: TestClient, db: Session, failures: Failures
):
    from api.elevators.models import RegistrationStatus

    request = db.get(InspectionRequest, failures.a_pending.request_id)
    elevator = db.get(Elevator, request.elevator_id)
    elevator.registration_status = RegistrationStatus.APPROVED
    db.flush()

    resolve(client, failures.a_pending, "Reparado.")

    for headers in (OWNER, MANAGER):
        notices = client.get(f"/api/elevators/{elevator.id}/notices", headers=headers).json()
        assert [n["type"] for n in notices] == ["correction_confirmed"], headers


def test_the_hourly_job_sends_the_email_once(db: Session, failures: Failures):
    from api.reminders.service import send_pending_emails

    class Sender:
        def __init__(self):
            self.sent = []

        def send(self, mails):
            self.sent.extend(mails)
            return [None] * len(mails)

    resolve_on(db, failures, failures.a_pending, datetime(2026, 12, 7, 10, 32))
    sender = Sender()

    send_pending_emails(db, sender, datetime(2026, 12, 7, 10, 35))
    send_pending_emails(db, sender, datetime(2026, 12, 7, 11, 30))

    [mail] = sender.sent
    assert mail.to == "owner@ex.pt"
    assert mail.subject == "Correção da inspeção reprovada confirmada"
    assert mail.body.startswith("Exmo.(a) Senhor(a),")
