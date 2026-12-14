"""The SMTP sender, against a small SMTP server running in the test (ELEV-63)."""

import smtplib
import socket
import socketserver
import ssl
import threading
from collections.abc import Iterator
from email import message_from_bytes, policy
from typing import cast

import pytest

from api.reminders.mail import Mail
from api.reminders.smtp import SmtpSender


class FakeSmtpServer(socketserver.ThreadingTCPServer):
    """Accepts every recipient except `refused`, and keeps what it receives."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), FakeSmtpHandler)
        self.refused: set[str] = set()
        self.offers_auth = False
        self.drops_at: str | None = None  # Recipient at which the connection is lost
        self.connections = 0
        self.messages: list[tuple[str, str, bytes]] = []  # Sender, recipient, content


class FakeSmtpHandler(socketserver.StreamRequestHandler):
    @property
    def smtp(self) -> FakeSmtpServer:
        return cast(FakeSmtpServer, self.server)

    def reply(self, text: str) -> None:
        self.wfile.write(text.encode() + b"\r\n")

    def handle(self) -> None:
        self.smtp.connections += 1
        self.reply("220 fake")
        sender = recipient = ""
        content: list[bytes] = []
        in_data = False
        for raw in self.rfile:
            line = raw.rstrip(b"\r\n")
            if in_data:
                if line == b".":
                    in_data = False
                    self.smtp.messages.append((sender, recipient, b"\r\n".join(content)))
                    content = []
                    self.reply("250 queued")
                else:
                    content.append(line[1:] if line.startswith(b"..") else line)
                continue
            command = line.decode().upper()
            if command.startswith("EHLO") and self.smtp.offers_auth:
                self.reply("250-fake")
                self.reply("250 AUTH PLAIN")
            elif command.startswith(("EHLO", "HELO", "RSET", "NOOP")):
                self.reply("250 ok")
            elif command.startswith("MAIL FROM:"):
                sender = line.decode()[10:].strip("<> ")
                self.reply("250 ok")
            elif command.startswith("RCPT TO:"):
                recipient = line.decode()[8:].strip("<> ")
                if recipient == self.smtp.drops_at:
                    return
                self.reply("550 no such mailbox" if recipient in self.smtp.refused else "250 ok")
            elif command == "DATA":
                in_data = True
                self.reply("354 go ahead")
            elif command == "QUIT":
                self.reply("221 bye")
                return
            else:
                self.reply("502 not implemented")


@pytest.fixture
def smtp_server() -> Iterator[FakeSmtpServer]:
    server = FakeSmtpServer()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.shutdown()
    server.server_close()


def sender_for(server: FakeSmtpServer) -> SmtpSender:
    return SmtpSender(
        host="127.0.0.1",
        port=server.server_address[1],
        user=None,
        password=None,
        starttls=False,
        mail_from="naoresponder@cm-aveiro.pt",
    )


def test_sends_the_whole_batch_over_one_connection(smtp_server):
    mails = [Mail("a@ex.pt", "Assunto", "Corpo A"), Mail("b@ex.pt", "Assunto", "Corpo B")]

    errors = sender_for(smtp_server).send(mails)

    assert errors == [None, None]
    assert smtp_server.connections == 1
    assert [(s, r) for s, r, _ in smtp_server.messages] == [
        ("naoresponder@cm-aveiro.pt", "a@ex.pt"),
        ("naoresponder@cm-aveiro.pt", "b@ex.pt"),
    ]


def test_message_is_in_the_name_of_the_municipality_and_keeps_the_accents(smtp_server):
    mail = Mail("a@ex.pt", "Prazo da inspeção periódica do elevador", "Peça a inspeção à Câmara.")

    sender_for(smtp_server).send([mail])

    parsed = message_from_bytes(smtp_server.messages[0][2], policy=policy.default)
    assert parsed["From"].addresses[0].display_name == "Câmara Municipal de Aveiro"
    assert parsed["From"].addresses[0].addr_spec == "naoresponder@cm-aveiro.pt"
    assert parsed["To"] == "a@ex.pt"
    assert parsed["Subject"] == "Prazo da inspeção periódica do elevador"
    assert parsed.get_content_type() == "text/plain"
    assert parsed.get_content().strip() == "Peça a inspeção à Câmara."


def test_a_refused_recipient_fails_only_that_mail(smtp_server):
    smtp_server.refused = {"b@ex.pt"}
    mails = [Mail(to, "Assunto", "Corpo") for to in ("a@ex.pt", "b@ex.pt", "c@ex.pt")]

    errors = sender_for(smtp_server).send(mails)

    assert errors[0] is None
    assert "550" in (errors[1] or "")
    assert errors[2] is None
    assert [r for _, r, _ in smtp_server.messages] == ["a@ex.pt", "c@ex.pt"]


def test_a_connection_lost_midway_keeps_the_mails_already_sent(smtp_server):
    smtp_server.drops_at = "b@ex.pt"
    mails = [Mail(to, "Assunto", "Corpo") for to in ("a@ex.pt", "b@ex.pt", "c@ex.pt")]

    errors = sender_for(smtp_server).send(mails)

    # The first was delivered: reporting it as failed would send it again.
    assert errors[0] is None
    assert len(errors) == 3
    assert all("SMTPServerDisconnected" in (error or "") for error in errors[1:])


def test_a_mail_that_cannot_be_written_fails_only_that_mail(smtp_server):
    mails = [Mail(to, "Assunto", "Corpo") for to in ("a@ex.pt", "b@ex.pt\nBcc: x@ex.pt", "c@ex.pt")]

    errors = sender_for(smtp_server).send(mails)

    assert errors[0] is None
    assert "ValueError" in (errors[1] or "")
    assert errors[2] is None
    assert [r for _, r, _ in smtp_server.messages] == ["a@ex.pt", "c@ex.pt"]


def test_a_password_the_login_cannot_encode_fails_every_mail_without_raising(smtp_server):
    smtp_server.offers_auth = True
    sender = SmtpSender(
        "127.0.0.1", smtp_server.server_address[1], "cma", "palavra-passe-ç", False, "n@ex.pt"
    )

    errors = sender.send([Mail("a@ex.pt", "s", "b"), Mail("b@ex.pt", "s", "b")])

    assert len(errors) == 2
    assert all("UnicodeEncodeError" in (error or "") for error in errors)


def test_starttls_checks_the_certificate_of_the_server(monkeypatch):
    contexts = []

    class RecordingSmtp:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def starttls(self, *, context=None):
            contexts.append(context)

        def send_message(self, message):
            pass

    monkeypatch.setattr(smtplib, "SMTP", RecordingSmtp)
    sender = SmtpSender("relay.cm-aveiro.pt", 587, None, None, True, "n@cm-aveiro.pt")

    assert sender.send([Mail("a@ex.pt", "s", "b")]) == [None]
    (context,) = contexts
    assert isinstance(context, ssl.SSLContext)
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname


def test_when_the_server_is_down_every_mail_fails_without_raising():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]  # Free, and nobody listens on it once the socket closes.
    sender = SmtpSender("127.0.0.1", port, None, None, False, "naoresponder@cm-aveiro.pt")

    errors = sender.send([Mail("a@ex.pt", "s", "b"), Mail("b@ex.pt", "s", "b")])

    assert len(errors) == 2
    assert all(errors)


def test_nothing_to_send_opens_no_connection(smtp_server):
    assert sender_for(smtp_server).send([]) == []
    assert smtp_server.connections == 0
