"""The alert to the owner of a permit whose elevators are still missing registration (ELEV-66)."""

from collections.abc import Sequence
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import Owner, User, UserRole
from api.config import settings
from api.elevators.models import RegistrationStatus
from api.notices.models import EmailStatus, Notice, NoticeEmail, NoticeType
from api.permits import alert_message, service
from api.reminders import service as reminders_service
from api.reminders.mail import Mail
from tests.test_permits import add_linked_elevator, add_notice, add_permit

TODAY = date(2026, 10, 11)  # permit_date (2026-09-11) + the default 30 days
NOW = datetime(2026, 10, 11, 9, 0)


def test_alert_text(db: Session):
    permit = add_permit(db, "097/2026", num_elevators=2)
    assert alert_message.SUBJECT == "Elevador sem registo no Elevate"
    assert alert_message.notice_body(permit, missing=1) == (
        "O alvará de utilização n.º 097/2026, de 11/09/2026, prevê 2 elevadores em Rua de "
        "Viseu 30, 3810-000 Glória e Vera Cruz. Ainda falta registar 1 elevador no Elevate, a "
        "plataforma da Câmara Municipal de Aveiro para a gestão de elevadores.\n\n"
        "O registo é feito pela empresa de manutenção do elevador. Como proprietário, peça-lhe "
        "que o faça o quanto antes: sem registo, a Câmara não consegue acompanhar as inspeções "
        "periódicas obrigatórias do elevador.\n\n"
        "Um elevador em funcionamento sem registo pode dar lugar a coima e à selagem do "
        "elevador, que fica impedido de funcionar até a situação ser regularizada.\n\n"
        "Se a empresa de manutenção já submeteu o registo, ignore esta mensagem."
    )


def test_alert_text_singular_and_plural(db: Session):
    one = add_permit(db, "097/2026", num_elevators=1)
    assert "prevê 1 elevador em" in alert_message.notice_body(one, missing=1)
    assert "falta registar 1 elevador no" in alert_message.notice_body(one, missing=1)
    three = add_permit(db, "098/2026", num_elevators=3)
    assert "falta registar 3 elevadores no" in alert_message.notice_body(three, missing=3)


def test_first_automatic_alert_on_day_n(db: Session):
    permit = add_permit(db, "097/2026")
    assert service.create_automatic_alerts(db, TODAY - timedelta(days=1), NOW) == []
    (notice,) = service.create_automatic_alerts(db, TODAY, NOW)
    assert (notice.permit_id, notice.sent_by, notice.type) == (
        permit.id,
        None,
        NoticeType.MISSING_REGISTRATION,
    )
    assert db.scalars(select(NoticeEmail)).one().to_address == "a@ex.pt"


def test_a_late_job_still_sends_the_first_alert(db: Session):
    permit = add_permit(db, "097/2026")
    (notice,) = service.create_automatic_alerts(
        db, TODAY + timedelta(days=40), NOW + timedelta(days=40)
    )
    assert notice.permit_id == permit.id


def test_no_automatic_re_alert(db: Session):
    add_permit(db, "097/2026")
    service.create_automatic_alerts(db, TODAY, NOW)
    assert (
        service.create_automatic_alerts(db, TODAY + timedelta(days=15), NOW + timedelta(days=15))
        == []
    )


def test_no_automatic_alert_after_a_manual_one(db: Session):
    permit = add_permit(db, "097/2026")
    manager = User(
        external_id="seed-municipal-manager",
        name="Manager",
        email="manager@ex.pt",
        role=UserRole.MUNICIPAL_MANAGER,
    )
    db.add(manager)
    db.flush()
    add_notice(
        db,
        permit,
        NoticeType.MISSING_REGISTRATION,
        NOW - timedelta(days=5),
        sent_by=manager.id,
    )
    assert service.create_automatic_alerts(db, TODAY, NOW) == []


def test_running_the_job_twice_creates_one_alert(db: Session):
    add_permit(db, "097/2026")
    service.create_automatic_alerts(db, TODAY, NOW)
    assert service.create_automatic_alerts(db, TODAY, NOW + timedelta(hours=1)) == []
    assert len(db.scalars(select(Notice)).all()) == 1


def test_only_permits_with_missing_elevators_get_the_automatic_alert(db: Session):
    pending = add_permit(db, "097/2026")
    add_linked_elevator(db, pending, RegistrationStatus.PENDING_APPROVAL)
    registered = add_permit(db, "098/2026")
    add_linked_elevator(db, registered, RegistrationStatus.APPROVED)
    unregistered = add_permit(db, "099/2026")
    rejected = add_permit(db, "100/2026")
    add_linked_elevator(db, rejected, RegistrationStatus.REJECTED)
    for permit, email in [(unregistered, "unregistered@ex.pt"), (rejected, "rejected@ex.pt")]:
        db.get_one(Owner, permit.owner_id).email = email
    db.flush()

    service.create_automatic_alerts(db, TODAY, NOW)

    sent = db.execute(
        select(Notice.permit_id, NoticeEmail.to_address)
        .join(NoticeEmail, NoticeEmail.notice_id == Notice.id)
        .order_by(Notice.permit_id)
    )
    assert [tuple(row) for row in sent] == [
        (unregistered.id, "unregistered@ex.pt"),
        (rejected.id, "rejected@ex.pt"),
    ]


def test_first_alert_days_come_from_the_settings(db: Session, monkeypatch):
    monkeypatch.setattr(settings, "missing_registration_first_alert_days", 0)
    permit = add_permit(db, "097/2026")
    (notice,) = service.create_automatic_alerts(db, permit.permit_date, NOW)
    assert notice.permit_id == permit.id


class FakeSender:
    """Keeps the messages instead of sending them."""

    def __init__(self) -> None:
        self.calls: list[list[Mail]] = []

    def send(self, mails: Sequence[Mail]) -> list[str | None]:
        self.calls.append(list(mails))
        return [None] * len(mails)

    @property
    def sent(self) -> list[Mail]:
        return [mail for call in self.calls for mail in call]


def test_daily_run_sends_the_automatic_alert(db: Session):
    add_permit(db, "097/2026")
    sender = FakeSender()
    reminders_service.run_daily(db, sender, TODAY, NOW)
    [mail] = sender.sent
    assert (mail.to, mail.subject) == ("a@ex.pt", "Elevador sem registo no Elevate")
    assert mail.body.startswith("Exmo.(a) Senhor(a),\n\nO alvará de utilização n.º 097/2026")
    assert db.scalars(select(NoticeEmail)).one().status == EmailStatus.SENT
