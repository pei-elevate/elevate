"""The automatic reminders of the inspection deadline."""

import logging
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from api.config import settings
from api.elevators.certificate import reminder_threshold
from api.inspections import followup
from api.notices.models import EmailStatus, Notice, NoticeEmail
from api.permits import service as permits_service
from api.reminders import message, repository
from api.reminders.mail import EmailSender, Mail

log = logging.getLogger(__name__)

# How long a failed email is tried again, counted from the creation of its notice.
RETRY_FOR = timedelta(days=3)


def create_reminders(db: Session, today: date, now: datetime) -> list[Notice]:
    """Creates the reminders the deadlines call for today, each with a pending email to the
    owner, and returns the new ones. Running it again the same day creates nothing.

    Not committed: the caller commits, before any email is sent.
    """
    created = []
    for candidate in repository.due_soon_candidates(db, today):
        days_before = reminder_threshold(candidate.valid_until, today)
        if days_before is None:
            continue
        days_left = (candidate.valid_until - today).days
        owner = candidate.owner
        notice = repository.add_reminder(
            db,
            elevator_id=candidate.elevator.id,
            due_date=candidate.valid_until,
            days_before=days_before,
            subject=message.SUBJECT,
            body=message.notice_body(candidate.elevator, candidate.valid_until, days_left),
            recipients=f"{owner.name} <{owner.email}>",
            created_at=now,
        )
        if notice is None:
            continue
        db.add(NoticeEmail(notice_id=notice.id, to_address=owner.email))
        created.append(notice)
    db.flush()
    return created


def create_expiry_notices(db: Session, today: date, now: datetime) -> list[Notice]:
    """Creates the notice, with a pending email to the owner, for each certificate that has just
    expired without an inspection requested (ELEV-89), and returns the new ones. Certificates
    that expired up to NOTICE_CATCH_UP_DAYS ago are caught up; running it again creates nothing.

    Not committed: the caller commits, before any email is sent.
    """
    created = []
    for candidate in repository.expired_candidates(db, today, settings.notice_catch_up_days):
        owner = candidate.owner
        notice = repository.add_expiry_notice(
            db,
            elevator_id=candidate.elevator.id,
            valid_until=candidate.valid_until,
            subject=message.EXPIRED_SUBJECT,
            body=message.expired_body(candidate.elevator, candidate.valid_until),
            recipients=f"{owner.name} <{owner.email}>",
            created_at=now,
        )
        if notice is None:
            continue
        db.add(NoticeEmail(notice_id=notice.id, to_address=owner.email))
        created.append(notice)
    db.flush()
    return created


def send_pending_emails(db: Session, sender: EmailSender, now: datetime) -> None:
    """Sends the pending emails of the notices, in one batch, and commits.

    An email that failed stays pending and is tried again on the next run, until
    RETRY_FOR after its notice was created; after that it is marked failed and logged. The
    rows stay locked until the commit, so two runs at the same time (the daily and the hourly
    one, or two processes) never send the same email twice.

    An email can still go out twice in one case: it was sent, but the commit that marks it sent
    failed (e.g. the database went down meanwhile), so it is still pending on the next run. That
    is on purpose: recording the email before sending it would instead lose it when the send
    fails, and a repeated reminder is better than a missing one.
    """
    pending = repository.lock_pending_emails(db)
    to_send = []
    for email, notice in pending:
        if notice.created_at is not None and now - notice.created_at >= RETRY_FOR:
            email.status = EmailStatus.FAILED
            log.error(
                "Email of notice %s to %s failed after %s attempts: %s",
                notice.id,
                email.to_address,
                email.attempts,
                email.last_error or "never sent",
            )
        else:
            to_send.append((email, notice))

    if to_send:
        mails = [
            Mail(email.to_address, notice.subject, message.email_body(notice.body))
            for email, notice in to_send
        ]
        errors = sender.send(mails)
        for (email, notice), error in zip(to_send, errors, strict=True):
            email.attempts += 1
            if error is None:
                email.status = EmailStatus.SENT
                email.sent_at = now
                email.last_error = None
            else:
                email.last_error = error
                log.warning(
                    "Email of notice %s to %s not sent, will try again: %s",
                    notice.id,
                    email.to_address,
                    error,
                )
    db.commit()


def run_daily(db: Session, sender: EmailSender, today: date, now: datetime) -> None:
    """The daily job: creates the reminders the deadlines call for on `today`, the follow-ups
    of the failed inspections whose deadline has just ended, the first missing-registration
    alerts and the notices of the certificates that have just expired, and sends their emails.
    `now` is when it runs; it differs from `today` only when run by hand for another day.

    The notices are committed before the first email is sent, so a failure while sending
    never loses a reminder: its email stays pending and the hourly job takes over.
    """
    created = create_reminders(db, today, now)
    # The deadline follow-up of the failed inspections (ELEV-76), sent with the reminders.
    followups = followup.create_followups(db, today, now)
    alerts = permits_service.create_automatic_alerts(db, today, now)
    # The certificates that have just expired without an inspection requested (ELEV-89).
    expired = create_expiry_notices(db, today, now)
    db.commit()
    log.info("%s inspection reminders created", len(created))
    log.info("%s failed inspection follow-ups created", len(followups))
    log.info("%s missing registration alerts created", len(alerts))
    log.info("%s expired certificate notices created", len(expired))
    send_pending_emails(db, sender, now)
