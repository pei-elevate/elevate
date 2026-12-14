from collections.abc import Generator
from contextlib import contextmanager
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from api.accounts.models import User, UserRole
from api.auth import require_role
from api.database import get_db
from api.elevators import views
from api.elevators.models import CertificateStatus
from api.elevators.schemas import (
    CalendarMonthCountsOut,
    CalendarMonthOut,
    ElevatorCountsOut,
    ElevatorFilterOptionsOut,
    ElevatorInspectionOut,
    ElevatorNoticeOut,
    ElevatorOut,
    ElevatorSummaryOut,
    IndicatorsOut,
)
from api.notices.models import Notice
from api.pagination import Page, PageParams, SortParams, page_params, sort_params

router = APIRouter(prefix="/elevators", tags=["elevators"])

Db = Annotated[Session, Depends(get_db)]
Viewer = Annotated[
    User,
    Depends(require_role(UserRole.OWNER, UserRole.MAINTENANCE, UserRole.MUNICIPAL_MANAGER)),
]
Manager = Annotated[User, Depends(require_role(UserRole.MUNICIPAL_MANAGER))]
CalendarViewer = Annotated[User, Depends(require_role(UserRole.OWNER, UserRole.MUNICIPAL_MANAGER))]
Year = Annotated[int, Query(ge=1900, le=2999)]


@contextmanager
def not_found() -> Generator[None]:
    """An elevator the user may not see gets the same answer as one that does not exist."""
    try:
        yield
    except views.ElevatorNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Elevator not found") from None


@router.get("", response_model=Page[ElevatorSummaryOut])
def list_elevators(
    db: Db,
    user: Viewer,
    paging: Annotated[PageParams, Depends(page_params)],
    sorting: Annotated[
        SortParams,
        Depends(sort_params(frozenset({"reference", "valid_until", "urgency"}))),
    ],
    q: Annotated[str | None, Query(max_length=100)] = None,
    status: Annotated[list[CertificateStatus] | None, Query()] = None,
    parish: str | None = None,
    company: int | None = None,
) -> Page[ElevatorSummaryOut]:
    """The elevators the user may see that match the search and filters, one page at a time."""
    filters = views.ElevatorFilters(q, status or [], parish, company)
    items, total = views.page_of_elevators(db, user, filters, sorting, paging, date.today())
    return Page(
        items=[ElevatorSummaryOut.from_view(v) for v in items],
        total=total,
        page=paging.page,
        size=paging.size,
    )


@router.get("/filters", response_model=ElevatorFilterOptionsOut)
def filter_options(db: Db, user: Viewer) -> ElevatorFilterOptionsOut:
    options = views.filter_options(db, user, date.today())
    return ElevatorFilterOptionsOut.model_validate(options, from_attributes=True)


@router.get("/counts", response_model=ElevatorCountsOut)
def counts(db: Db, user: Viewer) -> ElevatorCountsOut:
    by_status = views.count_by_status(db, user, date.today())
    return ElevatorCountsOut(total=sum(by_status.values()), by_status=by_status)


@router.get("/indicators", response_model=IndicatorsOut)
def indicators(db: Db, _: Manager) -> IndicatorsOut:
    """What is pending today, for the count cards on the manager's dashboard (ELEV-67)."""
    return IndicatorsOut.model_validate(views.indicators(db, date.today()), from_attributes=True)


@router.get("/calendar", response_model=CalendarMonthOut)
def calendar_month(
    db: Db, user: CalendarViewer, year: Year, month: Annotated[int, Query(ge=1, le=12)]
) -> CalendarMonthOut:
    """The scheduled inspections and the certificates that end in a month, for the calendar on
    the dashboard: the owner's own elevators, or all of them for the manager (ELEV-85)."""
    calendar = views.calendar_month(db, user, date(year, month, 1), date.today())
    return CalendarMonthOut.model_validate(calendar)


@router.get("/calendar/months", response_model=list[CalendarMonthCountsOut])
def calendar_year(db: Db, user: CalendarViewer, year: Year) -> list[views.CalendarMonthCounts]:
    """How many events each month of the year has, for the calendar's view of the year."""
    return views.calendar_year(db, user, year, date.today())


@router.get("/{elevator_id}", response_model=ElevatorOut)
def get_elevator(db: Db, user: Viewer, elevator_id: int) -> ElevatorOut:
    with not_found():
        view = views.get_elevator(db, user, elevator_id, date.today())
    return ElevatorOut.from_view(view, include_permit=user.role == UserRole.MUNICIPAL_MANAGER)


@router.get("/{elevator_id}/inspections", response_model=list[ElevatorInspectionOut])
def list_inspections(db: Db, user: Viewer, elevator_id: int) -> list[ElevatorInspectionOut]:
    with not_found():
        requests = views.list_inspections(db, user, elevator_id)
    return [ElevatorInspectionOut.from_request(r) for r in requests]


@router.get("/{elevator_id}/notices", response_model=list[ElevatorNoticeOut])
def list_notices(db: Db, user: Viewer, elevator_id: int) -> list[Notice]:
    with not_found():
        return views.list_notices(db, user, elevator_id)
