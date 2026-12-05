"""Runs the reminders by hand, e.g. for the demo:

    docker compose exec backend python -m api.reminders [YYYY-MM-DD]

With a date, the job creates the reminders as if it were that day. Without one, those of today
in Lisbon. Either way the notices are created, and the emails sent, now.
"""

import argparse
import logging
from collections.abc import Sequence
from datetime import date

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
    today = args.day if args.day is not None else now.date()

    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(name)s - %(message)s")
    with session_factory() as db:
        service.run_daily(db, sender or SmtpSender.from_settings(), today, now)


if __name__ == "__main__":
    main()
