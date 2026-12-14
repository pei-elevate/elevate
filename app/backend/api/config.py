from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    postgres_host: str = "localhost"
    postgres_port: int = 5432
    postgres_user: str
    postgres_password: str
    postgres_db: str

    # MyDoc (api/mydoc). Without a URL, Elevate does not fetch inspection requests.
    mydoc_url: str | None = None
    mydoc_poll_seconds: float = 30
    mydoc_timeout_seconds: float = 10

    # Email (api/reminders). The defaults reach the Mailpit of compose.yml from this computer;
    # inside Compose, SMTP_HOST is mailpit.
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_starttls: bool = False
    mail_from: str = "naoresponder@localhost"

    # Background jobs (api/reminders/scheduler.py).
    scheduler_enabled: bool = True
    inspection_reminder_cron: str = "0 9 * * *"

    # Inspection reports (PDF). A Docker volume in compose.yml, so they survive restarts.
    reports_dir: Path = Path("/data/reports")

    # Days the owner has, after a failed inspection, to request the re-inspection: 30 in Aveiro,
    # set per municipality. The maintenance company has to correct the elevator by then.
    reinspection_request_days: int = Field(default=30, ge=1)

    # How many days back the daily job still sends an automatic notice it missed, e.g. after the
    # server was down (the failed inspection follow-up and the expired certificate). Older ones
    # are left to the manager. 7 for now; the Câmara may change it.
    notice_catch_up_days: int = Field(default=7, ge=0)

    # Missing-registration alerts (ELEV-66). A manual alert is allowed every X days after the
    # last one; the daily job sends one automatic first alert N days after the permit date.
    missing_registration_alert_interval_days: int = Field(default=15, ge=1)
    missing_registration_first_alert_days: int = Field(default=30, ge=0)

    @property
    def database_url(self) -> URL:
        # URL.create encodes the password, so any character is allowed.
        return URL.create(
            "postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password,
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_db,
        )


settings = Settings()
