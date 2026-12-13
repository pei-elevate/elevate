"""The text of the inspection deadline reminder, for the email and for the notice in the app."""

from datetime import date

from api.elevators.models import Elevator

SUBJECT = "Prazo da inspeção periódica do elevador"
GREETING = "Exmo.(a) Senhor(a),"
FOOTER = (
    "Esta mensagem foi enviada automaticamente. Não responda a este email.\n\n"
    "Câmara Municipal de Aveiro"
)


def days_text(days_left: int) -> str:
    """After an outage the reminder can be sent when only a day, or none, is left."""
    if days_left == 0:
        return "ou seja, hoje"
    if days_left == 1:
        return "daqui a 1 dia"
    return f"daqui a {days_left} dias"


def notice_body(elevator: Elevator, due_date: date, days_left: int) -> str:
    """The text of the reminder, without the greeting and the footer: what the notice in the
    app shows."""
    place = f"{elevator.address}, {elevator.postal_code} {elevator.parish}"
    if elevator.building:
        place += f", {elevator.building}"
    return (
        f"A inspeção periódica do elevador abaixo tem de ser feita até {due_date:%d/%m/%Y}, "
        f"{days_text(days_left)}.\n\n"
        f"Elevador: {elevator.internal_reference}\n"
        f"Morada: {place}\n"
        f"Prazo da inspeção: {due_date:%d/%m/%Y}\n\n"
        "Como proprietário do elevador, é responsável por pedir a inspeção. Peça-a à Câmara "
        "Municipal de Aveiro antes do fim do prazo, de forma a evitar coimas.\n\n"
        "Se já pediu a inspeção, ignore esta mensagem."
    )


EXPIRED_SUBJECT = "Certificado de inspeção caducado"


def expired_body(elevator: Elevator, valid_until: date) -> str:
    """The text of the expired certificate notice (ELEV-89), without the greeting and the footer.
    Only sent when no inspection was requested, so it asks for one."""
    place = f"{elevator.address}, {elevator.postal_code} {elevator.parish}"
    if elevator.building:
        place += f", {elevator.building}"
    return (
        "Informamos que o certificado de inspeção do elevador abaixo identificado caducou a "
        f"{valid_until:%d/%m/%Y}, não tendo sido apresentado o respetivo pedido de inspeção "
        "periódica.\n\n"
        f"Elevador: {elevator.internal_reference}\n"
        f"Morada: {place}\n\n"
        "Solicitamos que apresente o pedido de inspeção periódica à Câmara Municipal de Aveiro "
        "com a maior brevidade."
    )


def email_body(body: str) -> str:
    return f"{GREETING}\n\n{body}\n\n{FOOTER}"
