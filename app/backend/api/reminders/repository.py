from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import and_, exists, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from api.accounts.models import Owner
from api.elevators.certificate import DUE_SOON_DAYS
from api.elevators.models import Elevator, ElevatorStatus, RegistrationStatus
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
)
from api.notices.models import EmailStatus, Notice, NoticeEmail, NoticeType


@dataclass(frozen=True)
class Candidate:
    elevator: Elevator
    owner: Owner
    valid_until: date


def due_soon_candidates(db: Session, today: date) -> list[Candidate]:
    """The active, approved elevators whose last inspection was approved and is valid for at
    most DUE_SOON_DAYS more days (not past).

    The last inspection is picked first and filtered after, so an elevator whose newest
    inspection failed is not matched through an older approved one.
    """
    last = _last_inspection()
    query = (
        select(Elevator, Owner, last.c.valid_until)
        .join(last, last.c.elevator_id == Elevator.id)
        .join(Owner, Owner.id == Elevator.owner_id)
        .where(
            Elevator.status == ElevatorStatus.ACTIVE,
            Elevator.registration_status == RegistrationStatus.APPROVED,
            last.c.result == InspectionResult.APPROVED,
            last.c.valid_until >= today,
            last.c.valid_until <= today + timedelta(days=DUE_SOON_DAYS),
        )
        .order_by(Elevator.id)
    )
    return [Candidate(*row) for row in db.execute(query)]


def expired_candidates(db: Session, today: date, catch_up_days: int) -> list[Candidate]:
    """The active, approved elevators whose last inspection was approved and whose certificate
    ended between catch_up_days ago and yesterday (valid through valid_until, so expired the day
    after), and that have no inspection request still open (ELEV-89).

    An elevator inspected and approved again is not matched: its last inspection is the new one.
    One whose last inspection failed is not either (that is the failed inspection follow-up).
    """
    last = _last_inspection()
    open_request = exists().where(
        InspectionRequest.elevator_id == Elevator.id,
        InspectionRequest.status != RequestStatus.COMPLETED,
    )
    query = (
        select(Elevator, Owner, last.c.valid_until)
        .join(last, last.c.elevator_id == Elevator.id)
        .join(Owner, Owner.id == Elevator.owner_id)
        .where(
            Elevator.status == ElevatorStatus.ACTIVE,
            Elevator.registration_status == RegistrationStatus.APPROVED,
            last.c.result == InspectionResult.APPROVED,
            last.c.valid_until < today,
            last.c.valid_until >= today - timedelta(days=catch_up_days),
            ~open_request,
        )
        .order_by(Elevator.id)
    )
    return [Candidate(*row) for row in db.execute(query)]


def _last_inspection():
    """Each elevator's last inspection (its result and validity), picked before any filter, so
    an elevator is not matched through an older inspection."""
    return (
        select(InspectionRequest.elevator_id, Inspection.result, Inspection.valid_until)
        .join(Inspection, Inspection.request_id == InspectionRequest.id)
        .ext(distinct_on(InspectionRequest.elevator_id))
        .order_by(
            InspectionRequest.elevator_id, Inspection.performed_date.desc(), Inspection.id.desc()
        )
        .subquery()
    )


def add_expiry_notice(
    db: Session,
    *,
    elevator_id: int,
    valid_until: date,
    subject: str,
    body: str,
    recipients: str,
    created_at: datetime,
) -> Notice | None:
    """The new expired certificate notice, or None if the elevator already has it for this
    certificate. The unique index (type, elevator_id, due_date) decides, so two runs cannot both
    create it."""
    insert = (
        pg_insert(Notice)
        .values(
            type=NoticeType.CERTIFICATE_EXPIRED,
            elevator_id=elevator_id,
            due_date=valid_until,
            subject=subject,
            body=body,
            recipients=recipients,
            created_at=created_at,
        )
        .on_conflict_do_nothing(
            index_elements=["type", "elevator_id", "due_date"],
            index_where=and_(Notice.due_date.is_not(None), Notice.days_before.is_(None)),
        )
        .returning(Notice.id)
    )
    notice_id = db.scalar(insert)
    return db.get(Notice, notice_id) if notice_id is not None else None


def add_reminder(
    db: Session,
    *,
    elevator_id: int,
    due_date: date,
    days_before: int,
    subject: str,
    body: str,
    recipients: str,
    created_at: datetime,
) -> Notice | None:
    """The new reminder, or None if the elevator already has it for this deadline and
    threshold. The unique index decides, so two processes cannot both create it."""
    insert = (
        pg_insert(Notice)
        .values(
            type=NoticeType.INSPECTION_DUE,
            elevator_id=elevator_id,
            due_date=due_date,
            days_before=days_before,
            subject=subject,
            body=body,
            recipients=recipients,
            created_at=created_at,
        )
        .on_conflict_do_nothing(
            index_elements=["elevator_id", "due_date", "days_before"],
            index_where=Notice.type == NoticeType.INSPECTION_DUE,
        )
        .returning(Notice.id)
    )
    notice_id = db.scalar(insert)
    return db.get(Notice, notice_id) if notice_id is not None else None


def lock_pending_emails(db: Session) -> list[tuple[NoticeEmail, Notice]]:
    """The pending emails with their notices, locked until the end of the transaction. Rows
    another run already holds are skipped, since that run is sending them."""
    query = (
        select(NoticeEmail, Notice)
        .join(Notice, Notice.id == NoticeEmail.notice_id)
        .where(NoticeEmail.status == EmailStatus.PENDING)
        .order_by(NoticeEmail.id)
        .with_for_update(skip_locked=True, of=NoticeEmail)
    )
    return [(email, notice) for email, notice in db.execute(query)]
