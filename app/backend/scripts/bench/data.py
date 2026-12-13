"""The bench volume and the accounts that see it, to measure the endpoints (ELEV-92, ELEV-94).

Run it by hand, with the stack up and after the normal seed:

    docker compose exec backend python -m api.seed
    docker compose exec backend python -m scripts.bench.data --count 2000

It starts from scripts.seed_volume, which removes the volume of a previous run, and adds the
inspection history, the open requests, the pending registrations and four bench accounts on
top. ELEV-92 measured the app-wide lists with it; ELEV-94 reruns it after moving the elevator
list to SQL. Never run it against real data: it is meant for development only.
"""

import argparse
from datetime import date, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from api.accounts.models import (
    InspectionCompany,
    MaintenanceCompany,
    Owner,
    OwnerType,
    User,
    UserRole,
)
from api.database import SessionLocal
from api.elevators.models import Complaint, Elevator, EquipmentType, RegistrationStatus
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)
from api.notices.models import Notice, NoticeEmail
from scripts.seed_volume import PREFIX, seed_volume

# Profile -> external_id of the account that measures it. The manager is the seed account.
BENCH_USERS = {
    "manager": "seed-municipal-manager",
    "owner": "bench-owner",
    "owner_small": "bench-owner-small",
    "maintenance": "bench-maintenance",
    "inspection": "bench-inspection",
}
INSPECTION_COMPANY = "Inspeção Volume, S.A."
MAINTENANCE_COMPANY = "Elevar Volume, Lda."
# The first owner seed_volume creates (i = 0) and the one elevator i = 0 belongs to.
FIRST_OWNER_NIF = "990000000"
SMALL_OWNER_NIF = "980000001"


def _get_or_add(db: Session, model, where, **fields):
    found = db.scalar(select(model).where(where))
    if found is None:
        found = model(**fields)
        db.add(found)
    return found


def _reference(i: int) -> str:
    """The internal reference seed_volume gives elevator i."""
    return f"{PREFIX}{i // 10000:02}.{i % 10000:04}"


def _count(db: Session, statement) -> int:
    return db.scalar(statement) or 0


def _bench_user(db: Session, profile: str, name: str, role: UserRole, **links) -> User:
    """Get or create the bench account of the profile, with its bench email."""
    external_id = BENCH_USERS[profile]
    return _get_or_add(
        db,
        User,
        User.external_id == external_id,
        external_id=external_id,
        name=name,
        email=f"{external_id}@bench.exemplo.pt",
        role=role,
        **links,
    )


def load(db: Session, count: int, today: date) -> dict[str, int]:
    """count volume elevators with the history, the open requests and the pending
    registrations a real register has, and the four accounts that measure them.

    Returns the row counts of the volume, so two runs with the same count can be compared.
    """
    # The running app may have attached rows to the previous volume since the last run, and
    # nothing cascades: remove them first, or seed_volume fails deleting the elevators under
    # them.
    in_volume = Elevator.internal_reference.like(f"{PREFIX}%")
    volume_ids = select(Elevator.id).where(in_volume)
    # Daily reminders and failed-inspection follow-ups, with the emails already queued for them.
    volume_notices = select(Notice.id).where(Notice.elevator_id.in_(volume_ids))
    db.execute(delete(NoticeEmail).where(NoticeEmail.notice_id.in_(volume_notices)))
    db.execute(delete(Notice).where(Notice.id.in_(volume_notices)))
    # Complaints are not used yet, but the table has a key to the elevator.
    db.execute(delete(Complaint).where(Complaint.elevator_id.in_(volume_ids)))
    # Re-inspections of failed volume inspections. inspections and inspection_requests point at
    # each other, so the chain goes deepest level first: every level's requests are deleted
    # before the inspections they refer to.
    volume_requests = select(InspectionRequest.id).where(
        InspectionRequest.elevator_id.in_(volume_ids)
    )
    volume_inspections = select(Inspection.id).where(Inspection.request_id.in_(volume_requests))
    # The volume itself stays in the database: only the few re-inspections the app requested are
    # read as ids, so the volume size never becomes a parameter list.
    reinspections = select(InspectionRequest.id).where(
        InspectionRequest.original_inspection_id.in_(volume_inspections)
    )
    levels: list[tuple[list[int], list[int]]] = []
    while True:
        request_ids = list(db.scalars(reinspections))
        if not request_ids:
            break
        inspection_ids = list(
            db.scalars(select(Inspection.id).where(Inspection.request_id.in_(request_ids)))
        )
        levels.append((request_ids, inspection_ids))
        if not inspection_ids:
            break
        reinspections = select(InspectionRequest.id).where(
            InspectionRequest.original_inspection_id.in_(inspection_ids)
        )
    for request_ids, inspection_ids in reversed(levels):
        db.execute(delete(Inspection).where(Inspection.id.in_(inspection_ids)))
        db.execute(delete(InspectionRequest).where(InspectionRequest.id.in_(request_ids)))
    seed_volume(db, count, today)
    inspector = db.scalar(
        select(InspectionCompany).where(InspectionCompany.name == INSPECTION_COMPANY)
    )
    elevators = {
        elevator.internal_reference: elevator
        for elevator in db.scalars(
            select(Elevator).where(Elevator.internal_reference.like(f"{PREFIX}%"))
        )
    }
    # Read before the small owner takes its two elevators, so the pending registrations are
    # spread over the volume owners and companies.
    owner_ids = sorted({elevator.owner_id for elevator in elevators.values()})
    company_ids = sorted({elevator.maintenance_company_id for elevator in elevators.values()})

    # Two older inspections for every elevator seed_volume inspected, so that last_inspections
    # and latest_requests have real work: about three inspections per elevator.
    existing = {
        request.elevator_id: request
        for request in db.scalars(
            select(InspectionRequest)
            .join(Elevator, Elevator.id == InspectionRequest.elevator_id)
            .where(
                Elevator.internal_reference.like(f"{PREFIX}%"),
                InspectionRequest.process_number.like("V%"),
            )
        )
    }
    history: list[tuple[InspectionRequest, date]] = []
    for i in range(count):
        request = existing.get(elevators[_reference(i)].id)
        if request is None:
            continue  # seed_volume leaves one in five elevators without an inspection.
        for years in (2, 4):
            # seed_volume dates never fall on 29 February (its day is at most 28).
            submitted = request.submitted_at.replace(year=request.submitted_at.year - years)
            performed = (submitted + timedelta(days=20)).date()
            history.append(
                (
                    InspectionRequest(
                        process_number=f"B{submitted.year}/{i:05}-{years}",
                        elevator_id=request.elevator_id,
                        inspection_company_id=inspector.id,
                        type=RequestType.PERIODIC,
                        equipment_type=EquipmentType.ELEVATOR,
                        status=RequestStatus.COMPLETED,
                        submitted_at=submitted,
                        scheduled_at=submitted + timedelta(days=20),
                        # Completed: last changed with its result, on the day of the inspection.
                        updated_at=submitted + timedelta(days=20),
                    ),
                    performed,
                )
            )
    db.add_all([request for request, _ in history])
    db.flush()
    db.add_all(
        [
            Inspection(
                request_id=request.id,
                performed_date=performed,
                result=InspectionResult.APPROVED,
                valid_until=performed + timedelta(days=365 * 2),
                report_file=f"volume-history-{request.id}.pdf",
            )
            for request, performed in history
        ]
    )

    # Open requests, so the inspection company has a queue: one in ten waiting for a date and
    # a further one in twenty scheduled.
    submitted_open = datetime(today.year, today.month, today.day, 9)
    scheduled_open = submitted_open + timedelta(days=7)
    open_requests = []
    for i in range(count):
        if i % 20 == 5:
            status, scheduled_at = RequestStatus.SCHEDULED, scheduled_open
        elif i % 10 == 0:
            status, scheduled_at = RequestStatus.AWAITING_SCHEDULING, None
        else:
            continue
        open_requests.append(
            InspectionRequest(
                process_number=f"O{i:05}",
                elevator_id=elevators[_reference(i)].id,
                inspection_company_id=inspector.id,
                type=RequestType.PERIODIC,
                equipment_type=EquipmentType.ELEVATOR,
                status=status,
                submitted_at=submitted_open,
                scheduled_at=scheduled_at,
            )
        )
    db.add_all(open_requests)

    # Pending registrations, which the urban planning profile reviews: the 99. prefix keeps
    # them inside what clear_volume removes on the next run.
    db.add_all(
        [
            Elevator(
                internal_reference=f"{PREFIX}9{j:05}",
                owner_id=owner_ids[j % len(owner_ids)],
                maintenance_company_id=company_ids[j % len(company_ids)],
                address=f"Rua de São Bento {j + 1}",
                postal_code=f"3810-{j % 1000:03}",
                parish="Glória e Vera Cruz",
                service_date=date(2000 + j % 25, 1 + j % 12, 1),
                registration_status=RegistrationStatus.PENDING_APPROVAL,
            )
            for j in range(count // 50)
        ]
    )

    owner = db.scalar(select(Owner).where(Owner.nif == FIRST_OWNER_NIF))
    maintenance = db.scalar(
        select(MaintenanceCompany).where(MaintenanceCompany.name == MAINTENANCE_COMPANY)
    )
    small_owner = _get_or_add(
        db,
        Owner,
        Owner.nif == SMALL_OWNER_NIF,
        type=OwnerType.CONDOMINIUM,
        name="Condomínio Bench Pequeno",
        nif=SMALL_OWNER_NIF,
        email="bench-pequeno@exemplo.pt",
    )
    db.flush()
    _bench_user(db, "owner", "Proprietário Volume", UserRole.OWNER, owner_id=owner.id)
    _bench_user(
        db,
        "maintenance",
        "Manutenção Volume",
        UserRole.MAINTENANCE,
        maintenance_company_id=maintenance.id,
    )
    _bench_user(
        db,
        "inspection",
        "Inspeção Volume",
        UserRole.INSPECTION,
        inspection_company_id=inspector.id,
    )
    _bench_user(
        db, "owner_small", "Condomínio Bench Pequeno", UserRole.OWNER, owner_id=small_owner.id
    )

    # The realistic owner (two elevators: i = 0 valid and i = 3 failed), as opposed to
    # bench-owner, which keeps about count / 40 elevators and is the worst case.
    for i in (0, 3):
        elevator = elevators.get(_reference(i))
        if elevator is not None:
            elevator.owner_id = small_owner.id
    db.flush()

    # The manager is the seed account; these four are the ones load creates.
    bench_external_ids = [
        external_id for profile, external_id in BENCH_USERS.items() if profile != "manager"
    ]
    return {
        "elevators_approved": _count(
            db,
            select(func.count())
            .select_from(Elevator)
            .where(in_volume, Elevator.registration_status == RegistrationStatus.APPROVED),
        ),
        "elevators_pending": _count(
            db,
            select(func.count())
            .select_from(Elevator)
            .where(in_volume, Elevator.registration_status == RegistrationStatus.PENDING_APPROVAL),
        ),
        "requests": _count(
            db,
            select(func.count())
            .select_from(InspectionRequest)
            .where(InspectionRequest.elevator_id.in_(volume_ids)),
        ),
        "inspections": _count(
            db,
            select(func.count())
            .select_from(Inspection)
            .where(
                Inspection.request_id.in_(
                    select(InspectionRequest.id).where(
                        InspectionRequest.elevator_id.in_(volume_ids)
                    )
                )
            ),
        ),
        "bench_users": _count(
            db,
            select(func.count()).select_from(User).where(User.external_id.in_(bench_external_ids)),
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--count", type=int, default=2000)
    args = parser.parse_args()
    with SessionLocal() as db:
        counts = load(db, args.count, date.today())
        db.commit()
    for name, value in counts.items():
        print(f"{name}: {value}")


if __name__ == "__main__":
    main()
