from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import ForeignKey, Index, SmallInteger, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from api.database import Base, pg_enum


class NoticeType(StrEnum):
    INSPECTION_DUE = "inspection_due"  # Automatic: periodic inspection deadline
    INSPECTION_REQUIRED = "inspection_required"  # Manual: an inspection is needed
    MISSING_REGISTRATION = "missing_registration"  # Alert to the owner of an unregistered permit
    # Automatic: the maintenance company confirmed it corrected a failed inspection (ELEV-62).
    CORRECTION_CONFIRMED = "correction_confirmed"
    # Automatic, the day after the owner's deadline to request the re-inspection (ELEV-76): to
    # the maintenance company, the correction is late; to the owner, the deadline has ended.
    CORRECTION_OVERDUE = "correction_overdue"
    REINSPECTION_DEADLINE = "reinspection_deadline"
    # Automatic, the day after the certificate ends without an inspection requested (ELEV-89).
    CERTIFICATE_EXPIRED = "certificate_expired"


class EmailStatus(StrEnum):
    PENDING = "pending"  # Not sent yet, or being tried again
    SENT = "sent"
    FAILED = "failed"  # Failed, no more attempts


class Notice(Base):
    """Notices / official letters sent by email.

    The recipients are the elevator's owner and maintenance company, or the permit's owner.
    The automatic inspection_due reminders go only to the owner.
    """

    __tablename__ = "notices"
    # One reminder per elevator, deadline and threshold: what keeps the job from repeating itself.
    __table_args__ = (
        Index(
            "notices_inspection_due_once",
            "elevator_id",
            "due_date",
            "days_before",
            unique=True,
            postgresql_where="type = 'inspection_due'",
        ),
        # One notice of each type per deadline: the follow-ups of a failed inspection (ELEV-76)
        # and the expired certificate (ELEV-89). What keeps the daily job from repeating them.
        Index(
            "notices_deadline_follow_up_once",
            "type",
            "elevator_id",
            "due_date",
            unique=True,
            # The notices with a deadline and no threshold: the follow-ups (see the migration
            # f6a1b2c3d4e5); the reminders of inspection_due always have a threshold.
            postgresql_where="due_date IS NOT NULL AND days_before IS NULL",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    type: Mapped[NoticeType] = mapped_column(pg_enum(NoticeType, "notice_type"))

    elevator_id: Mapped[int | None] = mapped_column(ForeignKey("elevators.id"))
    # Only when type = missing_registration.
    permit_id: Mapped[int | None] = mapped_column(ForeignKey("permits.id"))
    # Null when the notice is automatic.
    sent_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    # The deadline the notice is about: of the inspection (inspection_due) or of the failed
    # inspection (correction_overdue, reinspection_deadline). days_before only for inspection_due
    # (60 or 30).
    due_date: Mapped[date | None]
    days_before: Mapped[int | None] = mapped_column(SmallInteger)

    subject: Mapped[str] = mapped_column(String)
    body: Mapped[str] = mapped_column(Text)
    # Names and emails of the recipients at the time it was sent.
    recipients: Mapped[str] = mapped_column(String)

    created_at: Mapped[datetime | None] = mapped_column(server_default=func.now())


class NoticeEmail(Base):
    """The email of a notice to one recipient, and whether it got there.

    A failed attempt stays pending, and is tried again, until 3 days after the notice.
    """

    __tablename__ = "notice_emails"

    id: Mapped[int] = mapped_column(primary_key=True)
    notice_id: Mapped[int] = mapped_column(ForeignKey("notices.id"))

    to_address: Mapped[str] = mapped_column(String)
    status: Mapped[EmailStatus] = mapped_column(
        pg_enum(EmailStatus, "email_status"), server_default=EmailStatus.PENDING.value
    )
    attempts: Mapped[int] = mapped_column(server_default="0")
    last_error: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime | None]
