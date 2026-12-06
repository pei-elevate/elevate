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
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    type: Mapped[NoticeType] = mapped_column(pg_enum(NoticeType, "notice_type"))

    elevator_id: Mapped[int | None] = mapped_column(ForeignKey("elevators.id"))
    # Only when type = missing_registration.
    permit_id: Mapped[int | None] = mapped_column(ForeignKey("permits.id"))
    # Null when the notice is automatic.
    sent_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))

    # Only when type = inspection_due: the deadline the reminder is about, and how many days
    # before it the reminder is for (60 or 30).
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
