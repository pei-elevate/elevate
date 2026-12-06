"""The deadline follow-up of a failed inspection (ELEV-76), run by the daily job of the reminders.

The day after the owner's deadline to request the re-inspection (`correction_deadline`), whoever
is late is told, once:

- requested but not corrected (case 3): the maintenance company (notice + email) and the owner
  (notice only: they did their part);
- corrected but not requested (case 4): the owner (notice + email);
- neither (case 5): the maintenance company (notice + email) and the owner (notice + email).

Each one is told only what is late on their own side, without mentioning the other.

Deadlines of the last 7 days are caught up after a stop; older ones are left to the manager,
who sees them on «Inspeções reprovadas».
"""

import logging
from datetime import date, datetime, timedelta

from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, joinedload

from api.elevators.models import Elevator
from api.inspections import followup_message as message
from api.inspections import repository
from api.inspections.models import (
    FailedInspectionStatus,
    Inspection,
    InspectionRequest,
    InspectionResult,
)
from api.notices.models import Notice, NoticeEmail, NoticeType

log = logging.getLogger(__name__)

# How far back a missed deadline is still told (after the server was stopped for some days).
CATCH_UP = timedelta(days=7)


def create_followups(db: Session, today: date, now: datetime) -> list[Notice]:
    """Creates the follow-ups the deadlines call for today, with their pending emails, and
    returns the new ones. Running it again creates nothing.

    Not committed: the caller commits, before any email is sent.
    """
    created: list[Notice] = []
    for inspection in _candidates(db, today):
        deadline = inspection.correction_deadline
        if deadline is None:  # The query only returns ones with a deadline.
            continue
        elevator = inspection.request.elevator
        corrected = inspection.failed_status == FailedInspectionStatus.RESOLVED
        requested = repository.has_reinspection(db, inspection.id)
        if corrected and requested:
            continue
        if not corrected:
            created += _tell_maintenance(db, inspection, elevator, deadline, now)
        created += _tell_owner(db, inspection, elevator, deadline, now, requested=requested)
    db.flush()
    return created


def _candidates(db: Session, today: date) -> list[Inspection]:
    """The failed inspections whose deadline ended between CATCH_UP ago and yesterday."""
    query = (
        select(Inspection)
        .join(Inspection.request)
        .options(
            joinedload(Inspection.request)
            .joinedload(InspectionRequest.elevator)
            .options(joinedload(Elevator.owner), joinedload(Elevator.maintenance_company))
        )
        .where(
            Inspection.result == InspectionResult.FAILED,
            Inspection.correction_deadline >= today - CATCH_UP,
            Inspection.correction_deadline < today,
        )
        .order_by(Inspection.correction_deadline, Inspection.id)
    )
    return list(db.scalars(query).unique())


def _tell_maintenance(
    db: Session, inspection: Inspection, elevator: Elevator, deadline: date, now: datetime
) -> list[Notice]:
    company = elevator.maintenance_company
    notice = _add(
        db,
        NoticeType.CORRECTION_OVERDUE,
        elevator,
        deadline,
        message.MAINTENANCE_SUBJECT,
        message.maintenance_body(
            elevator,
            inspection.performed_date,
            deadline,
            inspection.nonconformities or "",
        ),
        f"{company.name} <{company.email}>" if company.email else company.name,
        now,
    )
    if notice is None:
        return []
    if company.email:
        db.add(NoticeEmail(notice_id=notice.id, to_address=company.email))
    else:
        log.warning(
            "Maintenance company %s has no email: notice %s (elevator %s) is not emailed",
            company.name,
            notice.id,
            elevator.internal_reference,
        )
    return [notice]


def _tell_owner(
    db: Session,
    inspection: Inspection,
    elevator: Elevator,
    deadline: date,
    now: datetime,
    *,
    requested: bool,
) -> list[Notice]:
    owner = elevator.owner
    notice = _add(
        db,
        NoticeType.REINSPECTION_DEADLINE,
        elevator,
        deadline,
        message.OWNER_WAITING_SUBJECT if requested else message.OWNER_SUBJECT,
        message.owner_body(
            elevator,
            inspection.performed_date,
            deadline,
            requested=requested,
        ),
        f"{owner.name} <{owner.email}>",
        now,
    )
    if notice is None:
        return []
    # Case 3: the owner already requested the re-inspection, the notice is enough.
    if not requested and owner.email:
        db.add(NoticeEmail(notice_id=notice.id, to_address=owner.email))
    return [notice]


def _add(
    db: Session,
    type_: NoticeType,
    elevator: Elevator,
    deadline: date,
    subject: str,
    body: str,
    recipients: str,
    now: datetime,
) -> Notice | None:
    """The new follow-up, or None if the elevator already has one of this type for this
    deadline. The unique index decides, so two runs cannot both create it."""
    insert = (
        pg_insert(Notice)
        .values(
            type=type_,
            elevator_id=elevator.id,
            due_date=deadline,
            subject=subject,
            body=body,
            recipients=recipients,
            created_at=now,
        )
        .on_conflict_do_nothing(
            index_elements=["type", "elevator_id", "due_date"],
            index_where=and_(Notice.due_date.is_not(None), Notice.days_before.is_(None)),
        )
        .returning(Notice.id)
    )
    notice_id = db.scalar(insert)
    return None if notice_id is None else db.get(Notice, notice_id)
