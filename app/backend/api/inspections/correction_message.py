"""The text of the notice (and email) the owner gets when the maintenance company confirms it
corrected a failed inspection (Manage Failed Inspection)."""

from datetime import date, datetime

from api.elevators.models import Elevator

SUBJECT = "Correção da inspeção reprovada confirmada"


def notice_body(
    elevator: Elevator,
    performed: date,
    deadline: date | None,
    notes: str,
    resolved_at: datetime,
    *,
    requested: bool,
) -> str:
    """The text of the notice, without the greeting and the footer of the email.

    requested: the owner already requested the re-inspection, so it only follows its course.
    Otherwise the owner is told until when to request it, or, once that date has passed, to
    request it as soon as possible.
    """
    place = f"{elevator.address}, {elevator.postal_code} {elevator.parish}"
    if elevator.building:
        place += f", {elevator.building}"
    return (
        f"A empresa de manutenção {elevator.maintenance_company.name} confirmou a "
        f"{resolved_at:%d/%m/%Y} que corrigiu as não conformidades da inspeção de "
        f"{performed:%d/%m/%Y} ao elevador abaixo.\n\n"
        f"Elevador: {elevator.internal_reference}\n"
        f"Morada: {place}\n\n"
        f"Correções indicadas pela empresa de manutenção:\n{notes}\n\n"
        f"{_next_step(deadline, resolved_at.date(), requested=requested)}"
    )


def _next_step(deadline: date | None, today: date, *, requested: bool) -> str:
    if requested:
        return "A reinspeção que já pediu segue para agendamento."
    if deadline is None:
        return "Pode pedir a reinspeção à Câmara Municipal de Aveiro."
    if today > deadline:
        return (
            f"O prazo para pedir a reinspeção terminou a {deadline:%d/%m/%Y}: "
            "peça-a o quanto antes."
        )
    return f"Pode pedir a reinspeção à Câmara Municipal de Aveiro até {deadline:%d/%m/%Y}."
