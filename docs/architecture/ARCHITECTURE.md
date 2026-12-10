# Architecture

The architecture diagrams live in the team's Google Drive, in the "Arquitetura" folder. The Milestone 3 report lists the technologies and their licenses.

## Services

| Service | Technology | Role |
| --- | --- | --- |
| Reverse proxy | Nginx | Single entry point: `/` goes to the frontend, `/api` to the backend |
| User interface | React, TypeScript, Vite | `app/frontend/` |
| Backend | FastAPI | `app/backend/` |
| Database | PostgreSQL | Schema managed by Alembic migrations |
| File storage | SeaweedFS | Registration documents and inspection reports, through the S3 API only; the MVP keeps the reports in a Docker volume ([see below](#file-storage)) |
| Authentication | Keycloak ([why](Keycloak.md)) | Accounts and roles over standard OIDC; owners will log in with Autenticação.gov ([plan](AutenticacaoGov.md)) and CMA staff with Microsoft Entra ID ([plan](EntraId.md)) |
| Email | SMTP | The CMA relay in production; Mailpit (http://localhost:8025) in development, set with `SMTP_*` in `.env` |
| CMA records | MyDoc (AIRC), external | Source of inspection requests, behind an adapter in `api/mydoc/` |
| Fake MyDoc | FastAPI, `app/mydoc-fake/` | Stands in for MyDoc until the AIRC credential exists; see below |

## Backend layers

Each area in `app/backend/api/` follows the layers of the architecture diagram:

| File | Layer |
| --- | --- |
| `router.py` | Controller: HTTP endpoints |
| `service.py` | Service: business rules |
| `repository.py` | Repository: database queries |
| `models.py` | SQLAlchemy models (tables) |
| `schemas.py` | Pydantic models (request and response bodies) |

Global modules sit at the top of `api/`: `config.py` (settings from environment variables) and `database.py` (engine, session and the declarative base).

An area may split a layer when it serves two concerns. `elevators/` has `router.py` and `service.py` for the review of registrations (`/registrations`), and `elevators_router.py` and `views.py` for what each profile sees of the registered elevators (`/elevators`). Rules with no database access live in their own module and take today's date as a parameter, like `elevators/certificate.py`.

## Inspection deadline reminders

`api/reminders/` sends the owner a reminder 60 and 30 days before the deadline of the elevator's last approved inspection (ELEV-63).

- `service.py` holds the logic: `create_reminders(db, today, now)` writes the notices and their pending `notice_emails`, and `send_pending_emails` sends them. `reminder_threshold` in `elevators/certificate.py` picks the reminder a date calls for.
- The emails go through `EmailSender` (`mail.py`). `smtp.py` is the production one; the tests use a fake that keeps the messages.
- `scheduler.py` runs the jobs with APScheduler inside the backend, started and stopped by the FastAPI lifespan. It keeps no state: what was already sent is read from the tables, so a restart costs at most a day of delay. `python -m api.reminders [date]` runs the same job by hand.

## Missing registration alerts

The municipal manager alerts the owner of a permit whose elevators are still missing registration (ELEV-66). The alert is recorded as a `missing_registration` notice, which the manager sees as the permit's last alert, and reaches the owner by email. The manual endpoint is `POST /api/permits/{id}/alerts`, allowed every `MISSING_REGISTRATION_ALERT_INTERVAL_DAYS` (15) after the last alert. The daily job (`run_daily`) sends one automatic first alert `MISSING_REGISTRATION_FIRST_ALERT_DAYS` (30) days after the permit date, only if the permit was never alerted. The manual alert's email is pending and sent by the hourly retry job; the automatic one is sent in the same daily run.

## Frontend

The layout of `app/frontend/src/`, its routes and its import rules are in the [frontend README](../../app/frontend/README.md#where-things-go).

## Authentication (provisional)

Until Keycloak is connected, `api/auth.py` takes the user from the `X-User-Id` header, which holds the `external_id` of a row in `users`. After `python -m api.seed`, use `seed-municipal-manager`, `seed-maintenance`, `seed-owner`, `seed-urban-planning` or `seed-inspection`. Endpoints ask for a role with `Depends(require_role(UserRole.X))`. Anyone can send any value, so this must not reach production: when Keycloak arrives, only `get_current_user` changes to validate the OIDC token.

## Inspection requests from MyDoc

Applicants submit form 3658 in MyNet; MyDoc registers it (process number, "Registado em"). Elevate fetches the requests from MyDoc: there is no screen to create them.

- Until the CMA gets the AIRC credential (MyNet Services, SOAP), the `mydoc` service in `compose.yml` plays MyDoc. It starts with four requests for elevators of the seed, and `POST /registos` at http://localhost:8001/docs registers a new one.
- The backend asks it every `MYDOC_POLL_SECONDS` (30) when `MYDOC_URL` is set (`api/mydoc/poller.py`). Each request enters as awaiting scheduling, assigned to the inspection company with a contract in force; a re-inspection is linked to the elevator's last inspection if it failed, and is not created if that failure already has an open re-inspection. A second open periodic or extraordinary request for the same elevator does enter, with a warning: unlike a repeated re-inspection, it may be legitimate. Inactive and sealed elevators also get requests, since a sealed one needs an inspection to return to service.
- A request whose elevator reference or contract is missing in Elevate stays pending in memory and enters on its own once the data is there. Why in memory, and when to move it to a table, is explained in `poller.py`. Pending, invalid and unusual requests are logged by `api.mydoc` (`docker compose logs backend`).
- When the real MyDoc arrives, only `api/mydoc/client.py` changes.

## File storage

Decided on 29/11/2026.

- **Now (MVP):** only the inspection reports are stored as files, in the `reports-data` Docker volume, and every access goes through `api/inspections/reports.py`. A registration keeps only the document's file name.
- **After the MVP, in its own task:** the backend talks only the S3 API, with `boto3`. The endpoint, bucket and keys come from `.env`, so a municipality that prefers a cloud provider changes only `.env`. One bucket holds everything, with one prefix per kind of file: `reports/` and `registrations/`.
- **Production:** SeaweedFS runs in the compose, next to Postgres, on the municipality's own servers. That Elevate runs on the CMA's servers is still to be confirmed with the CMA.
- **Backups (open):** the files are backed up together with the Postgres database. Where depends on the CMA, still to be asked: if it has a backup system, both go there; if not, a nightly copy goes to a cloud bucket used only for backups.
