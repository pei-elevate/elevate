from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from api.accounts.models import User, UserRole
from api.auth import require_role
from api.database import get_db
from api.inspections.schemas import LOCAL_TIME
from api.permits import service
from api.permits.schemas import NewPermit, PermitOut

router = APIRouter(prefix="/permits", tags=["permits"])

Db = Annotated[Session, Depends(get_db)]
# The municipal manager picks from these the permit a registration matches.
Reader = Annotated[User, Depends(require_role(UserRole.MUNICIPAL_MANAGER, UserRole.URBAN_PLANNING))]
UrbanPlanning = Annotated[User, Depends(require_role(UserRole.URBAN_PLANNING))]
Manager = Annotated[User, Depends(require_role(UserRole.MUNICIPAL_MANAGER))]


@contextmanager
def http_errors() -> Generator[None]:
    """Turn the service's errors into HTTP responses."""
    try:
        yield
    except service.PermitNumberTaken:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A permit with this number already exists"
        ) from None
    except service.PermitNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Permit not found") from None
    except service.NothingMissing:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "The permit has no elevators missing registration"
        ) from None
    except service.AlertTooSoon as refused:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"An alert was already sent on {refused.last:%Y-%m-%d}; a new one is allowed from "
            f"{refused.allowed_from:%Y-%m-%d}",
        ) from None


@router.get("", response_model=list[PermitOut])
def list_permits(db: Db, _user: Reader) -> list[PermitOut]:
    return service.list_permits(db)


@router.post("", status_code=status.HTTP_201_CREATED, response_model=PermitOut)
def create_permit(db: Db, user: UrbanPlanning, body: NewPermit) -> PermitOut:
    with http_errors():
        return service.create_permit(db, user, body)


@router.post("/{permit_id}/alerts", status_code=status.HTTP_201_CREATED, response_model=PermitOut)
def alert_owner(db: Db, user: Manager, permit_id: int) -> PermitOut:
    """Alert the owner of a permit whose elevators are still missing registration (ELEV-66)."""
    now = datetime.now(LOCAL_TIME).replace(tzinfo=None)
    with http_errors():
        return service.alert_owner(db, user, permit_id, now)
