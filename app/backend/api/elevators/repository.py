from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    ARRAY,
    ColumnClause,
    ColumnElement,
    FromClause,
    Integer,
    Select,
    any_,
    func,
    literal,
    or_,
    select,
    true,
)
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.sql.visitors import iterate

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner
from api.elevators.certificate import certificate_status_sql
from api.elevators.models import Elevator, ReferenceCounter, RegistrationStatus
from api.inspections.models import Inspection, InspectionRequest
from api.notices.models import Notice
from api.permits.models import Permit


def list_registrations(
    db: Session,
    statuses: list[RegistrationStatus],
    maintenance_company_id: int | None = None,
) -> list[Elevator]:
    """The registrations in any of the statuses, optionally of one maintenance company."""
    query = (
        select(Elevator)
        .options(
            joinedload(Elevator.owner),
            joinedload(Elevator.maintenance_company),
            joinedload(Elevator.permit),
        )
        .where(Elevator.registration_status.in_(statuses))
        .order_by(Elevator.created_at, Elevator.id)
    )
    if maintenance_company_id is not None:
        query = query.where(Elevator.maintenance_company_id == maintenance_company_id)
    return list(db.scalars(query))


def count_registrations(db: Session, status: RegistrationStatus) -> int:
    query = select(func.count()).select_from(Elevator).where(Elevator.registration_status == status)
    return db.scalar(query) or 0


def get_registration(db: Session, elevator_id: int) -> Elevator | None:
    return db.get(Elevator, elevator_id)


def lock_registration(db: Session, elevator_id: int) -> Elevator | None:
    """The elevator, locked until the end of the transaction, so two decisions on the same
    registration cannot both go through."""
    return db.get(Elevator, elevator_id, with_for_update=True, populate_existing=True)


def get_permit(db: Session, permit_id: int) -> Permit | None:
    return db.get(Permit, permit_id)


def find_permit(db: Session, address: str, postal_code: str) -> Permit | None:
    """The most recent permit for the same address (ignoring case and spaces at the ends)
    and postal code."""
    query = (
        select(Permit)
        .where(
            func.lower(func.trim(Permit.address)) == address.strip().lower(),
            Permit.postal_code == postal_code,
        )
        .order_by(Permit.permit_date.desc(), Permit.id.desc())
        .limit(1)
    )
    return db.scalar(query)


def get_owner_by_nif(db: Session, nif: str) -> Owner | None:
    return db.scalar(select(Owner).where(Owner.nif == nif))


def dge_number_in_use(db: Session, dge_number: str, except_id: int | None = None) -> bool:
    """Whether another elevator, not rejected, already has the DGE number."""
    query = select(Elevator.id).where(
        Elevator.dge_number == dge_number,
        Elevator.registration_status != RegistrationStatus.REJECTED,
    )
    if except_id is not None:
        query = query.where(Elevator.id != except_id)
    return db.scalar(query.limit(1)) is not None


def take_next_number(db: Session, prefix: str) -> int | None:
    """The next number of the prefix, or None if it has no counter.

    The row stays locked until the end of the transaction, so the numbers have no gaps
    and are never repeated.
    """
    counter = db.get(ReferenceCounter, prefix, with_for_update=True, populate_existing=True)
    if counter is None:
        return None
    counter.last_number += 1
    return counter.last_number


def list_elevators(
    db: Session, *, owner_id: int | None = None, maintenance_company_id: int | None = None
) -> list[Elevator]:
    """The approved elevators, by internal reference, optionally of one owner or company."""
    query = (
        select(Elevator)
        .options(joinedload(Elevator.owner), joinedload(Elevator.maintenance_company))
        .where(Elevator.registration_status == RegistrationStatus.APPROVED)
        .order_by(Elevator.internal_reference)
    )
    if owner_id is not None:
        query = query.where(Elevator.owner_id == owner_id)
    if maintenance_company_id is not None:
        query = query.where(Elevator.maintenance_company_id == maintenance_company_id)
    return list(db.scalars(query))


@dataclass(frozen=True)
class ElevatorListing:
    """The approved elevators of a scope, with what the elevator list searches, filters,
    sorts and counts by: the last completed inspection and the latest request of each one,
    and the certificate status they give today (ELEV-94)."""

    scope: list[ColumnElement[bool]]
    last_inspection: FromClause
    latest_request: FromClause
    status: ColumnElement[str]

    @property
    def valid_until(self) -> ColumnElement[date | None]:
        return self.last_inspection.c.valid_until

    @property
    def submitted_at(self) -> ColumnElement[datetime | None]:
        return self.latest_request.c.submitted_at

    @property
    def process_number(self) -> ColumnElement[str | None]:
        return self.latest_request.c.process_number

    def select(
        self,
        *columns: Any,
        where: Sequence[ColumnElement[bool]] = (),
        order_by: Sequence[ColumnElement] = (),
    ) -> Select:
        """The statement, joining an owner, company, inspection or request only when one of
        its clauses uses it: a LATERAL runs once per elevator even when nothing reads it."""
        stmt = select(*columns).where(*where).order_by(*order_by)
        used = {
            element.table
            for element in iterate(stmt)
            if isinstance(element, ColumnClause) and element.table is not None
        }
        from_: FromClause = Elevator.__table__
        if Owner.__table__ in used:
            from_ = from_.join(Owner, Owner.id == Elevator.owner_id)
        if MaintenanceCompany.__table__ in used:
            from_ = from_.join(
                MaintenanceCompany, MaintenanceCompany.id == Elevator.maintenance_company_id
            )
        for lateral in (self.last_inspection, self.latest_request):
            if lateral in used:
                from_ = from_.outerjoin(lateral, true())
        return stmt.select_from(from_).where(*self.scope)


def elevator_listing(
    today: date, *, owner_id: int | None = None, maintenance_company_id: int | None = None
) -> ElevatorListing:
    """The approved elevators, optionally of one owner or company, as in list_elevators.

    The last inspection and the latest request are chosen as in last_inspections and
    latest_requests, one LATERAL subquery per elevator."""
    last_inspection = (
        select(Inspection.result, Inspection.valid_until)
        .join(InspectionRequest, Inspection.request_id == InspectionRequest.id)
        .where(InspectionRequest.elevator_id == Elevator.id)
        .order_by(Inspection.performed_date.desc(), Inspection.id.desc())
        .limit(1)
        .lateral("last_inspection")
    )
    latest_request = (
        select(InspectionRequest.submitted_at, InspectionRequest.process_number)
        .where(InspectionRequest.elevator_id == Elevator.id)
        .order_by(InspectionRequest.submitted_at.desc(), InspectionRequest.id.desc())
        .limit(1)
        .lateral("latest_request")
    )
    scope = [Elevator.registration_status == RegistrationStatus.APPROVED]
    if owner_id is not None:
        scope.append(Elevator.owner_id == owner_id)
    if maintenance_company_id is not None:
        scope.append(Elevator.maintenance_company_id == maintenance_company_id)
    return ElevatorListing(
        scope=scope,
        last_inspection=last_inspection,
        latest_request=latest_request,
        status=certificate_status_sql(
            last_inspection.c.result, last_inspection.c.valid_until, today
        ),
    )


def _id_array(ids: list[int]):
    """The ids as a single array parameter, to compare with = ANY."""
    return literal(ids, ARRAY(Integer))


def last_inspections(db: Session, elevator_ids: list[int]) -> dict[int, Inspection]:
    """The last completed inspection of each elevator: the most recent performed_date and,
    on the same day, the highest id.

    The ids go as one array parameter (= ANY), not one parameter each (IN): Postgres takes
    at most 65,535 parameters per statement."""
    query = (
        select(InspectionRequest.elevator_id, Inspection)
        .join(Inspection, Inspection.request_id == InspectionRequest.id)
        .where(InspectionRequest.elevator_id == any_(_id_array(elevator_ids)))
        .ext(distinct_on(InspectionRequest.elevator_id))
        .order_by(
            InspectionRequest.elevator_id, Inspection.performed_date.desc(), Inspection.id.desc()
        )
    )
    return dict(db.execute(query).all())


def latest_requests(db: Session, elevator_ids: list[int]) -> dict[int, InspectionRequest]:
    """The most recent inspection request of each elevator, in any status. The ids go as
    one array parameter, as in last_inspections."""
    query = (
        select(InspectionRequest)
        .where(InspectionRequest.elevator_id == any_(_id_array(elevator_ids)))
        .ext(distinct_on(InspectionRequest.elevator_id))
        .order_by(
            InspectionRequest.elevator_id,
            InspectionRequest.submitted_at.desc(),
            InspectionRequest.id.desc(),
        )
    )
    return {request.elevator_id: request for request in db.scalars(query)}


def current_inspection_company(db: Session, today: date) -> InspectionCompany | None:
    """The company with a contract in force; the most recent one if there are several."""
    query = (
        select(InspectionCompany)
        .where(
            InspectionCompany.contract_start <= today,
            or_(InspectionCompany.contract_end.is_(None), InspectionCompany.contract_end >= today),
        )
        .order_by(InspectionCompany.contract_start.desc(), InspectionCompany.id.desc())
        .limit(1)
    )
    return db.scalar(query)


def get_elevator(db: Session, elevator_id: int) -> Elevator | None:
    query = (
        select(Elevator)
        .options(
            joinedload(Elevator.owner),
            joinedload(Elevator.maintenance_company),
            joinedload(Elevator.permit),
        )
        .where(Elevator.id == elevator_id)
    )
    return db.scalar(query)


def list_inspections(db: Session, elevator_id: int) -> list[InspectionRequest]:
    """The elevator's requests that already have an inspection, most recent first."""
    query = (
        select(InspectionRequest)
        .join(Inspection, Inspection.request_id == InspectionRequest.id)
        .options(
            joinedload(InspectionRequest.inspection),
            joinedload(InspectionRequest.inspection_company),
        )
        .where(InspectionRequest.elevator_id == elevator_id)
        .order_by(Inspection.performed_date.desc(), Inspection.id.desc())
    )
    return list(db.scalars(query))


def list_notices(db: Session, elevator_id: int) -> list[Notice]:
    query = (
        select(Notice)
        .where(Notice.elevator_id == elevator_id)
        .order_by(Notice.created_at.desc(), Notice.id.desc())
    )
    return list(db.scalars(query))
