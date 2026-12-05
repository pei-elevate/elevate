"""Automatic reminders of the inspection deadline, by email and in the app (ELEV-63)."""

import logging
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from itertools import count

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner
from api.elevators.models import Elevator, ElevatorStatus, EquipmentType, RegistrationStatus
from api.inspections.models import (
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)
from api.notices.models import Notice, NoticeEmail, NoticeType
from api.reminders import message, service
from api.reminders.mail import Mail

TODAY = date(2026, 11, 28)
NOW = datetime(2026, 11, 28, 9, 0)
PROCESS_NUMBERS = count(1)


def add_elevator(db: Session, reference: str, **fields) -> Elevator:
    owner = Owner(name=f"Condomínio {reference}", nif=f"5{reference[-4:]}0000", email="dono@ex.pt")
    maintenance = MaintenanceCompany(name=f"Manutenção {reference}", email="manutencao@ex.pt")
    db.add_all([owner, maintenance])
    db.flush()
    elevator = Elevator(
        **{
            "internal_reference": reference,
            "owner_id": owner.id,
            "maintenance_company_id": maintenance.id,
            "address": "Rua de Viseu 12",
            "postal_code": "3810-000",
            "parish": "Glória e Vera Cruz",
            "service_date": date(2015, 1, 1),
            "registration_status": RegistrationStatus.APPROVED,
            **fields,
        }
    )
    db.add(elevator)
    db.flush()
    return elevator


def add_inspection(
    db: Session,
    elevator: Elevator,
    valid_until: date | None,
    *,
    performed: date = date(2025, 12, 1),
    result: InspectionResult = InspectionResult.APPROVED,
) -> Inspection:
    company = db.scalar(select(InspectionCompany)) or InspectionCompany(
        name="Inspeave, Lda.", contract_start=date(2025, 1, 1)
    )
    db.add(company)
    db.flush()
    request = InspectionRequest(
        process_number=f"2026/{next(PROCESS_NUMBERS):04d}",
        elevator_id=elevator.id,
        inspection_company_id=company.id,
        type=RequestType.PERIODIC,
        equipment_type=EquipmentType.ELEVATOR,
        status=RequestStatus.COMPLETED,
        submitted_at=datetime(2025, 11, 1),
    )
    db.add(request)
    db.flush()
    inspection = Inspection(
        request_id=request.id,
        performed_date=performed,
        result=result,
        valid_until=valid_until,
        report_file="relatorio.pdf",
    )
    db.add(inspection)
    db.flush()
    return inspection


def due_in(days: int) -> date:
    return TODAY + timedelta(days=days)


def reminders(db: Session) -> list[Notice]:
    query = select(Notice).where(Notice.type == NoticeType.INSPECTION_DUE).order_by(Notice.id)
    return list(db.scalars(query))


def thresholds(db: Session) -> list[int | None]:
    return [notice.days_before for notice in reminders(db)]


@pytest.fixture
def elevator(db: Session) -> Elevator:
    return add_elevator(db, "01.05.0079")


@pytest.mark.parametrize(
    ("days_left", "expected"),
    [
        (61, []),
        (60, [60]),
        (59, [60]),  # Recovery: the backend was down on day 60.
        (45, [60]),
        (31, [60]),
        (30, [30]),
        (20, [30]),  # Recovery: only the 30-day reminder is still useful.
        (0, [30]),
        (-1, []),  # Overdue deadlines get no reminder.
    ],
)
def test_first_run_sends_the_reminder_the_days_left_call_for(db, elevator, days_left, expected):
    add_inspection(db, elevator, due_in(days_left))

    service.create_reminders(db, TODAY, NOW)

    assert thresholds(db) == expected


def test_one_reminder_at_each_threshold_as_the_deadline_gets_closer(db, elevator):
    add_inspection(db, elevator, due_in(60))
    service.create_reminders(db, TODAY, NOW)

    for days_left in (59, 45, 31):
        service.create_reminders(db, due_in(60 - days_left), NOW)
    assert thresholds(db) == [60]

    service.create_reminders(db, due_in(30), NOW)
    assert thresholds(db) == [60, 30]


def test_running_twice_does_not_repeat_the_reminder(db, elevator):
    add_inspection(db, elevator, due_in(60))

    first = service.create_reminders(db, TODAY, NOW)
    second = service.create_reminders(db, TODAY, NOW)

    assert len(first) == 1
    assert second == []
    assert thresholds(db) == [60]


def test_reminder_is_a_notice_and_a_pending_email_to_the_owner_only(db, elevator):
    add_inspection(db, elevator, due_in(45))

    (notice,) = service.create_reminders(db, TODAY, NOW)

    assert notice.elevator_id == elevator.id
    assert notice.due_date == due_in(45)
    assert notice.days_before == 60
    assert notice.sent_by is None
    assert notice.created_at == NOW
    assert notice.recipients == "Condomínio 01.05.0079 <dono@ex.pt>"
    (email,) = db.scalars(select(NoticeEmail)).all()
    assert (email.notice_id, email.to_address) == (notice.id, "dono@ex.pt")
    assert (email.status, email.attempts) == ("pending", 0)


@pytest.mark.parametrize(
    "fields",
    [
        {"status": ElevatorStatus.INACTIVE},
        {"status": ElevatorStatus.SEALED},
        {"registration_status": RegistrationStatus.PENDING_APPROVAL},
        {"registration_status": RegistrationStatus.REJECTED},
    ],
)
def test_elevators_that_are_not_active_and_approved_get_no_reminder(db, fields):
    elevator = add_elevator(db, "01.05.0001", **fields)
    add_inspection(db, elevator, due_in(45))

    assert service.create_reminders(db, TODAY, NOW) == []


def test_elevator_without_inspection_gets_no_reminder(db, elevator):
    assert service.create_reminders(db, TODAY, NOW) == []


def test_failed_last_inspection_gets_no_reminder_even_if_an_older_one_is_in_the_window(
    db, elevator
):
    add_inspection(db, elevator, due_in(45), performed=date(2025, 12, 1))
    add_inspection(db, elevator, None, performed=date(2026, 6, 1), result=InspectionResult.FAILED)

    assert service.create_reminders(db, TODAY, NOW) == []


def test_only_the_last_inspection_counts(db, elevator):
    add_inspection(db, elevator, due_in(45), performed=date(2025, 12, 1))
    add_inspection(db, elevator, due_in(400), performed=date(2026, 6, 1))

    assert service.create_reminders(db, TODAY, NOW) == []


def test_on_the_same_day_the_inspection_with_the_highest_id_is_the_last(db, elevator):
    add_inspection(db, elevator, due_in(45), performed=date(2026, 6, 1))
    add_inspection(db, elevator, due_in(400), performed=date(2026, 6, 1))

    assert service.create_reminders(db, TODAY, NOW) == []


def test_a_new_deadline_gets_its_own_pair_of_reminders(db, elevator):
    add_inspection(db, elevator, due_in(45), performed=date(2025, 12, 1))
    service.create_reminders(db, TODAY, NOW)

    add_inspection(db, elevator, due_in(45 + 365), performed=date(2026, 11, 20))
    assert service.create_reminders(db, TODAY, NOW) == []
    service.create_reminders(db, due_in(365), NOW)

    assert [(n.due_date, n.days_before) for n in reminders(db)] == [
        (due_in(45), 60),
        (due_in(45 + 365), 60),
    ]


def test_each_elevator_gets_its_own_reminder(db, elevator):
    other = add_elevator(db, "01.05.0154")
    add_inspection(db, elevator, due_in(45))
    add_inspection(db, other, due_in(10))

    service.create_reminders(db, TODAY, NOW)

    assert sorted((n.elevator_id, n.days_before) for n in reminders(db)) == sorted(
        [(elevator.id, 60), (other.id, 30)]
    )


def test_notice_and_email_text(db, elevator):
    add_inspection(db, elevator, due_in(45))

    (notice,) = service.create_reminders(db, TODAY, NOW)

    assert notice.subject == "Prazo da inspeção periódica do elevador"
    assert notice.body == (
        "A inspeção periódica do elevador abaixo tem de ser feita até 12/01/2027, "
        "daqui a 45 dias.\n\n"
        "Elevador: 01.05.0079\n"
        "Morada: Rua de Viseu 12, 3810-000 Glória e Vera Cruz\n"
        "Prazo da inspeção: 12/01/2027\n\n"
        "Como proprietário do elevador, é responsável por pedir a inspeção. Peça-a à Câmara "
        "Municipal de Aveiro antes do fim do prazo, de forma a evitar coimas.\n\n"
        "Se já pediu a inspeção, ignore esta mensagem."
    )
    assert message.email_body(notice.body) == (
        f"Exmo.(a) Senhor(a),\n\n{notice.body}\n\n"
        "Esta mensagem foi enviada automaticamente. Não responda a este email.\n\n"
        "Câmara Municipal de Aveiro"
    )


def test_text_names_the_building_when_there_is_one(db):
    elevator = add_elevator(db, "01.05.0002", building="Bloco B")
    add_inspection(db, elevator, due_in(45))

    (notice,) = service.create_reminders(db, TODAY, NOW)

    assert "Morada: Rua de Viseu 12, 3810-000 Glória e Vera Cruz, Bloco B\n" in notice.body


@pytest.mark.parametrize(
    ("days_left", "expected"),
    [(1, "até 29/11/2026, daqui a 1 dia."), (0, "até 28/11/2026, ou seja, hoje.")],
)
def test_text_after_an_outage_says_the_days_that_are_left(db, elevator, days_left, expected):
    add_inspection(db, elevator, due_in(days_left))

    (notice,) = service.create_reminders(db, TODAY, NOW)

    assert expected in notice.body


class FakeSender:
    """Keeps the messages instead of sending them. Fails for the addresses in `failing`."""

    def __init__(self, failing: set[str] | None = None):
        self.failing = failing or set()
        self.calls: list[list[Mail]] = []

    def send(self, mails: Sequence[Mail]) -> list[str | None]:
        self.calls.append(list(mails))
        return ["550 mailbox unavailable" if mail.to in self.failing else None for mail in mails]

    @property
    def sent(self) -> list[Mail]:
        return [mail for call in self.calls for mail in call if mail.to not in self.failing]


def emails(db: Session) -> list[NoticeEmail]:
    return list(db.scalars(select(NoticeEmail).order_by(NoticeEmail.id)))


def test_daily_run_creates_the_reminders_and_sends_their_emails_in_one_batch(db, elevator):
    other = add_elevator(db, "01.05.0154")
    add_inspection(db, elevator, due_in(45))
    add_inspection(db, other, due_in(10))
    sender = FakeSender()

    service.run_daily(db, sender, TODAY, NOW)

    assert len(sender.calls) == 1
    assert [(mail.to, mail.subject) for mail in sender.calls[0]] == [
        ("dono@ex.pt", "Prazo da inspeção periódica do elevador")
    ] * 2
    first_notice = reminders(db)[0]
    assert sender.calls[0][0].body == message.email_body(first_notice.body)
    assert [(e.status, e.attempts, e.sent_at) for e in emails(db)] == [("sent", 1, NOW)] * 2


def test_daily_run_does_not_send_an_email_twice(db, elevator):
    add_inspection(db, elevator, due_in(45))
    sender = FakeSender()

    service.run_daily(db, sender, TODAY, NOW)
    service.run_daily(db, sender, TODAY, NOW + timedelta(hours=3))

    assert len(sender.sent) == 1


def test_a_failed_email_stays_pending_and_the_notice_is_kept(db, elevator):
    add_inspection(db, elevator, due_in(45))
    sender = FakeSender(failing={"dono@ex.pt"})

    service.run_daily(db, sender, TODAY, NOW)

    assert thresholds(db) == [60]
    (email,) = emails(db)
    assert (email.status, email.attempts, email.sent_at) == ("pending", 1, None)
    assert email.last_error == "550 mailbox unavailable"


def test_the_hourly_run_tries_a_pending_email_again(db, elevator):
    add_inspection(db, elevator, due_in(45))
    service.run_daily(db, FakeSender(failing={"dono@ex.pt"}), TODAY, NOW)
    sender = FakeSender()

    service.send_pending_emails(db, sender, NOW + timedelta(hours=1))

    assert [mail.to for mail in sender.sent] == ["dono@ex.pt"]
    (email,) = emails(db)
    assert (email.status, email.attempts) == ("sent", 2)
    assert email.sent_at == NOW + timedelta(hours=1)


def test_one_failing_email_does_not_stop_the_others(db, elevator):
    other = add_elevator(db, "01.05.0154")
    other.owner.email = "outro@ex.pt"
    add_inspection(db, elevator, due_in(45))
    add_inspection(db, other, due_in(45))

    service.run_daily(db, FakeSender(failing={"dono@ex.pt"}), TODAY, NOW)

    assert {e.to_address: e.status for e in emails(db)} == {
        "dono@ex.pt": "pending",
        "outro@ex.pt": "sent",
    }


def test_a_pending_email_is_still_tried_just_before_three_days(db, elevator):
    add_inspection(db, elevator, due_in(45))
    service.run_daily(db, FakeSender(failing={"dono@ex.pt"}), TODAY, NOW)
    sender = FakeSender(failing={"dono@ex.pt"})

    service.send_pending_emails(db, sender, NOW + timedelta(days=3) - timedelta(minutes=1))

    assert len(sender.calls) == 1
    assert emails(db)[0].status == "pending"


def test_after_three_days_a_pending_email_fails_and_is_logged(db, elevator, caplog):
    add_inspection(db, elevator, due_in(45))
    service.run_daily(db, FakeSender(failing={"dono@ex.pt"}), TODAY, NOW)
    sender = FakeSender()

    with caplog.at_level(logging.ERROR, logger="api.reminders"):
        service.send_pending_emails(db, sender, NOW + timedelta(days=3))

    assert sender.calls == []
    (email,) = emails(db)
    assert (email.status, email.attempts) == ("failed", 1)
    assert "dono@ex.pt" in caplog.text
    assert "550 mailbox unavailable" in caplog.text


def test_the_seed_reminders_count_so_the_job_does_not_repeat_them(db, tmp_path, monkeypatch):
    from api.inspections import reports
    from api.seed import seed

    monkeypatch.setattr(reports.settings, "reports_dir", tmp_path)
    seed(db)
    sample = {n.elevator_id: n for n in reminders(db)}
    assert len(sample) == 2
    assert {(n.due_date, n.days_before) for n in sample.values()} == {
        (date(2026, 12, 12), 60),
        (date(2026, 6, 20), 60),
    }
    for n in sample.values():
        owner = db.get(Elevator, n.elevator_id).owner
        assert n.recipients == f"{owner.name} <{owner.email}>"
    assert all(n.subject == message.SUBJECT for n in sample.values())

    # On 28/11/2026 only the 30-day reminder of 01.05.0079 is new, and the overdue 01.05.0154
    # gets none. Not a second 60-day reminder either.
    created = service.create_reminders(db, TODAY, NOW)

    assert [
        (db.get(Elevator, n.elevator_id).internal_reference, n.days_before) for n in created
    ] == [("01.05.0079", 30)]
