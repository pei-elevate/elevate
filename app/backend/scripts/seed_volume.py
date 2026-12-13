"""Thousands of approved elevators, to try the server-side search and pagination (ELEV-64).

Run it by hand, with the stack up and after the normal seed:

    docker compose exec backend python -m scripts.seed_volume --count 3000

Its elevators have internal references starting with 99., so running it again replaces them
(with their requests and inspections) instead of adding more. The normal seed does not call it.
Never run it against real data: it is meant for development only.
"""

import argparse
from datetime import date, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, OwnerType
from api.database import SessionLocal
from api.elevators.models import Elevator, EquipmentType, RegistrationStatus
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)

PREFIX = "99."
PARISHES = [
    "Glória e Vera Cruz",
    "Esgueira",
    "Aradas",
    "Cacia",
    "São Bernardo",
    "Santa Joana",
    "Oliveirinha",
]
STREETS = ["Rua de São Bento", "Avenida Lourenço Peixinho", "Rua Direita", "Rua do Gravito"]
OWNERS = 40
COMPANIES = ["Elevar Volume, Lda.", "Ascende Volume, Lda.", "Sobe e Desce, S.A."]


def clear_volume(db: Session) -> None:
    """Remove the elevators of a previous run, with their requests and inspections."""
    elevators = select(Elevator.id).where(Elevator.internal_reference.like(f"{PREFIX}%"))
    requests = select(InspectionRequest.id).where(InspectionRequest.elevator_id.in_(elevators))
    db.execute(delete(Inspection).where(Inspection.request_id.in_(requests)))
    db.execute(delete(InspectionRequest).where(InspectionRequest.elevator_id.in_(elevators)))
    db.execute(delete(Elevator).where(Elevator.internal_reference.like(f"{PREFIX}%")))


def _get_or_add(db: Session, model, where, **fields):
    found = db.scalar(select(model).where(where))
    if found is None:
        found = model(**fields)
        db.add(found)
    return found


def seed_volume(db: Session, count: int, today: date) -> None:
    """count approved elevators spread over parishes, owners and companies, and over every
    certificate status: valid, due soon, overdue, failed and not inspected."""
    clear_volume(db)
    owners = [
        _get_or_add(
            db,
            Owner,
            Owner.nif == f"99{i:07}",
            type=OwnerType.CONDOMINIUM,
            name=f"Condomínio Volume {i}",
            nif=f"99{i:07}",
            email=f"volume{i}@exemplo.pt",
        )
        for i in range(OWNERS)
    ]
    companies = [
        _get_or_add(db, MaintenanceCompany, MaintenanceCompany.name == name, name=name)
        for name in COMPANIES
    ]
    inspector = _get_or_add(
        db,
        InspectionCompany,
        InspectionCompany.name == "Inspeção Volume, S.A.",
        name="Inspeção Volume, S.A.",
        contract_start=date(2020, 1, 1),
    )
    db.flush()

    elevators = [
        Elevator(
            internal_reference=f"{PREFIX}{i // 10000:02}.{i % 10000:04}",
            dge_number=f"DGE-9{i:05}" if i % 3 else None,
            owner_id=owners[i % OWNERS].id,
            maintenance_company_id=companies[i % len(companies)].id,
            address=f"{STREETS[i % len(STREETS)]} {i % 200 + 1}",
            postal_code=f"38{10 + i % 90}-{i % 1000:03}",
            parish=PARISHES[i % len(PARISHES)],
            building=f"Bloco {chr(65 + i % 6)}" if i % 4 == 0 else None,
            service_date=date(2000 + i % 25, 1 + i % 12, 1),
            registration_status=RegistrationStatus.APPROVED,
        )
        for i in range(count)
    ]
    db.add_all(elevators)
    db.flush()

    for i, elevator in enumerate(elevators):
        kind = i % 5
        if kind == 4:
            continue  # Not inspected: no request yet.
        submitted = datetime(2023 + i % 4, 1 + i % 12, 1 + i % 28, 9, 0)
        request = InspectionRequest(
            process_number=f"V{submitted.year}/{i:05}",
            elevator_id=elevator.id,
            inspection_company_id=inspector.id,
            type=RequestType.PERIODIC,
            equipment_type=EquipmentType.ELEVATOR,
            status=RequestStatus.COMPLETED,
            submitted_at=submitted,
            scheduled_at=submitted + timedelta(days=20),
            # Completed: last changed with its result, on the day of the inspection.
            updated_at=submitted + timedelta(days=20),
        )
        db.add(request)
        db.flush()
        performed = (submitted + timedelta(days=20)).date()
        if kind == 3:
            inspection = Inspection(
                request_id=request.id,
                performed_date=performed,
                result=InspectionResult.FAILED,
                correction_deadline=performed + timedelta(days=30),
                nonconformities="Iluminação da cabina insuficiente.",
                report_file=f"volume-{i}.pdf",
            )
        else:
            # Valid, due soon (within 60 days) or overdue.
            valid_until = (
                today
                + {
                    0: timedelta(days=400 + i % 300),
                    1: timedelta(days=1 + i % 50),
                    2: -timedelta(days=1 + i % 300),
                }[kind]
            )
            inspection = Inspection(
                request_id=request.id,
                performed_date=performed,
                result=InspectionResult.APPROVED,
                valid_until=valid_until,
                report_file=f"volume-{i}.pdf",
            )
        db.add(inspection)
    db.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--count", type=int, default=3000)
    args = parser.parse_args()
    with SessionLocal() as db:
        seed_volume(db, args.count, date.today())
        db.commit()
    print(f"{args.count} volume elevators loaded.")


if __name__ == "__main__":
    main()
