# Elevate

[![CI](https://github.com/pei-elevate/elevate/actions/workflows/ci.yml/badge.svg)](https://github.com/pei-elevate/elevate/actions/workflows/ci.yml)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)](app/frontend)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](compose.yml)

Information system for the management and inspection of municipal elevators, developed for the Câmara Municipal de Aveiro as a Projeto em Engenharia Informática project at the Universidade de Aveiro.

Project site: https://pei-elevate.github.io/elevate-site/

## Repository layout

| Path | What |
| --- | --- |
| `app/frontend/` | Web interface (React, TypeScript, Vite). It started as the clickable prototype from [`elevate-mockups`](https://github.com/pei-elevate/elevate-mockups) and is being turned into the MVP frontend. See its [README](app/frontend/README.md). |
| `app/mydoc-fake/` | Stands in for the CMA's MyDoc, where inspection requests come from, until Elevate can reach the real one. See its [README](app/mydoc-fake/README.md). |
| `app/backend/` | API (FastAPI, SQLAlchemy, Alembic). One package per area in `api/`: `accounts`, `elevators`, `permits`, `inspections`, `notices` and `mydoc` and `reminders`. |
| `docs/` | Architecture, the data model (`database/schema.dbml`, open it in [dbdiagram.io](https://dbdiagram.io)) and plans. |
| `infra/` | Configuration of the infrastructure services, such as the Nginx reverse proxy. |
| `compose.yml` | Every service of the platform, for development. |

## Run everything

Requires Docker with Docker Compose.

```sh
cp .env.example .env   # then replace the passwords with random values
docker compose up -d --build
```

Then load the sample data (the users, elevators and permits the frontend uses). Until Authentik is connected, the backend identifies the caller by the seed users, so without this every request returns 401:

```sh
docker compose exec backend python -m api.seed
```

It empties every table first, so run it again whenever you want a clean start, and also after `docker compose down -v`. Development only: never run it against real data.

Every variable has a development default, so it also starts without a `.env`. The database password is only applied when its volume is created: if you change `POSTGRES_PASSWORD` later, run `docker compose down -v` first (this deletes the local database).

| Address | What |
| --- | --- |
| http://localhost | Frontend |
| http://localhost/api/health | Backend health check |
| http://localhost/api/docs | API documentation (Swagger) |
| http://localhost:8001/docs | Fake MyDoc: create an inspection request with `POST /registos` |
| http://localhost:8025 | Mailpit: the emails the backend sends (only from this computer) |
| `localhost:5432` | PostgreSQL |

The frontend and the backend reload when you save a file. The backend applies the database migrations (`alembic upgrade head`) when it starts.

### Reminders of the inspection deadline

The backend runs a job every day at 09:00 (Lisbon, `INSPECTION_REMINDER_CRON`) that reminds the owner by email, and in the app, 60 and 30 days before the deadline of an elevator's last approved inspection. An hourly job tries again the emails that failed, for 3 days. The emails go to Mailpit, at http://localhost:8025. To run the job by hand, for example for the demo, optionally as if it were another day:

```sh
docker compose exec backend python -m api.reminders 2026-11-28
```

After `python -m api.seed`, that date creates the 30-day reminder of 01.05.0079. Set `SCHEDULER_ENABLED=false` to turn the jobs off. The plan is in [docs/plans/2026-11-28-inspection-reminders.md](docs/plans/2026-11-28-inspection-reminders.md).

Authentik is not started by default. To start it as well:

```sh
docker compose --profile auth up -d
```

It runs at http://localhost:9000. The first time, create the admin account at http://localhost:9000/if/flow/initial-setup/.

To stop everything, `docker compose down`. Add `-v` to also delete the database.

## Develop without Docker

Backend (requires [uv](https://docs.astral.sh/uv/)):

```sh
cd app/backend
uv sync
uv run pytest             # tests
uv run ruff check .       # lint
uv run ruff format .      # format
uv run fastapi dev api/main.py
```

The lint does not need a database. The tests need Docker running: the ones that use the `db` or `client` fixtures (`tests/conftest.py`) start their own Postgres with [testcontainers](https://testcontainers-python.readthedocs.io), apply the migrations and roll back each test's changes, so they never touch the database of `docker compose`. To run the backend itself without Docker, start only the database with `docker compose up -d db` and point the backend at it: create `app/backend/.env` (ignored by git) with the same values as the root `.env`:

```sh
POSTGRES_USER=elevate
POSTGRES_PASSWORD=<the same password as in the root .env>
POSTGRES_DB=elevate
```

The backend connects to `localhost:5432` by default; `POSTGRES_HOST` and `POSTGRES_PORT` change it.

Frontend (requires Node.js 22.12 or newer):

```sh
cd app/frontend
npm ci
npm run dev      # http://localhost:5173
npm test         # tests
npm run build    # type check and production build
```

## Database migrations

The tables are created by Alembic migrations in `app/backend/alembic/versions/`, generated from the SQLAlchemy models. With the stack running, after changing a model:

```sh
docker compose exec --user "$(id -u):$(id -g)" backend alembic revision --autogenerate -m "short description"
docker compose exec backend alembic upgrade head
```

The new file appears in `app/backend/alembic/versions/` on your machine (`--user` makes it yours instead of root's). Review it and commit it with the model change. The backend also runs `alembic upgrade head` every time it starts, so the others get the migration on their next `docker compose up`. Keep `docs/database/schema.dbml` in line with the models.

## Contributing

We follow Git Flow:

- `main` holds released code and `develop` holds the work for the next release. Both are protected: changes go through a pull request with one approval and an automatic Copilot review.
- Start each change from `develop`, in a branch named after the Jira issue (for example `ELEV-48-log-new-elevator-notice`), and open the pull request back into `develop` with the issue key in its title. It is merged with squash.
- Only `develop`, `release/*` and `hotfix/*` branches can open pull requests into `main`. They are merged with a merge commit, and releases and hotfixes are merged back into `develop`.
- CI runs the frontend checks (lint, types, tests, build) and the backend checks (lint, format, tests) on every pull request.
