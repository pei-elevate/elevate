from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, joinedload

from api.accounts.models import MaintenanceCompany
from api.elevators.models import Elevator
from api.inspections.models import InspectionRequest, RequestStatus
from api.pagination import SortParams


def requests_query(
    *,
    inspection_company_id: int | None = None,
    maintenance_company_id: int | None = None,
    owner_id: int | None = None,
    statuses: list[RequestStatus] | None = None,
    only_open: bool = False,
    text: str | None = None,
    with_inspection_company: bool = False,
    sort: SortParams | None = None,
) -> Select[tuple[InspectionRequest]]:
    """The query for requests, by status (awaiting scheduling first) and oldest first, or by
    the sort field, with the ones without a value last in both directions.

    inspection_company_id keeps the ones assigned to that company, maintenance_company_id the
    ones for the elevators it maintains, owner_id the ones for the owner's elevators; with
    none, all of them. statuses keeps the ones in any of them, only_open leaves out the
    completed ones. text matches part of the process number, the internal reference, the
    address or the maintenance company's name. with_inspection_company also loads the
    company that handles each request.
    """
    query = (
        select(InspectionRequest)
        .join(InspectionRequest.elevator)
        .join(Elevator.maintenance_company)
        .options(
            joinedload(InspectionRequest.elevator).joinedload(Elevator.maintenance_company),
            joinedload(InspectionRequest.inspection),
        )
    )
    if sort is not None and sort.field is not None:
        column = getattr(InspectionRequest, sort.field)
        order = column.desc() if sort.descending else column.asc()
        query = query.order_by(order.nulls_last(), InspectionRequest.id)
    else:
        query = query.order_by(
            InspectionRequest.status, InspectionRequest.submitted_at, InspectionRequest.id
        )
    if inspection_company_id is not None:
        query = query.where(InspectionRequest.inspection_company_id == inspection_company_id)
    if maintenance_company_id is not None:
        query = query.where(Elevator.maintenance_company_id == maintenance_company_id)
    if owner_id is not None:
        query = query.where(Elevator.owner_id == owner_id)
    if with_inspection_company:
        query = query.options(joinedload(InspectionRequest.inspection_company))
    if only_open:
        query = query.where(InspectionRequest.status != RequestStatus.COMPLETED)
    if statuses:
        query = query.where(InspectionRequest.status.in_(statuses))
    if text:
        pattern = f"%{_escape_like(text)}%"
        query = query.where(
            or_(
                InspectionRequest.process_number.ilike(pattern, escape="\\"),
                Elevator.internal_reference.ilike(pattern, escape="\\"),
                Elevator.address.ilike(pattern, escape="\\"),
                MaintenanceCompany.name.ilike(pattern, escape="\\"),
            )
        )
    return query


def count_by_status(
    db: Session, query: Select[tuple[InspectionRequest]]
) -> dict[RequestStatus, int]:
    """How many of the query's requests are in each status, with every status present."""
    requests = query.order_by(None).subquery()
    rows = db.execute(select(requests.c.status, func.count()).group_by(requests.c.status))
    return dict.fromkeys(RequestStatus, 0) | {status: count for status, count in rows}


def _escape_like(text: str) -> str:
    """So that % and _ typed by the user are searched for, not used as wildcards."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def get_request_for_update(db: Session, request_id: int) -> InspectionRequest | None:
    """The request, locked until the transaction ends, so two people scheduling it at the same
    time cannot both see it awaiting scheduling."""
    return db.get(InspectionRequest, request_id, with_for_update=True, populate_existing=True)


def get_request(db: Session, request_id: int) -> InspectionRequest | None:
    """The request with its elevator and its inspection, if it has one."""
    return db.scalars(
        select(InspectionRequest)
        .options(joinedload(InspectionRequest.elevator), joinedload(InspectionRequest.inspection))
        .where(InspectionRequest.id == request_id)
    ).first()
