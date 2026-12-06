"""The certificate status of an elevator, calculated from its last completed inspection."""

from datetime import date, timedelta

from api.elevators.models import CertificateStatus
from api.inspections.models import InspectionResult

# Days before the deadline at which the owner is reminded. "Due soon" starts at the first one,
# so the badge and the reminders never disagree.
REMINDER_DAYS = (60, 30)
DUE_SOON_DAYS = max(REMINDER_DAYS)
# From the last reminder on, the deadline counts as an urgent notice on the manager's dashboard.
URGENT_DAYS = min(REMINDER_DAYS)


def certificate_status(
    result: InspectionResult | None, valid_until: date | None, today: date
) -> CertificateStatus:
    """The status given by the result and validity of the last completed inspection.

    A failed inspection stays failed (even when resolved) until an approved re-inspection.
    """
    if result == InspectionResult.FAILED:
        return CertificateStatus.FAILED
    if valid_until is None:
        return CertificateStatus.NOT_INSPECTED
    if valid_until < today:
        return CertificateStatus.OVERDUE
    if valid_until <= today + timedelta(days=DUE_SOON_DAYS):
        return CertificateStatus.DUE_SOON
    return CertificateStatus.VALID


def reminder_threshold(valid_until: date, today: date) -> int | None:
    """The reminder the deadline calls for today: the smallest of REMINDER_DAYS already reached,
    or None when the deadline is further away than the first one or already past.

    Taking the smallest lets the job catch up after the backend was down: with 45 days left
    the 60-day reminder is sent late, and with 20 left only the 30-day one.
    """
    days_left = (valid_until - today).days
    if days_left < 0:
        return None
    reached = [days for days in REMINDER_DAYS if days_left <= days]
    return min(reached) if reached else None
