"""Sample data for development, taken from the frontend prototype mocks.

Run it by hand, with the stack up:

    docker compose exec backend python -m api.seed

It empties every table first, so it can be run again without duplicating rows.
Never run it against real data: it is meant for development and tests only.
NIFs, emails, postal codes and dates missing from the mocks are made up.
"""

from datetime import date, datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from api.accounts.models import (
    InspectionCompany,
    MaintenanceCompany,
    Owner,
    OwnerType,
    User,
    UserRole,
)
from api.database import Base, SessionLocal
from api.elevators.models import Elevator, EquipmentType, ReferenceCounter, RegistrationStatus
from api.inspections import reports
from api.inspections.models import (
    FailedInspectionStatus,
    Inspection,
    InspectionRequest,
    InspectionResult,
    RequestStatus,
    RequestType,
)
from api.inspections.service import correction_deadline
from api.notices.models import Notice, NoticeType
from api.permits.models import Permit
from api.reminders import message as reminder_message

POSTAL_CODE = "3810-000"

# (reference, owner, address, parish, maintenance company), as in elevators/mocks.ts.
ELEVATORS = [
    ("01.05.0079", "Condomínio Edifício Ria", "Rua de Viseu 12", "Glória e Vera Cruz", "Elevar"),
    ("01.05.0112", "Condomínio Edifício Ria", "Rua de Viseu 14", "Glória e Vera Cruz", "Elevar"),
    (
        "01.05.0154",
        "Condomínio Edifício Ria",
        "Av. Dr. Lourenço Peixinho 85",
        "Glória e Vera Cruz",
        "Elevar",
    ),
    ("01.05.0203", "Condomínio Mendonça 5", "Rua João Mendonça 5", "Glória e Vera Cruz", "Elevar"),
    (
        "01.05.0231",
        "Condomínio Von Haff 40",
        "Rua Eng. Von Haff 40",
        "Glória e Vera Cruz",
        "Elevar",
    ),
    ("01.05.0247", "Condomínio Beringela", "Rua Direita 64", "Esgueira", "Ascende"),
    ("01.05.0263", "Condomínio das Neves", "Rua Dr. Manuel das Neves 21", "Esgueira", "Elevar"),
    ("01.05.0285", "Condomínio da Pega", "Rua da Pega 14", "Esgueira", "Elevar"),
]


def clear(db: Session) -> None:
    """Empty every table and restart the ids at 1."""
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    db.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))


def seed(db: Session) -> None:
    clear(db)

    # Companies
    elevar = MaintenanceCompany(
        name="Elevar, Lda.", nif="509000001", email="geral@elevar.exemplo.pt", phone="234000001"
    )
    ascende = MaintenanceCompany(
        name="Ascende, Lda.", nif="509000002", email="geral@ascende.exemplo.pt", phone="234000002"
    )
    inspeave = InspectionCompany(
        name="Inspeave, Lda.",
        nif="509000003",
        email="geral@inspeave.exemplo.pt",
        phone="234000003",
        contract_start=date(2025, 1, 1),
    )
    maintenance = {"Elevar": elevar, "Ascende": ascende}
    db.add_all([elevar, ascende, inspeave])

    # Owners, one per condominium in the mocks
    owner_names = dict.fromkeys(name for _, name, *_ in ELEVATORS)
    owner_names.update(
        dict.fromkeys(["Condomínio Gravito 18", "Condomínio Cónego Maio", "Condomínio Viseu 30"])
    )
    owners = {
        name: Owner(
            type=OwnerType.CONDOMINIUM,
            name=name,
            nif=f"9000000{i:02d}",
            email=f"administracao{i}@exemplo.pt",
        )
        for i, name in enumerate(owner_names, start=1)
    }
    db.add_all(owners.values())
    db.flush()

    # One account per profile, with the names shown in the prototype (App.tsx)
    urbanismo = User(
        external_id="seed-urban-planning",
        name="Ana Rodrigues",
        email="ana.rodrigues@exemplo.pt",
        role=UserRole.URBAN_PLANNING,
    )
    manager = User(
        external_id="seed-municipal-manager",
        name="Augusta Jesus",
        email="augusta.jesus@exemplo.pt",
        role=UserRole.MUNICIPAL_MANAGER,
    )
    db.add_all(
        [
            User(
                external_id="seed-owner",
                name="Condomínio Edifício Ria",
                email="ria@exemplo.pt",
                role=UserRole.OWNER,
                owner_id=owners["Condomínio Edifício Ria"].id,
            ),
            User(
                external_id="seed-maintenance",
                name="Elevar, Lda.",
                email="elevar@exemplo.pt",
                role=UserRole.MAINTENANCE,
                maintenance_company_id=elevar.id,
            ),
            urbanismo,
            manager,
            User(
                external_id="seed-inspection",
                name="Inspeave, Lda.",
                email="inspeave@exemplo.pt",
                role=UserRole.INSPECTION,
                inspection_company_id=inspeave.id,
            ),
        ]
    )
    db.flush()

    # Permits (permits/mocks.ts)
    permits = {
        number: Permit(
            created_by=urbanismo.id,
            owner_id=owners[owner].id,
            permit_number=number,
            permit_date=permit_date,
            address=address,
            postal_code=POSTAL_CODE,
            parish=parish,
            num_elevators=count,
        )
        for number, owner, address, parish, permit_date, count in [
            (
                "104/2026",
                "Condomínio Cónego Maio",
                "Rua Cónego Maio 22",
                "Esgueira",
                date(2026, 9, 24),
                2,
            ),
            (
                "118/2026",
                "Condomínio Gravito 18",
                "Rua do Gravito 18",
                "Glória e Vera Cruz",
                date(2026, 10, 7),
                1,
            ),
            (
                "097/2026",
                "Condomínio Viseu 30",
                "Rua de Viseu 30",
                "Glória e Vera Cruz",
                date(2026, 9, 11),
                1,
            ),
        ]
    }
    db.add_all(permits.values())
    db.flush()

    # The missing-registration alert already sent for 097/2026 (alerted in permits/mocks.ts)
    viseu = owners["Condomínio Viseu 30"]
    db.add(
        Notice(
            type=NoticeType.MISSING_REGISTRATION,
            permit_id=permits["097/2026"].id,
            sent_by=manager.id,
            subject="Elevador sem registo",
            body=(
                "O alvará 097/2026 inclui um elevador que ainda não foi registado na "
                "plataforma elevate. Peça à empresa de manutenção que faça o registo."
            ),
            recipients=f"{viseu.name} <{viseu.email}>",
            created_at=datetime(2026, 9, 28, 10, 0),
        )
    )

    # Registered elevators (elevators/mocks.ts)
    elevators = {
        reference: Elevator(
            internal_reference=reference,
            dge_number=f"DGE-10{reference[-3:]}",
            owner_id=owners[owner].id,
            maintenance_company_id=maintenance[company].id,
            address=address,
            postal_code=POSTAL_CODE,
            parish=parish,
            service_date=date(2015, 1, 1),
            registration_status=RegistrationStatus.APPROVED,
        )
        for reference, owner, address, parish, company in ELEVATORS
    }
    # Registrations waiting for approval (registrations in elevators/mocks.ts)
    pending = [
        Elevator(
            owner_id=owners["Condomínio Gravito 18"].id,
            maintenance_company_id=elevar.id,
            permit_id=permits["118/2026"].id,
            address="Rua do Gravito 18",
            postal_code=POSTAL_CODE,
            parish="Glória e Vera Cruz",
            service_date=date(2026, 10, 1),
            registration_document="contrato-manutencao.pdf",
        ),
        Elevator(
            owner_id=owners["Condomínio Cónego Maio"].id,
            maintenance_company_id=ascende.id,
            permit_id=permits["104/2026"].id,
            address="Rua Cónego Maio 22",
            postal_code=POSTAL_CODE,
            parish="Esgueira",
            service_date=date(2026, 9, 20),
            registration_document="contrato-manutencao.pdf",
        ),
    ]
    db.add_all([*elevators.values(), *pending])
    db.add(ReferenceCounter(prefix="01.05", last_number=285))
    db.flush()

    def request(number, reference, submitted, type_, status, scheduled=None, original=None):
        return InspectionRequest(
            process_number=number,
            elevator_id=elevators[reference].id,
            inspection_company_id=inspeave.id,
            original_inspection_id=original,
            type=type_,
            equipment_type=EquipmentType.ELEVATOR,
            status=status,
            submitted_at=submitted,
            scheduled_at=scheduled,
            # A completed request last changed with its result, on the day of the inspection.
            updated_at=scheduled if status == RequestStatus.COMPLETED else submitted,
        )

    # Failed inspection behind the re-inspection 2026/0362 (failedInspections in the mocks).
    # Its process number is made up.
    failed_request = request(
        "2026/0270",
        "01.05.0231",
        datetime(2026, 8, 1),
        RequestType.PERIODIC,
        RequestStatus.COMPLETED,
        datetime(2026, 9, 18, 10, 0),
    )
    approved_request = request(
        "2025/0118",
        "01.05.0112",
        datetime(2025, 1, 14),
        RequestType.PERIODIC,
        RequestStatus.COMPLETED,
        datetime(2025, 3, 3, 10, 0),
    )
    # Past inspections behind the certificate status of the mocks: 0079 due soon
    # (inspectionHistory in the mocks) and 0154 overdue (its process number is made up).
    due_soon_request = request(
        "2024/0611",
        "01.05.0079",
        datetime(2024, 10, 2),
        RequestType.PERIODIC,
        RequestStatus.COMPLETED,
        datetime(2024, 12, 14, 10, 0),
    )
    overdue_request = request(
        "2024/0388",
        "01.05.0154",
        datetime(2024, 4, 15),
        RequestType.PERIODIC,
        RequestStatus.COMPLETED,
        datetime(2024, 6, 20, 10, 0),
    )
    # A failed inspection the maintenance company (Elevar) still has to correct (ELEV-62).
    to_correct_request = request(
        "2026/0385",
        "01.05.0285",
        datetime(2026, 10, 20),
        RequestType.PERIODIC,
        RequestStatus.COMPLETED,
        datetime(2026, 11, 27, 10, 0),
    )
    db.add_all(
        [failed_request, approved_request, due_soon_request, overdue_request, to_correct_request]
    )
    db.flush()

    failed = Inspection(
        request_id=failed_request.id,
        performed_date=date(2026, 9, 18),
        result=InspectionResult.FAILED,
        correction_deadline=date(2026, 10, 18),
        nonconformities="Porta de patamar sem encravamento eficaz.",
        failed_status=FailedInspectionStatus.RESOLVED,
        # Corrected before the owner requested the re-inspection 2026/0362 (ELEV-62).
        correction_notes="Encravamento da porta de patamar substituído e testado.",
        resolved_at=datetime(2026, 10, 5, 15, 0),
        report_file="relatorio-2026-0270.pdf",
    )
    to_correct = Inspection(
        request_id=to_correct_request.id,
        performed_date=date(2026, 11, 27),
        result=InspectionResult.FAILED,
        # Computed like a submitted result: the date plus the owner's days to request the
        # re-inspection (REINSPECTION_REQUEST_DAYS).
        correction_deadline=correction_deadline(date(2026, 11, 27)),
        nonconformities=(
            "Iluminação da cabina insuficiente.\nBotão de alarme da cabina sem resposta."
        ),
        failed_status=FailedInspectionStatus.ACTION_REQUIRED,
        report_file="relatorio-2026-0385.pdf",
    )
    approved = Inspection(
        request_id=approved_request.id,
        performed_date=date(2025, 3, 3),
        result=InspectionResult.APPROVED,
        valid_until=date(2027, 3, 3),
        report_file="relatorio-2025-0118.pdf",
    )
    db.add_all(
        [
            failed,
            to_correct,
            approved,
            Inspection(
                request_id=due_soon_request.id,
                performed_date=date(2024, 12, 14),
                result=InspectionResult.APPROVED,
                valid_until=date(2026, 12, 12),
                report_file="relatorio-2024-0611.pdf",
            ),
            Inspection(
                request_id=overdue_request.id,
                performed_date=date(2024, 6, 20),
                result=InspectionResult.APPROVED,
                valid_until=date(2026, 6, 20),
                report_file="relatorio-2024-0388.pdf",
            ),
        ]
    )
    db.flush()

    # Open requests (requests in inspections/mocks.ts)
    db.add_all(
        [
            request(
                "2026/0377",
                "01.05.0203",
                datetime(2026, 10, 8),
                RequestType.PERIODIC,
                RequestStatus.AWAITING_SCHEDULING,
            ),
            request(
                "2026/0369",
                "01.05.0247",
                datetime(2026, 10, 7),
                RequestType.PERIODIC,
                RequestStatus.AWAITING_SCHEDULING,
            ),
            request(
                "2026/0362",
                "01.05.0231",
                datetime(2026, 10, 9),
                RequestType.REINSPECTION,
                RequestStatus.AWAITING_SCHEDULING,
                original=failed.id,
            ),
            request(
                "2026/0341",
                "01.05.0154",
                datetime(2026, 10, 2),
                RequestType.PERIODIC,
                RequestStatus.SCHEDULED,
                datetime(2026, 11, 19, 10, 0),
            ),
        ]
    )

    # Notices of the elevators of Condomínio Edifício Ria (notices in the mocks)
    ria = owners["Condomínio Edifício Ria"]
    # Every notice goes only to the owner, who requests the inspection: the deadline
    # reminders (with the text the job writes) and the manual «Inspeção necessária» notice
    # (the maintenance company does not receive it, decided with the team on 07/12/2026).
    owner_only = f"{ria.name} <{ria.email}>"

    def reminder(reference: str, due_date: date, created_at: datetime) -> Notice:
        """The 60-day reminder of a deadline, as the job writes it."""
        days_left = (due_date - created_at.date()).days
        return Notice(
            type=NoticeType.INSPECTION_DUE,
            elevator_id=elevators[reference].id,
            due_date=due_date,
            days_before=60,
            subject=reminder_message.SUBJECT,
            body=reminder_message.notice_body(elevators[reference], due_date, days_left),
            recipients=owner_only,
            created_at=created_at,
        )

    db.add_all(
        [
            reminder("01.05.0079", date(2026, 12, 12), datetime(2026, 10, 13, 9, 0)),
            Notice(
                type=NoticeType.INSPECTION_REQUIRED,
                elevator_id=elevators["01.05.0079"].id,
                sent_by=manager.id,
                subject="Inspeção necessária",
                body=(
                    "O elevador 01.05.0079 precisa de ser inspecionado. Peça a inspeção à "
                    "Câmara Municipal de Aveiro com a maior brevidade."
                ),
                recipients=owner_only,
                created_at=datetime(2026, 11, 2, 11, 30),
            ),
            reminder("01.05.0154", date(2026, 6, 20), datetime(2026, 4, 21, 9, 0)),
        ]
    )
    db.commit()
    write_sample_reports(db)


def write_sample_reports(db: Session) -> None:
    """A PDF for each sample inspection, so «Descarregar relatório» works on these data too.

    The reports of the data the seed replaced are removed with them.
    """
    reports.clear()
    reports.settings.reports_dir.mkdir(parents=True, exist_ok=True)
    rows = db.execute(
        select(Inspection.report_file, InspectionRequest.process_number).join(
            InspectionRequest, Inspection.request_id == InspectionRequest.id
        )
    )
    for report_file, process_number in rows:
        reports.path(report_file).write_bytes(
            sample_pdf(f"Relatorio de inspecao - processo {process_number} (exemplo)")
        )


def sample_pdf(line: str) -> bytes:
    """A one-page PDF with one line of text (ASCII), written by hand to avoid a dependency."""
    stream = f"BT /F1 14 Tf 72 760 Td ({line}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
    ]
    pdf = b"%PDF-1.4\n"
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    xref = len(pdf)
    pdf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    pdf += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    pdf += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref,
    )
    return pdf


def main() -> None:
    with SessionLocal() as db:
        seed(db)
    print("Sample data loaded.")


if __name__ == "__main__":
    main()
