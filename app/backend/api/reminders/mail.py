"""Sending email. The reminders only know EmailSender; SmtpSender is the production one and the
tests use a fake that keeps the messages."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class Mail:
    to: str
    subject: str
    body: str


class EmailSender(Protocol):
    def send(self, mails: Sequence[Mail]) -> list[str | None]:
        """Sends the mails and returns, for each one, None if it was sent or the reason it was
        not. It does not raise: a failure is an answer, so one bad mail cannot stop the rest."""
        ...
