from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from api.accounts.models import User, UserRole
from api.auth import require_role
from api.config import settings
from api.database import get_db
from api.inspections import reports, service
from api.inspections.models import (
    FailedInspectionStatus,
    FailedSubstatus,
    InspectionRequest,
    RequestStatus,
)
from api.inspections.schemas import (
    LOCAL_TIME,
    AssignedRequestOut,
    FailedInspectionOut,
    InspectionSettingsOut,
    RequestCountsOut,
    RequestStatusOut,
    ResolveIn,
    ResultIn,
    ScheduleRequest,
)
from api.pagination import Page, PageParams, SortParams, page_params, sort_params

router = APIRouter(prefix="/inspections", tags=["inspections"])

Db = Annotated[Session, Depends(get_db)]
InspectionUser = Annotated[User, Depends(require_role(UserRole.INSPECTION))]
Follower = Annotated[
    User,
    Depends(require_role(UserRole.OWNER, UserRole.MAINTENANCE, UserRole.MUNICIPAL_MANAGER)),
]
# Whoever sees an inspection's report: its inspection company and whoever sees the elevator.
ReportReader = Annotated[
    User,
    Depends(
        require_role(
            UserRole.INSPECTION,
            UserRole.OWNER,
            UserRole.MAINTENANCE,
            UserRole.MUNICIPAL_MANAGER,
        )
    ),
]
# Who follows the failed inspections: the maintenance company (its elevators) and the manager.
FailedViewer = Annotated[
    User,
    Depends(require_role(UserRole.MAINTENANCE, UserRole.MUNICIPAL_MANAGER)),
]
MaintenanceUser = Annotated[User, Depends(require_role(UserRole.MAINTENANCE))]
FailedStatuses = Annotated[list[FailedInspectionStatus] | None, Query(alias="failed_status")]
Substatuses = Annotated[list[FailedSubstatus] | None, Query(alias="substatus")]
Statuses = Annotated[list[RequestStatus] | None, Query(alias="status")]
Paging = Annotated[PageParams, Depends(page_params)]
Sorting = Annotated[
    SortParams,
    Depends(
        sort_params(frozenset({"process_number", "submitted_at", "scheduled_at", "updated_at"}))
    ),
]
Text = Annotated[str | None, Query(max_length=100)]


@contextmanager
def http_errors() -> Generator[None]:
    """Turn the service's errors into HTTP responses."""
    try:
        yield
    except service.RequestNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Inspection request not found") from None
    except service.RequestNotSchedulable:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Only a request awaiting scheduling can be scheduled"
        ) from None
    except service.ScheduleInPast:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "The inspection cannot be scheduled in the past"
        ) from None
    except service.RequestNotCompletable:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Only a scheduled request can take a result"
        ) from None
    except service.PerformedInFuture:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The inspection cannot be performed in the future",
        ) from None
    except service.PerformedBeforeRequest:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The inspection cannot be performed before it was requested",
        ) from None
    except service.FailedNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Failed inspection not found") from None
    except service.FailedNotPending:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only a failed inspection awaiting correction can be resolved",
        ) from None
    except service.ReportMissing:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Inspection report not found") from None
    except reports.InvalidReport:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "The report must be a non-empty PDF up to 10 MB"
        ) from None


@router.get("/assigned", response_model=Page[AssignedRequestOut])
def list_assigned(
    db: Db,
    user: InspectionUser,
    paging: Paging,
    sorting: Sorting,
    request_status: Statuses = None,
    q: Text = None,
) -> Page[AssignedRequestOut]:
    """Requests assigned to the user's inspection company (View Assigned Inspections), one
    page at a time."""
    items, total = service.list_assigned_requests(db, user, request_status, q, sorting, paging)
    return _page(AssignedRequestOut, items, total, paging)


@router.get("/assigned/counts", response_model=RequestCountsOut)
def count_assigned(db: Db, user: InspectionUser) -> RequestCountsOut:
    """How many requests assigned to the user's company are in each status."""
    return RequestCountsOut.of(service.count_assigned_requests(db, user))


@router.get("/assigned/{request_id}", response_model=AssignedRequestOut)
def get_assigned(db: Db, user: InspectionUser, request_id: int) -> InspectionRequest:
    """One request assigned to the user's company; another company's is not found."""
    with http_errors():
        return service.get_assigned_request(db, user, request_id)


@router.get("/requests/counts", response_model=RequestCountsOut)
def count_requests(
    db: Db, user: Follower, only_open: Annotated[bool, Query(alias="open")] = False
) -> RequestCountsOut:
    """How many requests the user follows are in each status; open=true leaves out the
    completed ones."""
    return RequestCountsOut.of(service.count_requests(db, user, only_open))


@router.get("/requests", response_model=Page[RequestStatusOut])
def list_requests(
    db: Db,
    user: Follower,
    paging: Paging,
    sorting: Sorting,
    request_status: Statuses = None,
    q: Text = None,
    only_open: Annotated[bool, Query(alias="open")] = False,
) -> Page[RequestStatusOut]:
    """Requests and their status (Check Request / Inspection Status): an owner's elevators,
    a maintenance company's, or all of them for the municipal manager, one page at a time.
    open=true leaves out the completed ones."""
    items, total = service.list_requests(db, user, request_status, q, only_open, sorting, paging)
    return _page(RequestStatusOut, items, total, paging)


def _page[T: BaseModel](
    schema: type[T], items: list[InspectionRequest], total: int, paging: PageParams
) -> Page[T]:
    return Page[schema](
        items=[schema.model_validate(r) for r in items],
        total=total,
        page=paging.page,
        size=paging.size,
    )


@router.post("/requests/{request_id}/schedule", response_model=AssignedRequestOut)
def schedule_request(
    db: Db, user: InspectionUser, request_id: int, body: ScheduleRequest
) -> InspectionRequest:
    """Set the date and time of a request awaiting scheduling (Schedule Inspections)."""
    now = datetime.now(LOCAL_TIME).replace(tzinfo=None)
    with http_errors():
        return service.schedule_request(db, user, request_id, body.scheduled_at, now)


@router.get("/failed", response_model=Page[FailedInspectionOut])
def list_failed(
    db: Db,
    user: FailedViewer,
    paging: Paging,
    failed_status: FailedStatuses = None,
    substatus: Substatuses = None,
    q: Text = None,
) -> Page[FailedInspectionOut]:
    """Failed inspections, whether they were corrected and where their re-inspection stands
    (Manage Failed Inspection, Check Failed Inspections and Re-inspections): the maintenance
    company's elevators, or all of them for the municipal manager, one page at a time. The
    ones awaiting correction come first, by deadline."""
    today = datetime.now(LOCAL_TIME).date()
    items, total = service.list_failed(
        db, user, today, failed_status, q, paging, substatuses=substatus
    )
    return Page[FailedInspectionOut](
        items=[FailedInspectionOut.of(i) for i in items],
        total=total,
        page=paging.page,
        size=paging.size,
    )


@router.post("/failed/{inspection_id}/resolve", response_model=FailedInspectionOut)
def resolve_failed(
    db: Db, user: MaintenanceUser, inspection_id: int, body: ResolveIn
) -> FailedInspectionOut:
    """Confirm that the nonconformities of a failed inspection were corrected (Manage Failed
    Inspection). The maintenance company says what it corrected; the server records when."""
    now = datetime.now(LOCAL_TIME).replace(tzinfo=None)
    with http_errors():
        inspection = service.resolve_failed(db, user, inspection_id, body.correction_notes, now)
    return FailedInspectionOut.of(inspection)


@router.get("/settings", response_model=InspectionSettingsOut)
def inspection_settings(_: InspectionUser) -> InspectionSettingsOut:
    """The municipality's rules for the result form: the days the owner has, after a failed
    inspection, to request the re-inspection (and so the deadline to correct it)."""
    return InspectionSettingsOut(reinspection_request_days=settings.reinspection_request_days)


@router.post("/requests/{request_id}/result", response_model=AssignedRequestOut)
def submit_result(
    db: Db,
    user: InspectionUser,
    request_id: int,
    data: Annotated[ResultIn, Form()],
    report: Annotated[UploadFile, File()],
) -> InspectionRequest:
    """Record the verdict and the PDF report of a scheduled inspection (Submit Inspection
    Results). Sent as multipart/form-data: the fields of ResultIn and the file report."""
    # One byte over the limit is enough to know it is too large, without reading it all.
    content = report.file.read(reports.MAX_BYTES + 1)
    now = datetime.now(LOCAL_TIME).replace(tzinfo=None)
    with http_errors():
        return service.submit_result(db, user, request_id, data, content, report.filename, now)


@router.get(
    "/requests/{request_id}/report",
    response_class=FileResponse,
    responses={200: {"content": {"application/pdf": {}}}},
)
def download_report(db: Db, user: ReportReader, request_id: int) -> FileResponse:
    """The PDF report or certificate of a request's inspection (Submit Inspection Results)."""
    with http_errors():
        path, name = service.report_of(db, user, request_id)
    return FileResponse(path, media_type="application/pdf", filename=name)
