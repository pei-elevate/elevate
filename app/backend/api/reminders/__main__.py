"""Runs the reminders by hand, e.g. for the demo:

    docker compose exec backend python -m api.reminders [YYYY-MM-DD]

With a date, the job runs as if it were that day. Without one, as today in Lisbon.
"""

import argparse
import logging
from collections.abc import Sequence
from datetime import date, datetime

from api.database import SessionLocal
from api.reminders import service
from api.reminders.mail import EmailSender
from api.reminders.scheduler import SessionFactory, local_now
from api.reminders.smtp import SmtpSender


def main(
    argv: Sequence[str] | None = None,
    session_factory: SessionFactory = SessionLocal,
    sender: EmailSender | None = None,
) -> None:
    parser = argparse.ArgumentParser(prog="python -m api.reminders", description=__doc__)
    parser.add_argument("day", nargs="?", type=date.fromisoformat, help="date, as YYYY-MM-DD")
    args = parser.parse_args(argv)

    now = local_now()
    if args.day is not None:
        now = datetime.combine(args.day, now.time())

    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(name)s - %(message)s")
    with session_factory() as db:
        service.run_daily(db, sender or SmtpSender.from_settings(), now)


if __name__ == "__main__":
    main()
