from datetime import date, datetime
from typing import Annotated, Self
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator, model_validator

from api.elevators.models import EquipmentType
from api.inspections.models import (
    FailedInspectionStatus,
    FailedSubstatus,
    Inspection,
    InspectionResult,
    RequestStatus,
    RequestType,
)

LOCAL_TIME = ZoneInfo("Europe/Lisbon")


class OrmSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class CompanyContact(OrmSchema):
    """A company and how to reach it: the maintenance company, to schedule the visit, or the
    inspection company, to follow up on the request."""

    name: str
    phone: str | None
    email: str | None


class AssignedElevator(OrmSchema):
    """Only what the inspection company needs to find the elevator: no owner data."""

    internal_reference: str | None
    dge_number: str | None
    address: str
    postal_code: str
    parish: str
    building: str | None
    maintenance_company: CompanyContact


class InspectionOutcome(OrmSchema):
    performed_date: date
    result: InspectionResult
    valid_until: date | None
    correction_deadline: date | None


class RequestOut(OrmSchema):
    id: int
    process_number: str
    type: RequestType
    equipment_type: EquipmentType
    status: RequestStatus
    submitted_at: datetime
    scheduled_at: datetime | None
    updated_at: datetime

    inspection: InspectionOutcome | None


class AssignedRequestOut(RequestOut):
    """An inspection request assigned to the company, with its result once submitted."""

    elevator: AssignedElevator


class TrackedElevator(AssignedElevator):
    # To open the elevator's page.
    id: int


class RequestStatusOut(RequestOut):
    """A request as the maintenance company or the municipal manager follow it: where it
    stands, which inspection company handles it, and the result once submitted."""

    elevator: TrackedElevator
    inspection_company: CompanyContact
    # A re-inspection requested before the correction was confirmed, and one requested after
    # the owner's deadline (ELEV-76). Not shown to the inspection company.
    correction_pending: bool
    past_deadline: bool


class RequestCountsOut(BaseModel):
    """How many requests there are, in all and by status."""

    total: int
    by_status: dict[RequestStatus, int]

    @classmethod
    def of(cls, by_status: dict[RequestStatus, int]) -> Self:
        return cls(total=sum(by_status.values()), by_status=by_status)


class ScheduleRequest(BaseModel):
    """The date and time the inspection company sets for a request (Schedule Inspections)."""

    scheduled_at: datetime

    @field_validator("scheduled_at")
    @classmethod
    def local_time(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value
        return value.astimezone(LOCAL_TIME).replace(tzinfo=None)


class ResultIn(BaseModel):
    """The verdict the inspection company submits after the visit (Submit Inspection Results).

    Approved needs the certificate's validity; failed needs the nonconformities. The deadline
    to correct them is not sent: the service sets it from the municipality's setting. Whether
    performed_date is in the future is checked by the service, which knows today's date.
    """

    result: InspectionResult
    performed_date: date
    valid_until: date | None = None
    nonconformities: str | None = None

    @field_validator("valid_until", "nonconformities", mode="before")
    @classmethod
    def blank_is_none(cls, value: object) -> object:
        """A form sends the fields it does not use as empty text."""
        if isinstance(value, str) and not value.strip():
            return None
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def fields_of_the_result(self) -> Self:
        if self.result == InspectionResult.APPROVED:
            if self.valid_until is None or self.valid_until <= self.performed_date:
                raise ValueError("An approved inspection needs a validity after its date")
            self.nonconformities = None
        else:
            if not self.nonconformities:
                raise ValueError("A failed inspection needs its nonconformities")
            self.valid_until = None
        return self


class InspectionSettingsOut(BaseModel):
    """The municipality's rules the inspection forms need to show."""

    reinspection_request_days: int


class CompanyName(OrmSchema):
    name: str


class FailedElevator(OrmSchema):
    """Enough to find the elevator and open its page."""

    id: int
    internal_reference: str | None
    address: str
    maintenance_company: CompanyName


class FailedInspectionOut(BaseModel):
    """A failed inspection as the maintenance company and the municipal manager follow it
    (Manage Failed Inspection): what failed, until when to correct it, whether it was
    corrected, and where its re-inspection stands."""

    id: int
    request_id: int
    process_number: str
    elevator: FailedElevator
    performed_date: date
    correction_deadline: date | None
    nonconformities: str | None
    failed_status: FailedInspectionStatus | None
    correction_notes: str | None
    resolved_at: datetime | None
    reinspection_status: RequestStatus | None
    reinspection_result: InspectionResult | None
    substatus: FailedSubstatus

    @classmethod
    def of(cls, inspection: Inspection) -> Self:
        return cls(
            id=inspection.id,
            request_id=inspection.request_id,
            process_number=inspection.request.process_number,
            elevator=FailedElevator.model_validate(inspection.request.elevator),
            performed_date=inspection.performed_date,
            correction_deadline=inspection.correction_deadline,
            nonconformities=inspection.nonconformities,
            failed_status=inspection.failed_status,
            correction_notes=inspection.correction_notes,
            resolved_at=inspection.resolved_at,
            reinspection_status=inspection.reinspection_status,
            reinspection_result=inspection.reinspection_result,
            substatus=inspection.substatus,
        )


class ResolveIn(BaseModel):
    """What the maintenance company corrected (Manage Failed Inspection). When it confirmed it
    is set by the server, not sent."""

    correction_notes: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]
