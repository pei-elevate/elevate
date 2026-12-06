"""The sample data of api/seed.py that the screens and the manual tests rely on."""

from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import User
from api.elevators.models import Elevator
from api.inspections.models import FailedInspectionStatus, Inspection, InspectionRequest


@pytest.fixture(autouse=True)
def reports_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The sample PDFs go to a temporary folder instead of the Docker volume."""
    from api.config import settings

    monkeypatch.setattr(settings, "reports_dir", tmp_path / "reports")
    return tmp_path / "reports"


def test_the_seed_maintenance_company_has_a_failed_inspection_to_correct(db: Session):
    """ELEV-62: «Inspeções reprovadas» has something to confirm as corrected."""
    from api.config import settings
    from api.seed import seed

    seed(db)

    maintenance = db.scalar(select(User).where(User.external_id == "seed-maintenance"))
    pending = db.scalars(
        select(Inspection)
        .join(InspectionRequest, Inspection.request_id == InspectionRequest.id)
        .join(Elevator, InspectionRequest.elevator_id == Elevator.id)
        .where(
            Elevator.maintenance_company_id == maintenance.maintenance_company_id,
            Inspection.failed_status == FailedInspectionStatus.ACTION_REQUIRED,
        )
    ).all()

    assert len(pending) == 1
    inspection = pending[0]
    assert len(inspection.nonconformities.splitlines()) == 2
    assert inspection.correction_deadline == inspection.performed_date + timedelta(
        days=settings.reinspection_request_days
    )
    assert inspection.correction_notes is None
    assert inspection.resolved_at is None


def test_the_manual_notice_of_the_seed_goes_only_to_the_owner(db: Session):
    """The maintenance company does not receive the «Inspeção necessária» notice: the owner is
    the one who requests the inspection (decided with the team on 07/12/2026)."""
    from api.notices.models import Notice, NoticeType
    from api.seed import seed

    seed(db)

    manual = db.scalars(select(Notice).where(Notice.type == NoticeType.INSPECTION_REQUIRED)).all()
    assert manual
    for notice in manual:
        assert "Elevar" not in notice.recipients
        assert ";" not in notice.recipients
