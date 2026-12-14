"""The jobs that run the reminders while the backend runs, and the manual command (ELEV-63)."""

import logging
from contextlib import nullcontext
from datetime import date, datetime, timedelta
from typing import NoReturn

import pytest
from apscheduler.triggers.cron import CronTrigger
from fastapi.testclient import TestClient
from sqlalchemy import select

from api.config import settings
from api.inspections.schemas import LOCAL_TIME
from api.notices.models import NoticeEmail
from api.reminders import __main__ as command
from api.reminders import scheduler
from tests.test_inspection_reminders import FakeSender, add_elevator, add_inspection, reminders


def unused_session() -> NoReturn:
    raise AssertionError("the jobs are not run in this test")


def lisbon_today():
    return datetime.now(LOCAL_TIME).date()


def test_the_daily_job_follows_the_cron_in_lisbon_time():
    sched = scheduler.build_scheduler(unused_session, FakeSender(), "30 8 * * *")

    daily = sched.get_job(scheduler.DAILY_JOB_ID)
    assert daily is not None
    assert isinstance(daily.trigger, CronTrigger)
    assert str(daily.trigger.timezone) == "Europe/Lisbon"
    fields = {field.name: str(field) for field in daily.trigger.fields}
    assert (fields["hour"], fields["minute"]) == ("8", "30")


def test_the_jobs_never_overlap_or_pile_up_and_the_retry_is_hourly():
    sched = scheduler.build_scheduler(unused_session, FakeSender(), "0 9 * * *")

    jobs = sched.get_jobs()
    assert {job.id for job in jobs} == {scheduler.DAILY_JOB_ID, scheduler.RETRY_JOB_ID}
    assert all(job.max_instances == 1 and job.coalesce for job in jobs)
    retry = sched.get_job(scheduler.RETRY_JOB_ID)
    assert retry is not None
    fields = {field.name: str(field) for field in retry.trigger.fields}
    assert (fields["day"], fields["hour"], fields["minute"]) == ("*", "*", "30")


def test_a_late_run_still_happens():
    """E.g. the server was suspended at 09:00: the job runs when it is back, not the next day."""
    sched = scheduler.build_scheduler(unused_session, FakeSender(), "0 9 * * *")

    assert all(job.misfire_grace_time is None for job in sched.get_jobs())


def test_the_days_of_the_week_are_given_by_name():
    sched = scheduler.build_scheduler(unused_session, FakeSender(), "0 9 * * mon-fri")

    daily = sched.get_job(scheduler.DAILY_JOB_ID)
    assert daily is not None
    fields = {field.name: str(field) for field in daily.trigger.fields}
    assert fields["day_of_week"] == "mon-fri"


def test_numbered_days_of_the_week_are_refused():
    """APScheduler 3 counts them from Monday = 0, unlike cron: 1-5 would run Tuesday to Saturday."""
    with pytest.raises(ValueError, match="mon-fri"):
        scheduler.build_scheduler(unused_session, FakeSender(), "0 9 * * 1-5")


def test_the_scheduler_does_not_run_the_jobs_when_it_starts():
    sched = scheduler.build_scheduler(unused_session, FakeSender(), "0 9 * * *")

    sched.start(paused=True)
    try:
        assert all(job.next_run_time > datetime.now(LOCAL_TIME) for job in sched.get_jobs())
    finally:
        sched.shutdown(wait=False)


def test_the_daily_job_creates_the_reminders_and_sends_the_emails(db):
    elevator = add_elevator(db, "01.05.0079")
    add_inspection(db, elevator, lisbon_today() + timedelta(days=45))
    sender = FakeSender()

    scheduler.daily_job(lambda: nullcontext(db), sender)

    assert len(reminders(db)) == 1
    assert [mail.to for mail in sender.sent] == ["dono@ex.pt"]


def test_the_retry_job_sends_the_emails_still_pending(db):
    elevator = add_elevator(db, "01.05.0079")
    add_inspection(db, elevator, lisbon_today() + timedelta(days=45))
    scheduler.daily_job(lambda: nullcontext(db), FakeSender(failing={"dono@ex.pt"}))
    sender = FakeSender()

    scheduler.retry_job(lambda: nullcontext(db), sender)

    assert len(sender.sent) == 1
    assert db.scalars(select(NoticeEmail.status)).one() == "sent"


def test_a_failing_job_is_logged_and_does_not_raise(caplog):
    def broken_session():
        raise RuntimeError("database down")

    with caplog.at_level(logging.ERROR, logger="api.reminders"):
        scheduler.daily_job(broken_session, FakeSender())

    assert "database down" in caplog.text


def test_the_backend_runs_the_scheduler_while_it_is_up(monkeypatch):
    from api.main import app

    monkeypatch.setattr(settings, "scheduler_enabled", True)
    with TestClient(app):
        running = app.state.scheduler
        assert running.running
    assert not running.running


def test_the_scheduler_can_be_turned_off(monkeypatch):
    from api.main import app

    monkeypatch.setattr(settings, "scheduler_enabled", False)
    app.state._state.pop("scheduler", None)
    with TestClient(app):
        assert not hasattr(app.state, "scheduler")


def test_the_command_runs_the_job_for_the_given_date(db):
    elevator = add_elevator(db, "01.05.0079")
    add_inspection(db, elevator, date(2026, 12, 12))
    sender = FakeSender()

    command.main(["2026-11-28"], lambda: nullcontext(db), sender)

    (notice,) = reminders(db)
    assert (notice.due_date, notice.days_before) == (date(2026, 12, 12), 30)
    assert "daqui a 14 dias" in notice.body
    # The date only picks the reminders: the notice is created, and its email sent, now.
    assert notice.created_at is not None
    assert notice.created_at.date() == lisbon_today()
    assert len(sender.sent) == 1


def test_the_command_does_not_expire_the_emails_still_being_retried(db):
    elevator = add_elevator(db, "01.05.0079")
    add_inspection(db, elevator, lisbon_today() + timedelta(days=45))
    scheduler.daily_job(lambda: nullcontext(db), FakeSender(failing={"dono@ex.pt"}))
    sender = FakeSender()

    in_ten_days = (lisbon_today() + timedelta(days=10)).isoformat()

    command.main([in_ten_days], lambda: nullcontext(db), sender)

    assert [mail.to for mail in sender.sent] == ["dono@ex.pt"]
    assert db.scalars(select(NoticeEmail.status)).all() == ["sent"]
