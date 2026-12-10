"""The text of the alert the owner gets when their permit has elevators still missing
registration (ELEV-66)."""

from api.permits.models import Permit

SUBJECT = "Elevador sem registo no Elevate"


def notice_body(permit: Permit, missing: int) -> str:
    """The text of the notice, without the greeting and the footer of the email.

    `missing` is how many of the permit's declared elevators still have no approved or
    pending registration.
    """
    place = f"{permit.address}, {permit.postal_code} {permit.parish}"
    return (
        f"O alvará de utilização n.º {permit.permit_number}, de {permit.permit_date:%d/%m/%Y}, "
        f"prevê {_elevators(permit.num_elevators)} em {place}. Ainda falta registar "
        f"{_elevators(missing)} no Elevate, a plataforma da Câmara Municipal de Aveiro para a "
        "gestão de elevadores.\n\n"
        "O registo é feito pela empresa de manutenção do elevador. Como proprietário, peça-lhe "
        "que o faça o quanto antes: sem registo, a Câmara não consegue acompanhar as inspeções "
        "periódicas obrigatórias do elevador.\n\n"
        "Um elevador em funcionamento sem registo pode dar lugar a coima e à selagem do "
        "elevador, que fica impedido de funcionar até a situação ser regularizada.\n\n"
        "Se a empresa de manutenção já submeteu o registo, ignore esta mensagem."
    )


def _elevators(n: int) -> str:
    return "1 elevador" if n == 1 else f"{n} elevadores"
