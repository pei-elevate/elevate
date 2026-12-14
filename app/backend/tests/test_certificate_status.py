"""The certificate status of an elevator, calculated from its last inspection (ELEV-54)."""

from datetime import date, timedelta

import pytest
from sqlalchemy import Date, literal, select
from sqlalchemy.orm import Session

from api.elevators.certificate import (
    DUE_SOON_DAYS,
    certificate_status,
    certificate_status_sql,
)
from api.elevators.models import CertificateStatus
from api.inspections.models import Inspection, InspectionResult

TODAY = date(2026, 11, 21)


@pytest.mark.parametrize(
    ("result", "valid_until", "expected"),
    [
        (None, None, CertificateStatus.NOT_INSPECTED),
        (InspectionResult.FAILED, None, CertificateStatus.FAILED),
        (InspectionResult.APPROVED, None, CertificateStatus.NOT_INSPECTED),
        (InspectionResult.APPROVED, date(2026, 11, 20), CertificateStatus.OVERDUE),
        (InspectionResult.APPROVED, date(2026, 11, 21), CertificateStatus.DUE_SOON),
        (InspectionResult.APPROVED, date(2027, 1, 20), CertificateStatus.DUE_SOON),
        (InspectionResult.APPROVED, date(2027, 1, 21), CertificateStatus.VALID),
    ],
)
def test_certificate_status(result, valid_until, expected):
    assert certificate_status(result, valid_until, TODAY) == expected


@pytest.mark.parametrize("result", [None, *InspectionResult])
@pytest.mark.parametrize(
    "valid_until",
    [
        None,
        TODAY - timedelta(days=1),
        TODAY,
        TODAY + timedelta(days=DUE_SOON_DAYS),
        TODAY + timedelta(days=DUE_SOON_DAYS + 1),
    ],
)
def test_certificate_status_sql_matches_python(db: Session, result, valid_until):
    """The SQL the elevator list filters and counts by (ELEV-94) gives the same status, on
    each side of every boundary, for every result."""
    sql = certificate_status_sql(
        literal(result, Inspection.result.type), literal(valid_until, Date()), TODAY
    )
    assert db.scalar(select(sql)) == certificate_status(result, valid_until, TODAY)
