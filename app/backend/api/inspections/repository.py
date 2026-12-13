from datetime import date, datetime

from sqlalchemy import ColumnElement, Select, and_, case, exists, func, or_, select, update
from sqlalchemy.orm import Session, aliased, contains_eager, joinedload, with_expression

from api.accounts.models import MaintenanceCompany
from api.elevators.models import Elevator
from api.inspections.models import (
    FailedInspectionStatus,
    FailedSubstatus,
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
)
from api.pagination import SortParams
from api.text import escape_like


def requests_query(
    *,
    inspection_company_id: int | None = None,
    maintenance_company_id: int | None = None,
    owner_id: int | None = None,
    statuses: list[RequestStatus] | None = None,
    only_open: bool = False,
    text: str | None = None,
    with_inspection_company: bool = False,
    hide_held: bool = False,
    sort: SortParams | None = None,
) -> Select[InspectionRequest]:
    """The query for requests, by status (awaiting scheduling first) and oldest first, or by
    the sort field, with the ones without a value last in both directions.

    inspection_company_id keeps the ones assigned to that company, maintenance_company_id the
    ones for the elevators it maintains, owner_id the ones for the owner's elevators; with
    none, all of them. statuses keeps the ones in any of them, only_open leaves out the
    completed ones. text matches part of the process number, the internal reference, the
    address or the maintenance company's name. with_inspection_company also loads the
    company that handles each request. hide_held leaves out the re-inspections whose failed
    inspection is still awaiting correction (see held).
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
        query = query.options(
            joinedload(InspectionRequest.inspection_company),
            # For the marks the owner and the manager see on a re-inspection (ELEV-76).
            joinedload(InspectionRequest.original_inspection),
        )
    if hide_held:
        query = query.where(~held())
    if only_open:
        query = query.where(InspectionRequest.status != RequestStatus.COMPLETED)
    if statuses:
        query = query.where(InspectionRequest.status.in_(statuses))
    if text:
        pattern = f"%{escape_like(text)}%"
        query = query.where(
            or_(
                InspectionRequest.process_number.ilike(pattern, escape="\\"),
                Elevator.internal_reference.ilike(pattern, escape="\\"),
                Elevator.address.ilike(pattern, escape="\\"),
                MaintenanceCompany.name.ilike(pattern, escape="\\"),
            )
        )
    return query


def failed_query(
    today: date,
    *,
    maintenance_company_id: int | None = None,
    statuses: list[FailedInspectionStatus] | None = None,
    substatuses: list[FailedSubstatus] | None = None,
    text: str | None = None,
) -> Select[Inspection]:
    """The query for failed inspections, the ones awaiting correction first, then by the
    correction deadline (the nearest first) and id.

    maintenance_company_id keeps the ones of the elevators that company maintains; with none,
    all of them. statuses keeps the ones in any of them, substatuses the ones where they stand
    (see substatus) in any of them. text matches part of the process number, the internal
    reference, the DGE number or the address. Each inspection comes with its request, elevator
    and maintenance company, the status and result of its newest re-inspection, and its
    substatus as of today (Aveiro's date).
    """
    reinspection_status = _newest_reinspection(lambda request, _: request.status)
    reinspection_result = _newest_reinspection(lambda _, inspection: inspection.result)
    stands = substatus(today, reinspection_status, reinspection_result)
    query = (
        select(Inspection)
        .join(Inspection.request)
        .join(InspectionRequest.elevator)
        .join(Elevator.maintenance_company)
        .options(
            contains_eager(Inspection.request)
            .contains_eager(InspectionRequest.elevator)
            .contains_eager(Elevator.maintenance_company),
            with_expression(Inspection.reinspection_status, reinspection_status),
            with_expression(Inspection.reinspection_result, reinspection_result),
            with_expression(Inspection.substatus, stands),
        )
        # The expressions are worked out again even for inspections already in the session.
        .execution_options(populate_existing=True)
        .where(Inspection.result == InspectionResult.FAILED)
        .order_by(
            Inspection.failed_status,
            Inspection.correction_deadline.asc().nulls_last(),
            Inspection.id,
        )
    )
    if substatuses:
        query = query.where(stands.in_(substatuses))
    if maintenance_company_id is not None:
        query = query.where(Elevator.maintenance_company_id == maintenance_company_id)
    if statuses:
        query = query.where(Inspection.failed_status.in_(statuses))
    if text:
        pattern = f"%{escape_like(text)}%"
        query = query.where(
            or_(
                InspectionRequest.process_number.ilike(pattern, escape="\\"),
                Elevator.internal_reference.ilike(pattern, escape="\\"),
                Elevator.dge_number.ilike(pattern, escape="\\"),
                Elevator.address.ilike(pattern, escape="\\"),
            )
        )
    return query


def count_by_status(db: Session, query: Select[InspectionRequest]) -> dict[RequestStatus, int]:
    """How many of the query's requests are in each status, with every status present."""
    requests = query.order_by(None).subquery()
    rows = db.execute(select(requests.c.status, func.count()).group_by(requests.c.status))
    return dict.fromkeys(RequestStatus, 0) | {row[0]: row[1] for row in rows}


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


def get_failed_for_update(db: Session, inspection_id: int) -> Inspection | None:
    """The failed inspection, locked until the transaction ends, so two people confirming the
    correction at the same time cannot both see it awaiting correction."""
    inspection = db.get(Inspection, inspection_id, with_for_update=True, populate_existing=True)
    if inspection is None or inspection.result != InspectionResult.FAILED:
        return None
    return inspection


def get_failed(db: Session, inspection_id: int, today: date) -> Inspection | None:
    """The failed inspection as the list shows it, with its re-inspection and substatus."""
    return db.scalars(failed_query(today).where(Inspection.id == inspection_id)).first()


def _newest_reinspection(column) -> ColumnElement:
    """A column of the newest re-inspection requested for the failed inspection of the outer
    query (and of its result, once there is one); None when none was requested. column picks
    it from the re-inspection request and its inspection."""
    request = aliased(InspectionRequest)
    inspection = aliased(Inspection)
    return (
        select(column(request, inspection))
        .select_from(request)
        .outerjoin(inspection, inspection.request_id == request.id)
        .where(request.original_inspection_id == Inspection.id)
        .order_by(request.submitted_at.desc(), request.id.desc())
        .limit(1)
        .correlate(Inspection)
        .scalar_subquery()
    )


def substatus(
    today: date, reinspection_status: ColumnElement, reinspection_result: ColumnElement
) -> ColumnElement[str]:
    """Where a failed inspection stands (ELEV-65), from its newest re-inspection and its
    correction. The re-inspection's result decides first. Without it, one not corrected yet is
    late after the correction deadline; one corrected is in progress once the re-inspection
    is requested, and the owner is late to request it after that same deadline."""
    corrected = Inspection.failed_status == FailedInspectionStatus.RESOLVED
    past_deadline = Inspection.correction_deadline < today
    return case(
        (
            reinspection_result == InspectionResult.APPROVED,
            FailedSubstatus.REINSPECTION_APPROVED.value,
        ),
        (
            reinspection_result == InspectionResult.FAILED,
            FailedSubstatus.REINSPECTION_FAILED.value,
        ),
        (
            and_(~func.coalesce(corrected, False), past_deadline),
            FailedSubstatus.CORRECTION_OVERDUE.value,
        ),
        (~func.coalesce(corrected, False), FailedSubstatus.AWAITING_CORRECTION.value),
        (reinspection_status.is_not(None), FailedSubstatus.REINSPECTION_IN_PROGRESS.value),
        (past_deadline, FailedSubstatus.REINSPECTION_REQUEST_OVERDUE.value),
        else_=FailedSubstatus.AWAITING_REINSPECTION_REQUEST.value,
    )


def has_reinspection(db: Session, inspection_id: int) -> bool:
    """Whether a re-inspection was already requested for the failed inspection."""
    query = select(InspectionRequest.id).where(
        InspectionRequest.original_inspection_id == inspection_id
    )
    return db.scalar(query.limit(1)) is not None


def touch_open_reinspections(db: Session, inspection_id: int, now: datetime) -> None:
    """Mark the open re-inspections of the failed inspection as changed now: the owner sees
    them move once the correction is confirmed (ELEV-87)."""
    db.execute(
        update(InspectionRequest)
        .where(
            InspectionRequest.original_inspection_id == inspection_id,
            InspectionRequest.status != RequestStatus.COMPLETED,
        )
        .values(updated_at=now)
    )


def held() -> ColumnElement[bool]:
    """Whether a request is a re-inspection held from the inspection company: the owner requested
    it before the maintenance company confirmed the correction of the failed inspection, so there
    is nothing to inspect yet (ELEV-76). It reaches the company once the correction is confirmed.
    """
    failed = aliased(Inspection)
    return exists().where(
        failed.id == InspectionRequest.original_inspection_id,
        failed.failed_status == FailedInspectionStatus.ACTION_REQUIRED,
    )


def is_held(db: Session, request_id: int) -> bool:
    """Whether the request is held from the inspection company (see held)."""
    query = select(held()).where(InspectionRequest.id == request_id)
    return bool(db.scalar(query))
