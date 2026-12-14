"""The day after the owner's deadline to request the re-inspection of a failed inspection, whoever
is late is told, once (ELEV-76):

- case 3, requested but not corrected: the maintenance company (notice + email) and the owner
  (notice only);
- case 4, corrected but not requested: the owner (notice + email);
- case 5, neither: the maintenance company (notice + email) and the owner (one notice + email).
"""

from datetime import date, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from api.accounts.models import InspectionCompany, MaintenanceCompany, Owner
from api.elevators.models import Elevator, EquipmentType, RegistrationStatus
from api.inspections import followup
from api.inspections.models import (
    FailedInspectionStatus,
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)
from api.notices.models import EmailStatus, Notice, NoticeEmail, NoticeType
from api.reminders import service as reminders
from tests.test_inspection_reminders import FakeSender

TODAY = date(2026, 12, 28)
NOW = datetime(2026, 12, 28, 9, 0)
YESTERDAY = date(2026, 12, 27)

OWNER_EMAIL = "pega@ex.pt"
MAINTENANCE_EMAIL = "geral@elevar.pt"


@pytest.fixture
def inspector(db: Session) -> InspectionCompany:
    company = InspectionCompany(name="Inspeave, Lda.", contract_start=date(2026, 1, 1))
    db.add(company)
    db.flush()
    return company


def failure(
    db: Session,
    inspector: InspectionCompany,
    reference: str,
    *,
    deadline: date = YESTERDAY,
    corrected: bool = False,
    requested: bool = False,
    maintenance_email: str | None = MAINTENANCE_EMAIL,
    owner_email: str = OWNER_EMAIL,
) -> Inspection:
    owner = Owner(name="Condomínio da Pega", nif=f"9{reference[-4:]}0000", email=owner_email)
    maintenance = MaintenanceCompany(name="Elevar, Lda.", email=maintenance_email)
    db.add_all([owner, maintenance])
    db.flush()
    elevator = Elevator(
        internal_reference=reference,
        owner_id=owner.id,
        maintenance_company_id=maintenance.id,
        address="Rua da Pega 14",
        postal_code="3810-000",
        parish="Esgueira",
        service_date=date(2015, 1, 1),
        registration_status=RegistrationStatus.APPROVED,
    )
    db.add(elevator)
    db.flush()

    def request(number: str, type_: RequestType, status: RequestStatus, **fields):
        made = InspectionRequest(
            process_number=number,
            elevator_id=elevator.id,
            inspection_company_id=inspector.id,
            type=type_,
            equipment_type=EquipmentType.ELEVATOR,
            status=status,
            submitted_at=datetime(2026, 11, 1),
            **fields,
        )
        db.add(made)
        db.flush()
        return made

    done = request(f"2026/{reference[-4:]}", RequestType.PERIODIC, RequestStatus.COMPLETED)
    inspection = Inspection(
        request_id=done.id,
        performed_date=date(2026, 11, 27),
        result=InspectionResult.FAILED,
        correction_deadline=deadline,
        nonconformities="Iluminação da cabina insuficiente.",
        failed_status=FailedInspectionStatus.RESOLVED
        if corrected
        else FailedInspectionStatus.ACTION_REQUIRED,
        correction_notes="Reparado." if corrected else None,
        resolved_at=datetime(2026, 12, 20, 10, 0) if corrected else None,
        report_file=f"{reference[-4:]}.pdf",
    )
    db.add(inspection)
    db.flush()
    if requested:
        request(
            f"2027/{reference[-4:]}",
            RequestType.REINSPECTION,
            RequestStatus.AWAITING_SCHEDULING,
            original_inspection_id=inspection.id,
        )
    return inspection


def notices_of(db: Session, inspection: Inspection) -> dict[NoticeType, Notice]:
    elevator_id = db.get(InspectionRequest, inspection.request_id).elevator_id
    rows = db.scalars(select(Notice).where(Notice.elevator_id == elevator_id)).all()
    return {n.type: n for n in rows}


def emails_of(db: Session, notice: Notice) -> list[str]:
    query = select(NoticeEmail.to_address).where(NoticeEmail.notice_id == notice.id)
    return list(db.scalars(query))


def test_case_3_requested_but_not_corrected(db: Session, inspector: InspectionCompany):
    inspection = failure(db, inspector, "01.05.0301", requested=True)

    followup.create_followups(db, TODAY, NOW)

    notices = notices_of(db, inspection)
    maintenance = notices[NoticeType.CORRECTION_OVERDUE]
    assert maintenance.recipients == f"Elevar, Lda. <{MAINTENANCE_EMAIL}>"
    assert maintenance.due_date == YESTERDAY
    assert maintenance.sent_by is None
    assert maintenance.created_at == NOW
    assert "27/12/2026" in maintenance.body
    assert "na inspeção de 27/11/2026" in maintenance.body
    assert "Iluminação da cabina insuficiente." in maintenance.body
    assert "01.05.0301" in maintenance.body
    # Only what the maintenance company has to do: nothing about the owner's request.
    assert "reinspeção" not in maintenance.body
    assert "Solicitamos que proceda, com a maior brevidade" in maintenance.body
    assert emails_of(db, maintenance) == [MAINTENANCE_EMAIL]
    owner = notices[NoticeType.REINSPECTION_DEADLINE]
    assert owner.recipients == f"Condomínio da Pega <{OWNER_EMAIL}>"
    assert "a empresa de manutenção Elevar, Lda. ainda não confirmou a correção" in owner.body
    assert "na inspeção de 27/11/2026" in owner.body
    assert "aguarda essa confirmação" in owner.body
    # The owner requested in time: the subject does not say their deadline ended.
    assert owner.subject == "Reinspeção a aguardar a correção da empresa de manutenção"
    assert emails_of(db, owner) == []  # Case 3: the owner did their part, a notice is enough.


def test_case_4_corrected_but_not_requested(db: Session, inspector: InspectionCompany):
    inspection = failure(db, inspector, "01.05.0302", corrected=True)

    followup.create_followups(db, TODAY, NOW)

    notices = notices_of(db, inspection)
    assert NoticeType.CORRECTION_OVERDUE not in notices
    owner = notices[NoticeType.REINSPECTION_DEADLINE]
    assert "terminou a 27/12/2026 o prazo para o pedido de reinspeção" in owner.body
    assert "reprovado na inspeção de 27/11/2026" in owner.body
    assert "com a maior brevidade" in owner.body
    assert "manutenção" not in owner.body
    assert owner.subject == "Prazo para pedir a reinspeção terminado"
    assert emails_of(db, owner) == [OWNER_EMAIL]


def test_case_5_neither(db: Session, inspector: InspectionCompany):
    inspection = failure(db, inspector, "01.05.0303")

    followup.create_followups(db, TODAY, NOW)

    notices = notices_of(db, inspection)
    maintenance = notices[NoticeType.CORRECTION_OVERDUE]
    assert "reinspeção" not in maintenance.body
    assert emails_of(db, maintenance) == [MAINTENANCE_EMAIL]
    # Each one is told only what is late on their side: nothing about the other.
    owner = notices[NoticeType.REINSPECTION_DEADLINE]
    assert "terminou a 27/12/2026 o prazo para o pedido de reinspeção" in owner.body
    assert "manutenção" not in owner.body
    assert emails_of(db, owner) == [OWNER_EMAIL]


def test_corrected_and_requested_tells_nobody(db: Session, inspector: InspectionCompany):
    inspection = failure(db, inspector, "01.05.0304", corrected=True, requested=True)

    assert followup.create_followups(db, TODAY, NOW) == []
    assert notices_of(db, inspection) == {}


@pytest.mark.parametrize(
    ("deadline", "told"),
    [
        (date(2026, 12, 28), False),  # today: the owner still has the whole day
        (date(2026, 12, 27), True),  # yesterday
        (date(2026, 12, 21), True),  # 7 days ago: still caught up after a stop
        (date(2026, 12, 20), False),  # 8 days ago: too old to tell now
    ],
    ids=["today", "yesterday", "7 days ago", "8 days ago"],
)
def test_only_the_deadlines_of_the_last_7_days(
    db: Session, inspector: InspectionCompany, deadline: date, told: bool
):
    inspection = failure(db, inspector, "01.05.0305", deadline=deadline)

    followup.create_followups(db, TODAY, NOW)

    assert bool(notices_of(db, inspection)) is told


def test_running_again_tells_nobody_twice(db: Session, inspector: InspectionCompany):
    inspection = failure(db, inspector, "01.05.0306")

    assert len(followup.create_followups(db, TODAY, NOW)) == 2
    # The next day the same deadline is still in the window: nothing new.
    assert followup.create_followups(db, date(2026, 12, 29), datetime(2026, 12, 29, 9, 0)) == []
    assert len(notices_of(db, inspection)) == 2


def test_a_maintenance_company_without_email_gets_the_notice_only(
    db: Session, inspector: InspectionCompany, caplog: pytest.LogCaptureFixture
):
    inspection = failure(db, inspector, "01.05.0307", requested=True, maintenance_email=None)

    followup.create_followups(db, TODAY, NOW)

    maintenance = notices_of(db, inspection)[NoticeType.CORRECTION_OVERDUE]
    assert maintenance.recipients == "Elevar, Lda."
    assert emails_of(db, maintenance) == []
    assert "no email" in caplog.text


def test_the_daily_job_sends_the_follow_ups_once(db: Session, inspector: InspectionCompany):
    # The first one is already dealt with; each of the others is still told.
    failure(db, inspector, "01.05.0307", corrected=True, requested=True)
    failure(db, inspector, "01.05.0308")
    failure(db, inspector, "01.05.0309", corrected=True, owner_email="viseu@ex.pt")
    sender = FakeSender()

    reminders.run_daily(db, sender, TODAY, NOW)
    reminders.run_daily(db, sender, TODAY, NOW)

    sent = sorted((m.to, m.subject) for m in sender.sent)
    assert sent == [
        (MAINTENANCE_EMAIL, "Correção da inspeção reprovada em atraso"),
        (OWNER_EMAIL, "Prazo para pedir a reinspeção terminado"),
        ("viseu@ex.pt", "Prazo para pedir a reinspeção terminado"),
    ]
    statuses = set(db.scalars(select(NoticeEmail.status)))
    assert statuses == {EmailStatus.SENT}


@pytest.mark.parametrize(("days", "told"), [(7, True), (3, False)], ids=["7 days", "3 days"])
def test_the_catch_up_window_is_a_setting(
    db: Session,
    inspector: InspectionCompany,
    monkeypatch: pytest.MonkeyPatch,
    days: int,
    told: bool,
):
    """NOTICE_CATCH_UP_DAYS (7 by default) can be changed per municipality (ELEV-89)."""
    from api.config import settings

    monkeypatch.setattr(settings, "notice_catch_up_days", days)
    inspection = failure(db, inspector, "01.05.0309", deadline=date(2026, 12, 23))  # 5 days ago

    followup.create_followups(db, TODAY, NOW)

    assert bool(notices_of(db, inspection)) is told
