"""What each profile sees of the registered elevators (ELEV-54).

Kept apart from service.py, which handles the review of registrations.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, User, UserRole
from api.elevators import repository
from api.elevators.certificate import URGENT_DAYS, certificate_status
from api.elevators.models import CertificateStatus, Elevator, RegistrationStatus
from api.inspections.models import Inspection, InspectionRequest
from api.notices.models import Notice
from api.pagination import SortParams
from api.text import normalize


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
    if user.role == UserRole.OWNER:
        if user.owner_id is None:
            return []
        elevators = repository.list_elevators(db, owner_id=user.owner_id)
    elif user.role == UserRole.MAINTENANCE:
        if user.maintenance_company_id is None:
            return []
        elevators = repository.list_elevators(
            db, maintenance_company_id=user.maintenance_company_id
        )
    elif user.role == UserRole.MUNICIPAL_MANAGER:
        elevators = repository.list_elevators(db)
    else:
        return []
    return _views(db, elevators, today)


@dataclass(frozen=True)
class ElevatorFilters:
    q: str | None = None
    status: list[CertificateStatus] = field(default_factory=list)
    parish: str | None = None
    company: int | None = None  # Maintenance company id.
    year: int | None = None  # Year the latest request was submitted.


def filter_elevators(views_: list[ElevatorView], f: ElevatorFilters) -> list[ElevatorView]:
    """The elevators that match every filter given."""
    q = normalize(f.q.strip()) if f.q and f.q.strip() else None
    return [
        v
        for v in views_
        if (not f.status or v.certificate_status in f.status)
        and (f.parish is None or v.elevator.parish == f.parish)
        and (f.company is None or v.elevator.maintenance_company_id == f.company)
        and (
            f.year is None
            or (v.latest_request is not None and v.latest_request.submitted_at.year == f.year)
        )
        and (q is None or q in _searchable(v))
    ]


def _searchable(v: ElevatorView) -> str:
    e = v.elevator
    fields = [
        e.internal_reference,
        e.dge_number,
        e.address,
        e.postal_code,
        e.parish,
        e.building,
        e.owner.name,
        e.maintenance_company.name,
        v.latest_request.process_number if v.latest_request else None,
    ]
    return normalize("\n".join(f for f in fields if f))


def sort_elevators(views_: list[ElevatorView], s: SortParams) -> list[ElevatorView]:
    """By internal reference unless sorted by validity, which keeps the elevators without
    a validity at the end in both directions and breaks ties by reference."""
    by_reference = sorted(views_, key=lambda v: v.elevator.internal_reference or "")
    if s.field == "valid_until":
        dated = [(d, v) for v in by_reference if (d := _valid_until(v)) is not None]
        undated = [v for v in by_reference if _valid_until(v) is None]
        # A stable sort keeps the ties in reference order, also when reversed.
        dated.sort(key=lambda pair: pair[0], reverse=s.descending)
        return [v for _, v in dated] + undated
    return by_reference[::-1] if s.descending else by_reference


def _valid_until(v: ElevatorView) -> date | None:
    return v.last_inspection.valid_until if v.last_inspection else None


@dataclass(frozen=True)
class FilterOptions:
    parishes: list[str]
    maintenance_companies: list[MaintenanceCompany]
    years: list[int]


def filter_options(views_: list[ElevatorView]) -> FilterOptions:
    """The values the filters can take among the elevators the user may see: parishes and
    companies by name, and the years of the latest requests, most recent first."""
    companies = {v.elevator.maintenance_company_id: v.elevator.maintenance_company for v in views_}
    return FilterOptions(
        parishes=sorted({v.elevator.parish for v in views_}),
        maintenance_companies=sorted(companies.values(), key=lambda c: (c.name, c.id)),
        years=sorted(
            {v.latest_request.submitted_at.year for v in views_ if v.latest_request},
            reverse=True,
        ),
    )


def count_by_status(views_: list[ElevatorView]) -> dict[CertificateStatus, int]:
    """How many elevators have each certificate status, with every status present."""
    counts = dict.fromkeys(CertificateStatus, 0)
    for v in views_:
        counts[v.certificate_status] += 1
    return counts


@dataclass(frozen=True)
class Indicators:
    """What is pending today for the municipal manager (ELEV-67)."""

    pending_validations: int  # Registrations waiting for review.
    urgent_notices: int  # Certificates ending within URGENT_DAYS.
    overdue_inspections: int  # Certificates already ended.


def indicators(db: Session, today: date) -> Indicators:
    views_ = _views(db, repository.list_elevators(db), today)
    urgent_until = today + timedelta(days=URGENT_DAYS)
    return Indicators(
        pending_validations=repository.count_registrations(db, RegistrationStatus.PENDING_APPROVAL),
        urgent_notices=sum(1 for v in views_ if _is_urgent(v, urgent_until)),
        overdue_inspections=sum(
            1 for v in views_ if v.certificate_status == CertificateStatus.OVERDUE
        ),
    )


def _is_urgent(view: ElevatorView, until: date) -> bool:
    """Due soon, and the certificate ends by `until`."""
    valid_until = view.last_inspection.valid_until if view.last_inspection else None
    return (
        view.certificate_status == CertificateStatus.DUE_SOON
        and valid_until is not None
        and valid_until <= until
    )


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
