"""The texts of the deadline follow-up of a failed inspection (ELEV-76): to the maintenance
company, whose correction is late, and to the owner."""

from datetime import date

from api.elevators.models import Elevator

MAINTENANCE_SUBJECT = "Correção da inspeção reprovada em atraso"
OWNER_SUBJECT = "Prazo para pedir a reinspeção terminado"
# Case 3: the owner requested in time; their re-inspection waits for the maintenance company.
OWNER_WAITING_SUBJECT = "Reinspeção a aguardar a correção da empresa de manutenção"


def _elevator(elevator: Elevator) -> str:
    place = f"{elevator.address}, {elevator.postal_code} {elevator.parish}"
    if elevator.building:
        place += f", {elevator.building}"
    return f"Elevador: {elevator.internal_reference}\nMorada: {place}"


def maintenance_body(
    elevator: Elevator, performed: date, deadline: date, nonconformities: str
) -> str:
    """Cases 3 and 5: the maintenance company has not confirmed the correction in time. Only what
    it has to do: nothing about the owner's request."""
    return (
        f"Informamos que terminou a {deadline:%d/%m/%Y} o prazo para a correção das não "
        f"conformidades detetadas na inspeção de {performed:%d/%m/%Y} ao elevador abaixo "
        "identificado, sem que a respetiva correção tenha sido confirmada na plataforma "
        "Elevate.\n\n"
        f"{_elevator(elevator)}\n"
        f"Proprietário: {elevator.owner.name}\n\n"
        f"Não conformidades:\n{nonconformities}\n\n"
        "Solicitamos que proceda, com a maior brevidade, à correção das não conformidades e à "
        "respetiva confirmação na plataforma Elevate, na área «Inspeções reprovadas»."
    )


def owner_body(elevator: Elevator, performed: date, deadline: date, *, requested: bool) -> str:
    """For the owner. Case 3 (requested, not corrected): their request waits for the maintenance
    company. Cases 4 and 5 (not requested): request it now; each is told only what is late on
    their side, so the maintenance company is not mentioned."""
    if requested:
        return (
            "Informamos que a empresa de manutenção "
            f"{elevator.maintenance_company.name} ainda não confirmou a correção das não "
            f"conformidades detetadas na inspeção de {performed:%d/%m/%Y} ao elevador abaixo "
            f"identificado, tendo o prazo para o efeito terminado a {deadline:%d/%m/%Y}.\n\n"
            f"{_elevator(elevator)}\n\n"
            "O pedido de reinspeção apresentado por V. Ex.ª aguarda essa confirmação, seguindo "
            "para agendamento logo que a correção seja confirmada."
        )
    return (
        f"Informamos que terminou a {deadline:%d/%m/%Y} o prazo para o pedido de reinspeção do "
        f"elevador abaixo identificado, reprovado na inspeção de {performed:%d/%m/%Y}.\n\n"
        f"{_elevator(elevator)}\n\n"
        "Solicitamos que apresente o pedido de reinspeção à Câmara Municipal de Aveiro com a "
        "maior brevidade."
    )
