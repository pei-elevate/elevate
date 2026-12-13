"""What each profile sees of the registered elevators (ELEV-54).

Kept apart from service.py, which handles the review of registrations.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta

from sqlalchemy import (
    ColumnElement,
    Integer,
    Select,
    SQLColumnExpression,
    and_,
    case,
    func,
    literal,
    select,
)
from sqlalchemy.orm import Session, contains_eager, joinedload

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, User, UserRole
from api.elevators import repository
from api.elevators.certificate import URGENT_DAYS, certificate_status
from api.elevators.models import CertificateStatus, Elevator, RegistrationStatus
from api.inspections.models import Inspection, InspectionRequest, RequestStatus
from api.notices.models import Notice
from api.pagination import PageParams, SortParams
from api.text import escape_like


class ElevatorNotFound(Exception):
    """The elevator does not exist, is not approved, or the user may not see it."""


@dataclass(frozen=True)
class ElevatorView:
    elevator: Elevator
    last_inspection: Inspection | None
    latest_request: InspectionRequest | None
    inspection_company: InspectionCompany | None
    certificate_status: CertificateStatus


def list_elevators(db: Session, user: User, today: date) -> list[ElevatorView]:
    """The approved elevators the user may see: an owner's own, a maintenance company's
    contract, or all of them for the municipal manager."""
    scope = _scope(user)
    if scope is None:
        return []
    return _views(db, repository.list_elevators(db, **scope), today)


def _scope(user: User) -> dict[str, int] | None:
    """The repository filters for the elevators the user may see, or None for none."""
    if user.role == UserRole.OWNER:
        return None if user.owner_id is None else {"owner_id": user.owner_id}
    if user.role == UserRole.MAINTENANCE:
        if user.maintenance_company_id is None:
            return None
        return {"maintenance_company_id": user.maintenance_company_id}
    if user.role == UserRole.MUNICIPAL_MANAGER:
        return {}
    return None


def visible_listing(user: User, today: date) -> repository.ElevatorListing | None:
    """The SQL listing of the elevators the user may see, or None when there are none."""
    scope = _scope(user)
    return None if scope is None else repository.elevator_listing(today, **scope)


@dataclass(frozen=True)
class ElevatorFilters:
    q: str | None = None
    status: list[CertificateStatus] = field(default_factory=list)
    parish: str | None = None
    company: int | None = None  # Maintenance company id.
    year: int | None = None  # Year the latest request was submitted.


def filter_elevators(
    listing: repository.ElevatorListing, f: ElevatorFilters
) -> list[ColumnElement[bool]]:
    """The conditions for the elevators that match every filter given."""
    conditions: list[ColumnElement[bool]] = []
    if f.status:
        conditions.append(listing.status.in_([s.value for s in f.status]))
    if f.parish is not None:
        conditions.append(Elevator.parish == f.parish)
    if f.company is not None:
        conditions.append(Elevator.maintenance_company_id == f.company)
    if f.year is not None:
        conditions.append(func.extract("year", listing.submitted_at) == f.year)
    if f.q and f.q.strip():
        pattern = func.concat("%", _unaccent_lower(literal(escape_like(f.q.strip()))), "%")
        conditions.append(_searchable(listing).like(pattern, escape="\\"))
    return conditions


def _searchable(listing: repository.ElevatorListing) -> ColumnElement[str]:
    """The fields the search looks in, one per line, without accents and in lower case."""
    fields = [
        Elevator.internal_reference,
        Elevator.dge_number,
        Elevator.address,
        Elevator.postal_code,
        Elevator.parish,
        Elevator.building,
        Owner.name,
        MaintenanceCompany.name,
        listing.process_number,
    ]
    return _unaccent_lower(func.concat_ws("\n", *fields))


def _unaccent_lower(text: ColumnElement[str]) -> ColumnElement[str]:
    """Without accents first, so lower() only meets ASCII whatever the database's locale:
    "São" and "sao" match. The unaccent extension comes from a migration."""
    return func.lower(func.unaccent(text))


def _by_bytes(text: SQLColumnExpression[str]) -> ColumnElement[str]:
    """Ordered by code point, as Python sorts strings, whatever the database's collation."""
    return text.collate("C")


# What needs action first, for the dashboards of the owner and the maintenance company (ELEV-85).
URGENCY = (
    CertificateStatus.OVERDUE,
    CertificateStatus.FAILED,
    CertificateStatus.DUE_SOON,
    CertificateStatus.NOT_INSPECTED,
    CertificateStatus.VALID,
)


def sort_elevators(listing: repository.ElevatorListing, s: SortParams) -> list[ColumnElement]:
    """By internal reference unless sorted by validity, which keeps the elevators without
    a validity at the end in both directions and breaks ties by reference. By urgency, the
    statuses go in the order of URGENCY and, within each one, the earliest validity first."""
    reference = _by_bytes(func.coalesce(Elevator.internal_reference, ""))
    if s.field == "urgency":
        rank = case({status.value: i for i, status in enumerate(URGENCY)}, value=listing.status)
        return [
            rank.desc() if s.descending else rank.asc(),
            listing.valid_until.asc().nulls_last(),
            reference.asc(),
            Elevator.id.asc(),
        ]
    if s.field == "valid_until":
        valid_until = listing.valid_until.desc() if s.descending else listing.valid_until.asc()
        return [valid_until.nulls_last(), reference.asc(), Elevator.id.asc()]
    if s.descending:
        return [reference.desc(), Elevator.id.desc()]
    return [reference.asc(), Elevator.id.asc()]


def page_of_elevators(
    db: Session,
    user: User,
    filters: ElevatorFilters,
    sorting: SortParams,
    paging: PageParams,
    today: date,
) -> tuple[list[ElevatorView], int]:
    """One page of the elevators the user may see that match the filters, and how many
    match in all. Only the page is loaded."""
    listing = visible_listing(user, today)
    if listing is None:
        return [], 0
    conditions = filter_elevators(listing, filters)
    # Counted on its own: the sort may need the last inspection, the count does not.
    total = db.scalar(listing.select(func.count(), where=conditions)) or 0
    query = (
        listing.select(Elevator, where=conditions, order_by=sort_elevators(listing, sorting))
        .options(joinedload(Elevator.owner), joinedload(Elevator.maintenance_company))
        .limit(paging.size)
        .offset(paging.offset)
    )
    return _views(db, list(db.scalars(query).unique()), today), total


@dataclass(frozen=True)
class FilterOptions:
    parishes: list[str]
    maintenance_companies: list[MaintenanceCompany]
    years: list[int]


def filter_options(db: Session, user: User, today: date) -> FilterOptions:
    """The values the filters can take among the elevators the user may see: parishes and
    companies by name, and the years of the latest requests, most recent first."""
    listing = visible_listing(user, today)
    if listing is None:
        return FilterOptions([], [], [])
    parishes = listing.select(Elevator.parish).distinct().subquery()
    company_ids = listing.select(Elevator.maintenance_company_id).distinct()
    year = func.extract("year", listing.submitted_at).cast(Integer)
    years = listing.select(year, where=[listing.submitted_at.is_not(None)]).distinct().subquery()
    return FilterOptions(
        parishes=list(db.scalars(select(parishes.c.parish).order_by(_by_bytes(parishes.c.parish)))),
        maintenance_companies=list(
            db.scalars(
                select(MaintenanceCompany)
                .where(MaintenanceCompany.id.in_(company_ids))
                .order_by(_by_bytes(MaintenanceCompany.name), MaintenanceCompany.id)
            )
        ),
        years=list(db.scalars(select(years.c[0]).order_by(years.c[0].desc()))),
    )


def count_by_status(db: Session, user: User, today: date) -> dict[CertificateStatus, int]:
    """How many elevators the user may see have each certificate status, with every
    status present."""
    counts = dict.fromkeys(CertificateStatus, 0)
    listing = visible_listing(user, today)
    if listing is None:
        return counts
    rows = db.execute(listing.select(listing.status, func.count()).group_by(listing.status))
    return counts | {CertificateStatus(row[0]): row[1] for row in rows}


@dataclass(frozen=True)
class Indicators:
    """What is pending today for the municipal manager (ELEV-67)."""

    pending_validations: int  # Registrations waiting for review.
    urgent_notices: int  # Certificates ending within URGENT_DAYS.
    overdue_inspections: int  # Certificates already ended.


def indicators(db: Session, today: date) -> Indicators:
    listing = repository.elevator_listing(today)
    urgent = and_(
        listing.status == CertificateStatus.DUE_SOON.value,
        listing.valid_until <= today + timedelta(days=URGENT_DAYS),
    )
    overdue = listing.status == CertificateStatus.OVERDUE.value
    urgent_notices, overdue_inspections = db.execute(
        listing.select(func.count().filter(urgent), func.count().filter(overdue))
    ).one()
    return Indicators(
        pending_validations=repository.count_registrations(db, RegistrationStatus.PENDING_APPROVAL),
        urgent_notices=urgent_notices,
        overdue_inspections=overdue_inspections,
    )


@dataclass(frozen=True)
class CertificateEnd:
    elevator: Elevator
    valid_until: date
    certificate_status: CertificateStatus


@dataclass(frozen=True)
class CalendarMonth:
    """What the manager's calendar shows in a month, for the whole municipality (ELEV-85)."""

    inspections: list[InspectionRequest]  # Scheduled and not completed yet.
    certificates: list[CertificateEnd]  # Only the certificate in force: the last inspection's.


@dataclass(frozen=True)
class CalendarMonthCounts:
    month: int
    scheduled: int
    certificates: dict[CertificateStatus, int]  # Only the statuses with certificates.


def calendar_month(db: Session, month: date, today: date) -> CalendarMonth:
    """The events of the month that starts on the given day."""
    end = (month + timedelta(days=31)).replace(day=1)
    listing = repository.elevator_listing(today)
    certificates = listing.select(
        Elevator,
        listing.valid_until,
        listing.status,
        where=[listing.valid_until >= month, listing.valid_until < end],
        order_by=[
            listing.valid_until.asc(),
            _by_bytes(func.coalesce(Elevator.internal_reference, "")).asc(),
            Elevator.id.asc(),
        ],
    )
    return CalendarMonth(
        inspections=list(
            db.scalars(
                select(InspectionRequest)
                .join(InspectionRequest.elevator)
                .options(contains_eager(InspectionRequest.elevator))
                .where(*_scheduled_between(month, end))
                .order_by(InspectionRequest.scheduled_at, InspectionRequest.id)
            )
        ),
        certificates=[
            CertificateEnd(elevator, valid_until, CertificateStatus(status))
            for elevator, valid_until, status in db.execute(certificates)
        ],
    )


def calendar_year(db: Session, year: int, today: date) -> list[CalendarMonthCounts]:
    """How many events each month of the year has, January first."""
    start, end = date(year, 1, 1), date(year + 1, 1, 1)
    scheduled_month = func.extract("month", InspectionRequest.scheduled_at).cast(Integer)
    scheduled = dict.fromkeys(range(1, 13), 0)
    by_month: Select = (
        select(scheduled_month, func.count())
        .join(InspectionRequest.elevator)
        .where(*_scheduled_between(start, end))
        .group_by(scheduled_month)
    )
    for month, count in db.execute(by_month):
        scheduled[month] = count
    listing = repository.elevator_listing(today)
    end_month = func.extract("month", listing.valid_until).cast(Integer)
    certificates: dict[int, dict[CertificateStatus, int]] = {m: {} for m in range(1, 13)}
    for month, status, count in db.execute(
        listing.select(
            end_month,
            listing.status,
            func.count(),
            where=[listing.valid_until >= start, listing.valid_until < end],
        ).group_by(end_month, listing.status)
    ):
        certificates[month][CertificateStatus(status)] = count
    return [CalendarMonthCounts(m, scheduled[m], certificates[m]) for m in range(1, 13)]


def _scheduled_between(start: date, end: date) -> list[ColumnElement[bool]]:
    """The conditions for the inspections of approved elevators scheduled from start up to,
    and not including, end."""
    return [
        Elevator.registration_status == RegistrationStatus.APPROVED,
        InspectionRequest.status == RequestStatus.SCHEDULED,
        InspectionRequest.scheduled_at >= datetime.combine(start, time.min),
        InspectionRequest.scheduled_at < datetime.combine(end, time.min),
    ]


def _views(db: Session, elevators: list[Elevator], today: date) -> list[ElevatorView]:
    ids = [elevator.id for elevator in elevators]
    inspections = repository.last_inspections(db, ids) if ids else {}
    requests = repository.latest_requests(db, ids) if ids else {}
    company = repository.current_inspection_company(db, today)
    views = []
    for elevator in elevators:
        inspection = inspections.get(elevator.id)
        status = certificate_status(
            inspection.result if inspection else None,
            inspection.valid_until if inspection else None,
            today,
        )
        views.append(ElevatorView(elevator, inspection, requests.get(elevator.id), company, status))
    return views


def get_elevator(db: Session, user: User, elevator_id: int, today: date) -> ElevatorView:
    return _views(db, [_visible_elevator(db, user, elevator_id)], today)[0]


def list_inspections(db: Session, user: User, elevator_id: int) -> list[InspectionRequest]:
    """The elevator's completed inspections, with the request each one answered."""
    _visible_elevator(db, user, elevator_id)
    return repository.list_inspections(db, elevator_id)


def list_notices(db: Session, user: User, elevator_id: int) -> list[Notice]:
    _visible_elevator(db, user, elevator_id)
    return repository.list_notices(db, elevator_id)


def _visible_elevator(db: Session, user: User, elevator_id: int) -> Elevator:
    """The elevator, if it is approved and within the user's scope. Otherwise the same
    error as an unknown one, so its existence is not revealed."""
    elevator = repository.get_elevator(db, elevator_id)
    if elevator is None or not can_see(user, elevator):
        raise ElevatorNotFound
    return elevator


def can_see(user: User, elevator: Elevator) -> bool:
    """Whether the elevator is approved and within the user's scope: the owner's own, the
    maintenance company's, or any for the municipal manager."""
    return elevator.registration_status == RegistrationStatus.APPROVED and _in_scope(user, elevator)


def _in_scope(user: User, elevator: Elevator) -> bool:
    if user.role == UserRole.OWNER:
        return user.owner_id is not None and elevator.owner_id == user.owner_id
    if user.role == UserRole.MAINTENANCE:
        return (
            user.maintenance_company_id is not None
            and elevator.maintenance_company_id == user.maintenance_company_id
        )
    return user.role == UserRole.MUNICIPAL_MANAGER
