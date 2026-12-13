"""The migration that adds inspection_requests.updated_at fills it for the requests that
already exist (ELEV-87). The other tests migrate an empty database, so this one goes back to
the revision before, adds rows, and migrates again, all in a transaction that is rolled back."""

from collections.abc import Iterator
from datetime import date, datetime

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, text
from sqlalchemy.orm import Session

from alembic import command
from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner
from api.elevators.models import Elevator
from tests.conftest import ALEMBIC_INI

BEFORE = "a7c3e5f9b1d2"


@pytest.fixture
def connection(engine: Engine) -> Iterator[Connection]:
    with engine.connect() as connection:
        transaction = connection.begin()
        yield connection
        transaction.rollback()


def migrate(connection: Connection, revision: str, *, down: bool = False) -> None:
    config = Config(ALEMBIC_INI)
    config.attributes["connection"] = connection
    (command.downgrade if down else command.upgrade)(config, revision)


def test_the_existing_requests_get_their_last_update(connection: Connection):
    migrate(connection, BEFORE, down=True)
    db = Session(bind=connection, join_transaction_mode="create_savepoint")
    owner = Owner(name="Condomínio da Pega", nif="900000001", email="owner@ex.pt")
    maintenance = MaintenanceCompany(name="Elevar, Lda.", email="geral@elevar.pt")
    inspector = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2026, 1, 1))
    db.add_all([owner, maintenance, inspector])
    db.flush()
    elevator = Elevator(
        internal_reference="01.05.0285",
        owner_id=owner.id,
        maintenance_company_id=maintenance.id,
        address="Rua da Pega 1",
        postal_code="3810-000",
        parish="Esgueira",
        service_date=date(2020, 1, 1),
    )
    db.add(elevator)
    db.flush()
    ids = {"elevator": elevator.id, "company": inspector.id}
    db.commit()  # Only releases the savepoint: the fixture rolls everything back.
    db.close()

    def request(number: str, status: str, submitted: datetime) -> int:
        return connection.execute(
            text(
                "INSERT INTO inspection_requests (process_number, elevator_id,"
                " inspection_company_id, type, equipment_type, status, submitted_at)"
                " VALUES (:number, :elevator, :company, 'periodic', 'elevator', :status,"
                " :submitted) RETURNING id"
            ),
            {"number": number, "status": status, "submitted": submitted, **ids},
        ).scalar_one()

    completed = request("2026/0270", "completed", datetime(2026, 6, 1, 9, 0))
    awaiting = request("2026/0377", "awaiting_scheduling", datetime(2026, 10, 8, 9, 0))
    # The database records created_at in UTC: 23:30 in July is 00:30 of the next day in Aveiro.
    connection.execute(
        text(
            "INSERT INTO inspections (request_id, performed_date, result, valid_until,"
            " report_file, created_at) VALUES (:request, '2026-07-01', 'approved',"
            " '2028-07-01', 'r.pdf', '2026-07-01 23:30:00')"
        ),
        {"request": completed},
    )

    migrate(connection, "head")

    updated = dict(connection.execute(text("SELECT id, updated_at FROM inspection_requests")).all())
    assert updated[completed] == datetime(2026, 7, 2, 0, 30)
    assert updated[awaiting] == datetime(2026, 10, 8, 9, 0)
