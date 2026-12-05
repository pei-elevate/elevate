"""The volume data used to try the server-side search by hand (ELEV-64)."""

from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from api.accounts.models import User, UserRole
from api.elevators import views
from api.elevators.models import CertificateStatus, Elevator
from scripts.seed_volume import PREFIX, seed_volume

TODAY = date(2026, 12, 5)


def volume(db: Session) -> int:
    query = select(func.count()).where(Elevator.internal_reference.like(f"{PREFIX}%"))
    return db.scalar(query) or 0


def test_creates_the_elevators_in_every_status(db: Session):
    seed_volume(db, 50, TODAY)

    assert volume(db) == 50
    manager = User(role=UserRole.MUNICIPAL_MANAGER)
    statuses = {v.certificate_status for v in views.list_elevators(db, manager, TODAY)}
    assert statuses == set(CertificateStatus)


def test_running_again_replaces_instead_of_duplicating(db: Session):
    seed_volume(db, 30, TODAY)
    seed_volume(db, 20, TODAY)

    assert volume(db) == 20
