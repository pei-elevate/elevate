"""Runs the reminders inside the backend, with APScheduler.

A BackgroundScheduler, because the SQLAlchemy session is synchronous. It keeps no state of its
own (no job store) and runs nothing when the backend starts: what was already sent is read from
the notices and notice_emails tables, so a restart costs at most a day of delay (see
reminder_threshold).
"""

import logging
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import datetime

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy.orm import Session

from api.inspections.schemas import LOCAL_TIME
from api.reminders import service
from api.reminders.mail import EmailSender

log = logging.getLogger(__name__)

DAILY_JOB_ID = "inspection-reminders-daily"
RETRY_JOB_ID = "inspection-reminders-retry"

SessionFactory = Callable[[], AbstractContextManager[Session]]


def local_now() -> datetime:
    """Now in Lisbon, without a timezone, as the dates in the database are."""
    return datetime.now(LOCAL_TIME).replace(tzinfo=None)


def daily_job(session_factory: SessionFactory, sender: EmailSender) -> None:
    """Creates the day's reminders and sends their emails."""
    try:
        now = local_now()
        with session_factory() as db:
            service.run_daily(db, sender, now.date(), now)
    except Exception:
        log.exception("Daily inspection reminders failed")


def retry_job(session_factory: SessionFactory, sender: EmailSender) -> None:
    """Tries again the emails that have not been sent."""
    try:
        with session_factory() as db:
            service.send_pending_emails(db, sender, local_now())
    except Exception:
        log.exception("Retrying the pending reminder emails failed")


def build_scheduler(
    session_factory: SessionFactory, sender: EmailSender, daily_cron: str
) -> BackgroundScheduler:
    """The scheduler with its two jobs, not started. A job never runs twice at the same time,
    and runs missed meanwhile are folded into one."""
    scheduler = BackgroundScheduler(timezone=LOCAL_TIME)
    options = {"max_instances": 1, "coalesce": True, "args": [session_factory, sender]}
    scheduler.add_job(
        daily_job,
        CronTrigger.from_crontab(daily_cron, timezone=LOCAL_TIME),
        id=DAILY_JOB_ID,
        **options,
    )
    scheduler.add_job(
        retry_job,
        CronTrigger(minute=30, timezone=LOCAL_TIME),
        id=RETRY_JOB_ID,
        **options,
    )
    return scheduler
