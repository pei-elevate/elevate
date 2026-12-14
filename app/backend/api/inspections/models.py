from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import ForeignKey, Index, String, Text, func
from sqlalchemy.engine.default import DefaultExecutionContext
from sqlalchemy.orm import Mapped, mapped_column, query_expression, relationship

from api.accounts.models import InspectionCompany
from api.database import Base, pg_enum
from api.elevators.models import Elevator, EquipmentType


class RequestType(StrEnum):
    PERIODIC = "periodic"  # Inspeção periódica
    EXTRAORDINARY = "extraordinary"  # Inspeção extraordinária
    REINSPECTION = "reinspection"  # Reinspeção


class RequestStatus(StrEnum):
    # The request arrives already validated and assigned through MyNet.
    AWAITING_SCHEDULING = "awaiting_scheduling"  # Por agendar
    SCHEDULED = "scheduled"  # Agendado
    COMPLETED = "completed"  # Concluído


class InspectionResult(StrEnum):
    APPROVED = "approved"  # Aprovada
    FAILED = "failed"  # Reprovada


class FailedInspectionStatus(StrEnum):
    ACTION_REQUIRED = "action_required"  # Não corrigida
    RESOLVED = "resolved"  # Corrigida


class FailedSubstatus(StrEnum):
    """Where a failed inspection stands, worked out from its correction and its newest
    re-inspection (Check Failed Inspections and Re-inspections, ELEV-65). Not stored."""

    AWAITING_CORRECTION = "awaiting_correction"  # Aguarda correção
    CORRECTION_OVERDUE = "correction_overdue"  # Correção em atraso
    AWAITING_REINSPECTION_REQUEST = "awaiting_reinspection_request"  # Reinspeção por pedir
    # Reinspeção por pedir, fora do prazo
    REINSPECTION_REQUEST_OVERDUE = "reinspection_request_overdue"
    REINSPECTION_IN_PROGRESS = "reinspection_in_progress"  # Reinspeção em curso
    REINSPECTION_APPROVED = "reinspection_approved"  # Reinspeção aprovada
    REINSPECTION_FAILED = "reinspection_failed"  # Reinspeção reprovada


def _submitted_at(context: DefaultExecutionContext) -> datetime:
    return context.get_current_parameters()["submitted_at"]


class InspectionRequest(Base):
    __tablename__ = "inspection_requests"
    # The latest request and the last inspection of each elevator, looked up once per elevator
    # by the elevator list (ELEV-94).
    __table_args__ = (
        Index("inspection_requests_elevator_latest", "elevator_id", "submitted_at", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # "Processo n.º" in MyDoc, e.g. 2026/0341.
    process_number: Mapped[str] = mapped_column(String, unique=True)

    # Found through the form's "Registo n.º", the elevator's 01.05.xxxx reference.
    elevator_id: Mapped[int] = mapped_column(ForeignKey("elevators.id"))
    # Company with a contract in force when the request arrived.
    inspection_company_id: Mapped[int] = mapped_column(ForeignKey("inspection_companies.id"))
    # Failed inspection that led to this re-inspection. inspections also points back
    # here, so this key is added after both tables exist (use_alter).
    original_inspection_id: Mapped[int | None] = mapped_column(
        ForeignKey(
            "inspections.id",
            use_alter=True,
            name="inspection_requests_original_inspection_id_fkey",
        )
    )

    type: Mapped[RequestType] = mapped_column(pg_enum(RequestType, "request_type"))
    # "Tipo de equipamento" on the form.
    equipment_type: Mapped[EquipmentType] = mapped_column(pg_enum(EquipmentType, "equipment_type"))
    status: Mapped[RequestStatus] = mapped_column(
        pg_enum(RequestStatus, "request_status"),
        server_default=RequestStatus.AWAITING_SCHEDULING.value,
    )

    submitted_at: Mapped[datetime]  # "Registado em" in MyDoc
    scheduled_at: Mapped[datetime | None]  # Date and time of the inspection
    # The last change the owner follows: arrival, scheduling or result (ELEV-87). Aveiro's
    # local time, like submitted_at, which it starts as.
    updated_at: Mapped[datetime] = mapped_column(default=_submitted_at)

    elevator: Mapped[Elevator] = relationship()
    inspection_company: Mapped[InspectionCompany] = relationship()
    # The result, once the company submits it. inspections has two keys to this table
    # (request_id and, through original_inspection_id, the other way), so the one to
    # follow is named.
    inspection: Mapped[Inspection | None] = relationship(
        foreign_keys="Inspection.request_id", viewonly=True
    )
    # The failed inspection this re-inspection is about, if any (ELEV-76).
    original_inspection: Mapped[Inspection | None] = relationship(
        foreign_keys=[original_inspection_id], viewonly=True
    )

    @property
    def correction_pending(self) -> bool:
        """A re-inspection requested before the maintenance company confirmed the correction:
        held from the inspection company until it does (ELEV-76)."""
        original = self.original_inspection
        return (
            original is not None
            and original.failed_status == FailedInspectionStatus.ACTION_REQUIRED
        )

    @property
    def past_deadline(self) -> bool:
        """A re-inspection the owner requested (in MyDoc) after the deadline to request it."""
        original = self.original_inspection
        return (
            original is not None
            and original.correction_deadline is not None
            and self.submitted_at.date() > original.correction_deadline
        )


class Inspection(Base):
    """Created when the inspection company submits the result."""

    __tablename__ = "inspections"

    id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("inspection_requests.id"), unique=True)

    performed_date: Mapped[date]
    result: Mapped[InspectionResult] = mapped_column(pg_enum(InspectionResult, "inspection_result"))
    valid_until: Mapped[date | None]  # Only when result = approved
    correction_deadline: Mapped[date | None]  # Only when result = failed
    nonconformities: Mapped[str | None] = mapped_column(Text)  # Required when result = failed
    # Only when result = failed.
    failed_status: Mapped[FailedInspectionStatus | None] = mapped_column(
        pg_enum(FailedInspectionStatus, "failed_inspection_status")
    )
    # Only when failed_status = resolved: what the maintenance company says it corrected, and
    # when it confirmed it (set by the server, not typed).
    correction_notes: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None]
    report_file: Mapped[str] = mapped_column(String)  # Report or certificate (PDF)

    created_at: Mapped[datetime | None] = mapped_column(server_default=func.now())

    # The request this inspection is the result of (its process number and elevator).
    request: Mapped[InspectionRequest] = relationship(foreign_keys=[request_id], viewonly=True)
    # Loaded only by the failed inspections list: the status of the newest re-inspection
    # requested for this failed inspection, None if none was.
    reinspection_status: Mapped[RequestStatus | None] = query_expression()
    # Also loaded only by that list: the result of the newest re-inspection, None until it is
    # done, and where the failed inspection stands (ELEV-65).
    reinspection_result: Mapped[InspectionResult | None] = query_expression()
    substatus: Mapped[FailedSubstatus | None] = query_expression()
