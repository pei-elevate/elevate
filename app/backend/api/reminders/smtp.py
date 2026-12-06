import smtplib
import ssl
from collections.abc import Sequence
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from api.config import settings
from api.reminders.mail import Mail

SENDER_NAME = "Câmara Municipal de Aveiro"
TIMEOUT_SECONDS = 30


class SmtpSender:
    """Sends the mails over SMTP, all of a batch over one connection."""

    def __init__(
        self,
        host: str,
        port: int,
        user: str | None,
        password: str | None,
        starttls: bool,
        mail_from: str,
    ):
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self.starttls = starttls
        self.mail_from = mail_from

    @classmethod
    def from_settings(cls) -> SmtpSender:
        return cls(
            host=settings.smtp_host,
            port=settings.smtp_port,
            user=settings.smtp_user,
            password=settings.smtp_password,
            starttls=settings.smtp_starttls,
            mail_from=settings.mail_from,
        )

    def send(self, mails: Sequence[Mail]) -> list[str | None]:
        if not mails:
            return []
        errors: list[str | None] = []
        try:
            with smtplib.SMTP(self.host, self.port, timeout=TIMEOUT_SECONDS) as smtp:
                if self.starttls:
                    smtp.starttls(context=ssl.create_default_context(ssl.Purpose.SERVER_AUTH))
                if self.user:
                    smtp.login(self.user, self.password or "")
                errors.extend(self._send_one(smtp, m) for m in mails)
        # SMTPException is an OSError too. The ValueError is a UnicodeEncodeError from logging
        # in with a password that is not ASCII.
        except (OSError, ValueError) as error:
            # The connection or the login failed: the mails not sent yet fail with it.
            reason = f"{type(error).__name__}: {error}"
            errors.extend([reason] * (len(mails) - len(errors)))
        return errors

    def _send_one(self, smtp: smtplib.SMTP, mail: Mail) -> str | None:
        try:
            message = EmailMessage()
            message["From"] = f"{SENDER_NAME} <{self.mail_from}>"
            message["To"] = mail.to
            message["Subject"] = mail.subject
            message["Date"] = formatdate(localtime=True)
            message["Message-ID"] = make_msgid()
            message.set_content(mail.body)
            smtp.send_message(message)
        except (
            smtplib.SMTPRecipientsRefused,
            smtplib.SMTPSenderRefused,
            smtplib.SMTPDataError,
            ValueError,  # A header that cannot be written, e.g. an address with a line break
        ) as error:
            return f"{type(error).__name__}: {error}"
        return None
