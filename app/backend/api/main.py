import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, suppress
from functools import partial

from fastapi import APIRouter, FastAPI

from api.config import settings
from api.database import SessionLocal
from api.elevators.elevators_router import router as elevators_router
from api.elevators.router import router as registrations_router
from api.inspections.router import router as inspections_router
from api.mydoc import client as mydoc_client
from api.mydoc import poller as mydoc_poller
from api.permits.router import router as permits_router
from api.reminders import scheduler as reminder_jobs
from api.reminders.smtp import SmtpSender


def show_logs(name: str) -> None:
    """Uvicorn only shows its own loggers; this makes the named one visible too."""
    log = logging.getLogger(name)
    if not log.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s:     %(name)s - %(message)s"))
        log.addHandler(handler)
        log.setLevel(logging.INFO)
        log.propagate = False


@asynccontextmanager
async def mydoc_polling() -> AsyncGenerator[None]:
    """Fetches the inspection requests from MyDoc while the backend runs, if MYDOC_URL is set."""
    if not settings.mydoc_url:
        yield
        return

    show_logs("api.mydoc")

    fetch = partial(
        mydoc_client.fetch_registos,
        base_url=settings.mydoc_url,
        timeout=settings.mydoc_timeout_seconds,
    )
    task = asyncio.create_task(
        mydoc_poller.poll_forever(fetch, SessionLocal, settings.mydoc_poll_seconds)
    )
    try:
        yield
    finally:
        # Also when the app stops because of an error, so the poller never outlives it.
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


@asynccontextmanager
async def reminder_scheduler(app: FastAPI) -> AsyncGenerator[None]:
    """Runs the inspection deadline reminders while the backend runs, unless SCHEDULER_ENABLED
    is false."""
    if not settings.scheduler_enabled:
        yield
        return

    show_logs("api.reminders")
    scheduler = reminder_jobs.build_scheduler(
        SessionLocal, SmtpSender.from_settings(), settings.inspection_reminder_cron
    )
    scheduler.start()
    app.state.scheduler = scheduler
    try:
        yield
    finally:
        scheduler.shutdown(wait=False)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    async with mydoc_polling(), reminder_scheduler(app):
        yield


app = FastAPI(
    title="Elevate API",
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    redoc_url=None,
)

router = APIRouter(prefix="/api")


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


router.include_router(registrations_router)
router.include_router(elevators_router)
router.include_router(permits_router)
router.include_router(inspections_router)
app.include_router(router)
