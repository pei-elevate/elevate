"""The SQLAlchemy models must match the data model in docs/database/schema.dbml."""

import re
from pathlib import Path

import pytest
from sqlalchemy import Enum

import api.accounts.models
import api.elevators.models
import api.inspections.models
import api.notices.models
import api.permits.models  # noqa: F401
from api.database import Base

SCHEMA = (Path(__file__).parents[3] / "docs" / "database" / "schema.dbml").read_text()

DBML_ENUMS = {
    name: [line.split()[0] for line in body.strip().splitlines()]
    for name, body in re.findall(r"^Enum (\w+) \{\n(.*?)^\}", SCHEMA, re.M | re.S)
}

# {table: {column: settings}}, where settings is the text between [...] on the column line.
DBML_TABLES = {
    name: {
        column: settings or ""
        for column, settings in re.findall(r"^  (\w+) \w+(?: \[(.*)\])?$", body, re.M)
        if column != "Note"
    }
    for name, body in re.findall(r"^Table (\w+) \{\n(.*?)^\}", SCHEMA, re.M | re.S)
}

DBML_COLUMNS = [(table, column) for table, columns in DBML_TABLES.items() for column in columns]


def model_enums() -> dict[str, list[str]]:
    return {
        column.type.name: list(column.type.enums)
        for table in Base.metadata.tables.values()
        for column in table.columns
        if isinstance(column.type, Enum)
    }


def test_schema_is_parsed():
    assert len(DBML_TABLES) == 12
    assert len(DBML_ENUMS) == 12


def test_same_tables():
    assert set(Base.metadata.tables) == set(DBML_TABLES)


def test_same_enums():
    assert model_enums() == DBML_ENUMS


@pytest.mark.parametrize("table", DBML_TABLES)
def test_same_columns(table):
    assert set(Base.metadata.tables[table].columns.keys()) == set(DBML_TABLES[table])


@pytest.mark.parametrize(("table", "column"), DBML_COLUMNS)
def test_column_settings(table, column):
    settings = DBML_TABLES[table][column]
    model = Base.metadata.tables[table].columns[column]

    primary_key = "pk" in settings
    assert model.primary_key == primary_key
    assert model.nullable == (not primary_key and "not null" not in settings)
    if not primary_key:
        assert bool(model.unique) == ("unique" in settings)

    ref = re.search(r"ref: [>-] (\w+\.\w+)", settings)
    targets = [key.target_fullname for key in model.foreign_keys]
    assert targets == ([ref.group(1)] if ref else [])

    default = re.search(r"default: (?:'(\w+)'|`(.*?)`)", settings)
    server_default = model.server_default.arg if model.server_default is not None else None
    expected = (default.group(1) or default.group(2)) if default else None
    assert str(getattr(server_default, "text", server_default)) == str(expected)


def test_elevator_keeps_dge_number(db):
    from datetime import date

    from api.accounts.models import MaintenanceCompany, Owner, OwnerType
    from api.elevators.models import Elevator

    owner = Owner(type=OwnerType.CONDOMINIUM, name="Condomínio", nif="900000001", email="a@ex.pt")
    company = MaintenanceCompany(name="Elevar, Lda.")
    db.add_all([owner, company])
    db.flush()
    fields = {
        "owner_id": owner.id,
        "maintenance_company_id": company.id,
        "address": "Rua de Viseu 12",
        "postal_code": "3810-000",
        "parish": "Glória e Vera Cruz",
        "service_date": date(2015, 1, 1),
    }
    with_dge = Elevator(dge_number="DGE-10079", **fields)
    without_dge = Elevator(**fields)
    db.add_all([with_dge, without_dge])
    db.flush()
    db.expire_all()

    assert db.get(Elevator, with_dge.id).dge_number == "DGE-10079"
    assert db.get(Elevator, without_dge.id).dge_number is None


def test_an_inspection_keeps_what_was_corrected_and_when(db):
    """ELEV-62: the maintenance company records what it corrected; the server, when."""
    from datetime import date, datetime

    from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner, OwnerType
    from api.elevators.models import Elevator, EquipmentType
    from api.inspections.models import (
        FailedInspectionStatus,
        Inspection,
        InspectionRequest,
        InspectionResult,
        RequestStatus,
        RequestType,
    )

    owner = Owner(type=OwnerType.CONDOMINIUM, name="Condomínio", nif="900000001", email="a@ex.pt")
    maintenance = MaintenanceCompany(name="Elevar, Lda.")
    inspector = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2026, 1, 1))
    db.add_all([owner, maintenance, inspector])
    db.flush()
    elevator = Elevator(
        owner_id=owner.id,
        maintenance_company_id=maintenance.id,
        address="Rua de Viseu 12",
        postal_code="3810-000",
        parish="Glória e Vera Cruz",
        service_date=date(2015, 1, 1),
    )
    db.add(elevator)
    db.flush()

    def failed(number: str, **fields) -> Inspection:
        request = InspectionRequest(
            process_number=number,
            elevator_id=elevator.id,
            inspection_company_id=inspector.id,
            type=RequestType.PERIODIC,
            equipment_type=EquipmentType.ELEVATOR,
            status=RequestStatus.COMPLETED,
            submitted_at=datetime(2026, 10, 1),
        )
        db.add(request)
        db.flush()
        inspection = Inspection(
            request_id=request.id,
            performed_date=date(2026, 11, 18),
            result=InspectionResult.FAILED,
            correction_deadline=date(2026, 12, 18),
            nonconformities="Porta de patamar sem encravamento eficaz.",
            report_file="r.pdf",
            **fields,
        )
        db.add(inspection)
        db.flush()
        return inspection

    corrected = failed(
        "2026/9001",
        failed_status=FailedInspectionStatus.RESOLVED,
        correction_notes="Encravamento substituído.",
        resolved_at=datetime(2026, 12, 6, 10, 32),
    )
    pending = failed("2026/9002", failed_status=FailedInspectionStatus.ACTION_REQUIRED)
    db.expire_all()

    assert db.get(Inspection, corrected.id).correction_notes == "Encravamento substituído."
    assert db.get(Inspection, corrected.id).resolved_at == datetime(2026, 12, 6, 10, 32)
    assert db.get(Inspection, pending.id).correction_notes is None
    assert db.get(Inspection, pending.id).resolved_at is None


def test_a_notice_can_say_that_the_correction_was_confirmed(db):
    """ELEV-62: the owner is told when the maintenance company confirms a correction."""
    from datetime import date

    from api.accounts.models import MaintenanceCompany, Owner, OwnerType
    from api.elevators.models import Elevator
    from api.notices.models import Notice, NoticeType

    owner = Owner(type=OwnerType.CONDOMINIUM, name="Condomínio", nif="900000001", email="a@ex.pt")
    company = MaintenanceCompany(name="Elevar, Lda.")
    db.add_all([owner, company])
    db.flush()
    elevator = Elevator(
        owner_id=owner.id,
        maintenance_company_id=company.id,
        address="Rua da Pega 14",
        postal_code="3810-000",
        parish="Esgueira",
        service_date=date(2015, 1, 1),
    )
    db.add(elevator)
    db.flush()
    notice = Notice(
        type=NoticeType.CORRECTION_CONFIRMED,
        elevator_id=elevator.id,
        subject="Correção confirmada",
        body="A Elevar, Lda. confirmou a correção.",
        recipients="Condomínio <a@ex.pt>",
    )
    db.add(notice)
    db.flush()
    db.expire_all()

    assert db.get(Notice, notice.id).type == NoticeType.CORRECTION_CONFIRMED


def test_one_reminder_per_elevator_deadline_and_threshold(db):
    """The partial unique index: a repeated reminder is refused, other notices are not."""
    from datetime import date

    from sqlalchemy.exc import IntegrityError

    from api.notices.models import Notice, NoticeType
    from tests.test_inspection_reminders import add_elevator

    elevator = add_elevator(db, "01.05.0001")

    def reminder(**fields):
        return Notice(
            type=NoticeType.INSPECTION_DUE,
            elevator_id=elevator.id,
            subject="s",
            body="b",
            recipients="r",
            **fields,
        )

    db.add_all(
        [
            reminder(due_date=date(2027, 3, 12), days_before=60),
            reminder(due_date=date(2027, 3, 12), days_before=30),
            reminder(due_date=date(2027, 6, 12), days_before=60),
            # Without a deadline (other types of notice) there is no limit.
            Notice(type=NoticeType.INSPECTION_REQUIRED, subject="s", body="b", recipients="r"),
            Notice(type=NoticeType.INSPECTION_REQUIRED, subject="s", body="b", recipients="r"),
        ]
    )
    db.flush()

    db.add(reminder(due_date=date(2027, 3, 12), days_before=60))
    with pytest.raises(IntegrityError):
        db.flush()


def test_one_deadline_follow_up_of_each_type_per_failed_inspection(db):
    """ELEV-76: the day after the deadline, the maintenance company and the owner are told once.
    The partial unique index refuses a repeated follow-up of the same type and deadline."""
    from datetime import date

    from sqlalchemy.exc import IntegrityError

    from api.notices.models import Notice, NoticeType
    from tests.test_inspection_reminders import add_elevator

    elevator = add_elevator(db, "01.05.0002")

    def follow_up(type_: NoticeType, due: date) -> Notice:
        return Notice(
            type=type_, elevator_id=elevator.id, due_date=due, subject="s", body="b", recipients="r"
        )

    db.add_all(
        [
            follow_up(NoticeType.CORRECTION_OVERDUE, date(2026, 12, 27)),
            follow_up(NoticeType.REINSPECTION_DEADLINE, date(2026, 12, 27)),
            # Another failed inspection of the same elevator, with another deadline.
            follow_up(NoticeType.CORRECTION_OVERDUE, date(2027, 6, 1)),
        ]
    )
    db.flush()

    db.add(follow_up(NoticeType.REINSPECTION_DEADLINE, date(2026, 12, 27)))
    with pytest.raises(IntegrityError):
        db.flush()


def test_one_expired_certificate_notice_per_certificate(db):
    """ELEV-89: the owner is told once that the certificate expired. The follow-up unique index
    (type, elevator_id, due_date) also covers this type: due_date is the end of the certificate."""
    from datetime import date

    from sqlalchemy.exc import IntegrityError

    from api.notices.models import Notice, NoticeType
    from tests.test_inspection_reminders import add_elevator

    elevator = add_elevator(db, "01.05.0003")

    def expired(due: date) -> Notice:
        return Notice(
            type=NoticeType.CERTIFICATE_EXPIRED,
            elevator_id=elevator.id,
            due_date=due,
            subject="s",
            body="b",
            recipients="r",
        )

    # Two certificates of the same elevator, years apart.
    db.add_all([expired(date(2026, 12, 12)), expired(date(2028, 12, 12))])
    db.flush()

    db.add(expired(date(2026, 12, 12)))
    with pytest.raises(IntegrityError):
        db.flush()
