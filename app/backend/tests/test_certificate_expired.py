"""The day after the certificate ends, the owner is told it expired, once (ELEV-89).

The certificate is valid through valid_until; the elevator is "Em atraso" the day after. Only an
active, approved elevator whose last inspection was approved, and with no inspection request
still open, gets the notice. Missed days are caught up within NOTICE_CATCH_UP_DAYS (7).
"""

from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.elevators.models import Elevator, ElevatorStatus, EquipmentType, RegistrationStatus
from api.inspections.models import InspectionRequest, InspectionResult, RequestStatus, RequestType
from api.notices.models import EmailStatus, Notice, NoticeEmail, NoticeType
from api.reminders import service
from tests.test_inspection_reminders import FakeSender, add_elevator, add_inspection

TODAY = date(2026, 12, 13)
NOW = datetime(2026, 12, 13, 9, 0)
YESTERDAY = TODAY - timedelta(days=1)


def expired_notices(db: Session) -> list[Notice]:
    query = select(Notice).where(Notice.type == NoticeType.CERTIFICATE_EXPIRED)
    return list(db.scalars(query.order_by(Notice.id)))


def emails_of(db: Session, notice: Notice) -> list[NoticeEmail]:
    return list(db.scalars(select(NoticeEmail).where(NoticeEmail.notice_id == notice.id)))


@pytest.fixture
def elevator(db: Session) -> Elevator:
    return add_elevator(db, "01.05.0079")


def test_the_day_after_the_certificate_ends_the_owner_is_told(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY, performed=date(2024, 12, 12))

    service.create_expiry_notices(db, TODAY, NOW)

    [notice] = expired_notices(db)
    assert notice.elevator_id == elevator.id
    assert notice.due_date == YESTERDAY
    assert notice.sent_by is None  # Automatic.
    assert notice.created_at == NOW
    assert notice.subject == "Certificado de inspeção caducado"
    assert notice.recipients == "Condomínio 01.05.0079 <dono@ex.pt>"
    assert "caducou a 12/12/2026" in notice.body
    assert "01.05.0079" in notice.body
    assert "Solicitamos que apresente o pedido de inspeção periódica" in notice.body
    [email] = emails_of(db, notice)
    assert email.to_address == "dono@ex.pt"
    assert email.status == EmailStatus.PENDING


@pytest.mark.parametrize(
    ("valid_until", "told"),
    [
        (TODAY, False),  # still valid today
        (YESTERDAY, True),  # the day after: today
        (TODAY - timedelta(days=7), True),  # missed days, still caught up
        (TODAY - timedelta(days=8), False),  # too old: left to the manager
    ],
    ids=["valid today", "ended yesterday", "ended 7 days ago", "ended 8 days ago"],
)
def test_only_the_certificates_that_just_expired(
    db: Session, elevator: Elevator, valid_until: date, told: bool
):
    add_inspection(db, elevator, valid_until=valid_until)

    service.create_expiry_notices(db, TODAY, NOW)

    assert bool(expired_notices(db)) is told


def test_running_again_tells_nobody_twice(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY)

    service.create_expiry_notices(db, TODAY, NOW)
    service.create_expiry_notices(db, TODAY, NOW)
    service.create_expiry_notices(db, TODAY + timedelta(days=1), NOW + timedelta(days=1))

    assert len(expired_notices(db)) == 1


def test_a_missed_day_is_sent_on_the_next_run(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY)
    later = TODAY + timedelta(days=3)

    service.create_expiry_notices(db, later, datetime(2026, 12, 16, 9, 0))

    [notice] = expired_notices(db)
    assert notice.due_date == YESTERDAY


def test_approved_again_before_the_end_gets_nothing(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY, performed=date(2024, 12, 12))
    add_inspection(db, elevator, valid_until=date(2028, 12, 1), performed=date(2026, 12, 1))

    service.create_expiry_notices(db, TODAY, NOW)

    assert expired_notices(db) == []


def test_a_failed_last_inspection_gets_nothing_here(db: Session, elevator: Elevator):
    """Covered by the failed inspection follow-up (ELEV-76)."""
    add_inspection(db, elevator, valid_until=YESTERDAY, performed=date(2024, 12, 12))
    add_inspection(
        db, elevator, valid_until=None, performed=date(2026, 12, 1), result=InspectionResult.FAILED
    )

    service.create_expiry_notices(db, TODAY, NOW)

    assert expired_notices(db) == []


@pytest.mark.parametrize("status", [RequestStatus.AWAITING_SCHEDULING, RequestStatus.SCHEDULED])
def test_an_inspection_already_requested_gets_nothing(
    db: Session, elevator: Elevator, status: RequestStatus
):
    inspection = add_inspection(db, elevator, valid_until=YESTERDAY)
    company_id = db.get(InspectionRequest, inspection.request_id).inspection_company_id
    db.add(
        InspectionRequest(
            process_number="2026/0999",
            elevator_id=elevator.id,
            inspection_company_id=company_id,
            type=RequestType.PERIODIC,
            equipment_type=EquipmentType.ELEVATOR,
            status=status,
            submitted_at=datetime(2026, 12, 1),
        )
    )
    db.flush()

    service.create_expiry_notices(db, TODAY, NOW)

    assert expired_notices(db) == []


@pytest.mark.parametrize(
    "fields",
    [
        {"status": ElevatorStatus.INACTIVE},
        {"status": ElevatorStatus.SEALED},
        {"registration_status": RegistrationStatus.PENDING_APPROVAL},
    ],
    ids=["inactive", "sealed", "not registered"],
)
def test_only_active_registered_elevators(db: Session, fields: dict):
    lift = add_elevator(db, "01.05.0112", **fields)
    add_inspection(db, lift, valid_until=YESTERDAY)

    service.create_expiry_notices(db, TODAY, NOW)

    assert expired_notices(db) == []


def test_the_daily_job_sends_the_email_once(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY)
    sender = FakeSender()

    service.run_daily(db, sender, TODAY, NOW)
    service.run_daily(db, sender, TODAY, NOW)

    [mail] = [m for m in sender.sent if m.subject == "Certificado de inspeção caducado"]
    assert mail.to == "dono@ex.pt"
    assert mail.body.startswith("Exmo.(a) Senhor(a),")


def test_a_failed_email_is_tried_again(db: Session, elevator: Elevator):
    add_inspection(db, elevator, valid_until=YESTERDAY)

    service.run_daily(db, FakeSender(failing={"dono@ex.pt"}), TODAY, NOW)
    [email] = emails_of(db, expired_notices(db)[0])
    assert email.status == EmailStatus.PENDING

    service.send_pending_emails(db, FakeSender(), NOW + timedelta(hours=1))
    db.refresh(email)
    assert email.status == EmailStatus.SENT
