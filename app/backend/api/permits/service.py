"""Use permits (alvarás) logged by Urban Planning and followed up by the municipal manager."""

from datetime import date, datetime, timedelta

from sqlalchemy import Row
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from api.accounts.models import Owner, User
from api.config import settings
from api.notices.models import Notice, NoticeEmail, NoticeType
from api.permits import alert_message, repository
from api.permits.models import Permit
from api.permits.schemas import NewPermit, PermitOut, PermitStatus


class PermitNumberTaken(Exception):
    pass


class PermitNotFound(Exception):
    """No such permit."""


class NothingMissing(Exception):
    """The permit has no elevators missing registration."""


class AlertTooSoon(Exception):
    """The permit was already alerted, and the interval has not passed."""

    def __init__(self, last: date, allowed_from: date):
        self.last = last
        self.allowed_from = allowed_from


def permit_counts(num_elevators: int, registered: int, pending: int) -> tuple[int, PermitStatus]:
    """How many elevators are still missing, and the permit's status.

    Rejected registrations count as missing. More approved elevators than the permit
    declares still give registered, never a negative count.
    """
    missing = max(num_elevators - registered - pending, 0)
    if registered >= num_elevators:
        return missing, "registered"
    if missing == 0 and pending > 0:
        return missing, "pending"
    return missing, "missing"


def alert_allowed_from(last_alert_at: datetime | None) -> date | None:
    """The first date a manual alert may be sent again, or None if the permit was never
    alerted. The interval counts in calendar days from the date of the last alert."""
    if last_alert_at is None:
        return None
    return last_alert_at.date() + timedelta(days=settings.missing_registration_alert_interval_days)


def list_permits(db: Session) -> list[PermitOut]:
    return [
        _to_out(row.Permit, row.owner_name, row.registered, row.pending, row.last_alert_at)
        for row in repository.list_permits(db)
    ]


def create_permit(db: Session, user: User, data: NewPermit) -> PermitOut:
    """Log a permit. The owner is found by NIF and left unchanged, or created."""
    # Checked before touching the owner, so a repeated number leaves nothing behind.
    if repository.permit_number_exists(db, data.permit_number):
        raise PermitNumberTaken

    owner = _owner(db, data)
    permit = Permit(
        created_by=user.id,
        owner_id=owner.id,
        maintenance_company_id=None,
        permit_number=data.permit_number,
        permit_date=data.permit_date,
        address=data.address,
        postal_code=data.postal_code,
        parish=data.parish,
        num_elevators=data.num_elevators,
    )
    db.add(permit)
    try:
        db.commit()
    except IntegrityError:
        # Another request took the same number in the meantime.
        db.rollback()
        raise PermitNumberTaken from None
    return _to_out(permit, owner.name, registered=0, pending=0, last_alert_at=None)


def _owner(db: Session, data: NewPermit) -> Owner:
    """The owner with the NIF, left unchanged, or a new one."""
    owner = repository.get_owner_by_nif(db, data.owner_nif)
    if owner is not None:
        return owner

    owner = Owner(
        type=None,
        name=data.owner_name,
        nif=data.owner_nif,
        email=data.owner_email,
        phone=data.owner_phone,
    )
    try:
        with db.begin_nested():
            db.add(owner)
    except IntegrityError:
        # Another request created the same owner in the meantime.
        existing = repository.get_owner_by_nif(db, data.owner_nif)
        if existing is None:
            raise
        return existing
    return owner


def alert_owner(db: Session, user: User, permit_id: int, now: datetime) -> PermitOut:
    """Alert the permit's owner that elevators are still missing registration (ELEV-66).

    The permit row is locked first, so two managers alerting at once create one notice. The
    manual alert is allowed when the permit was never alerted, or once the interval since the
    last alert has passed.
    """
    if repository.lock_permit(db, permit_id) is None:
        raise PermitNotFound
    row = repository.get_permit(db, permit_id)
    if row is None:  # unreachable: the lock above proved the permit exists
        raise PermitNotFound
    _, status = permit_counts(row.Permit.num_elevators, row.registered, row.pending)
    if status != "missing":
        raise NothingMissing
    allowed_from = alert_allowed_from(row.last_alert_at)
    if allowed_from is not None and now.date() < allowed_from:
        raise AlertTooSoon(row.last_alert_at.date(), allowed_from)
    _add_alert(db, row, user.id, now)
    db.commit()
    row = repository.get_permit(db, permit_id)
    if row is None:  # unreachable: we just created the alert for an existing permit
        raise PermitNotFound
    return _to_out(row.Permit, row.owner_name, row.registered, row.pending, row.last_alert_at)


def create_automatic_alerts(db: Session, today: date, now: datetime) -> list[Notice]:
    """The automatic first alerts due today, each with a pending email to the permit's owner.

    One automatic alert per permit, ever: the first one N days after the permit date, only if
    the permit has never been alerted. Re-alerts are manual only (ELEV-66).

    Flushed, not committed: the caller commits before the emails are sent.
    """
    cutoff = today - timedelta(days=settings.missing_registration_first_alert_days)
    created = []
    for permit_id in repository.never_alerted_before(db, cutoff):
        if repository.lock_permit(db, permit_id) is None:
            continue
        row = repository.get_permit(db, permit_id)
        if row is None:  # unreachable: the lock above proved the permit exists
            continue
        _, status = permit_counts(row.Permit.num_elevators, row.registered, row.pending)
        # Re-checked under the lock: a manual alert may have landed since the id list was read.
        if status != "missing" or row.last_alert_at is not None:
            continue
        created.append(_add_alert(db, row, None, now))
    db.flush()
    return created


def _add_alert(db: Session, row: Row, sent_by: int | None, now: datetime) -> Notice:
    permit = row.Permit
    missing, _ = permit_counts(permit.num_elevators, row.registered, row.pending)
    notice = Notice(
        type=NoticeType.MISSING_REGISTRATION,
        permit_id=permit.id,
        sent_by=sent_by,
        subject=alert_message.SUBJECT,
        body=alert_message.notice_body(permit, missing),
        recipients=f"{row.owner_name} <{row.owner_email}>",
        created_at=now,
    )
    db.add(notice)
    db.flush()
    db.add(NoticeEmail(notice_id=notice.id, to_address=row.owner_email))
    return notice


def _to_out(
    permit: Permit,
    owner_name: str,
    registered: int,
    pending: int,
    last_alert_at: datetime | None,
) -> PermitOut:
    missing, status = permit_counts(permit.num_elevators, registered, pending)
    return PermitOut(
        id=permit.id,
        permit_number=permit.permit_number,
        permit_date=permit.permit_date,
        address=permit.address,
        postal_code=permit.postal_code,
        parish=permit.parish,
        num_elevators=permit.num_elevators,
        owner_name=owner_name,
        registered=registered,
        pending=pending,
        missing=missing,
        status=status,
        last_alert_at=last_alert_at,
        alert_allowed_from=alert_allowed_from(last_alert_at),
    )
