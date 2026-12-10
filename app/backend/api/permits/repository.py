from datetime import date

from sqlalchemy import Row, Select, distinct, func, select
from sqlalchemy.orm import Session

from api.accounts.models import Owner
from api.elevators.models import Elevator, RegistrationStatus
from api.notices.models import Notice, NoticeType
from api.permits.models import Permit


def _permits_query() -> Select:
    """The permits with their owner's name and email, how many linked elevators are approved or
    awaiting approval, and when the last missing-registration alert was sent."""
    elevators = func.count(distinct(Elevator.id))
    return (
        select(
            Permit,
            Owner.name.label("owner_name"),
            Owner.email.label("owner_email"),
            elevators.filter(Elevator.registration_status == RegistrationStatus.APPROVED).label(
                "registered"
            ),
            elevators.filter(
                Elevator.registration_status == RegistrationStatus.PENDING_APPROVAL
            ).label("pending"),
            func.max(Notice.created_at).label("last_alert_at"),
        )
        .join(Owner, Owner.id == Permit.owner_id)
        .outerjoin(Elevator, Elevator.permit_id == Permit.id)
        # Joining the notices repeats the elevator rows, hence the distinct counts.
        .outerjoin(
            Notice,
            (Notice.permit_id == Permit.id) & (Notice.type == NoticeType.MISSING_REGISTRATION),
        )
        .group_by(Permit.id, Owner.name, Owner.email)
    )


def list_permits(db: Session) -> list[Row]:
    """Every permit, newest first."""
    query = _permits_query().order_by(Permit.permit_date.desc(), Permit.id.desc())
    return list(db.execute(query))


def get_permit(db: Session, permit_id: int) -> Row | None:
    """One permit, or None."""
    return db.execute(_permits_query().where(Permit.id == permit_id)).first()


def lock_permit(db: Session, permit_id: int) -> Permit | None:
    """The permit row, locked until the transaction ends, or None. Locking first keeps two
    alerts at once from both passing the interval check."""
    return db.scalar(select(Permit).where(Permit.id == permit_id).with_for_update())


def never_alerted_before(db: Session, cutoff: date) -> list[int]:
    """The ids, oldest first, of the permits dated on or before `cutoff` that never had a
    missing-registration notice."""
    alerted = (
        select(Notice.id)
        .where(Notice.permit_id == Permit.id, Notice.type == NoticeType.MISSING_REGISTRATION)
        .exists()
    )
    query = (
        select(Permit.id).where(Permit.permit_date <= cutoff).where(~alerted).order_by(Permit.id)
    )
    return list(db.scalars(query))


def get_owner_by_nif(db: Session, nif: str) -> Owner | None:
    return db.scalar(select(Owner).where(Owner.nif == nif))


def permit_number_exists(db: Session, number: str) -> bool:
    return db.scalar(select(Permit.id).where(Permit.permit_number == number)) is not None
