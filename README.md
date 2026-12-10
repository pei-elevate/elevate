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
| `app/backend/` | API (FastAPI, SQLAlchemy, Alembic). One package per area in `api/`: `accounts`, `elevators`, `permits`, `inspections`, `notices`, `mydoc` and `reminders`. |
| `docs/` | Architecture, the data model (`database/schema.dbml`, open it in [dbdiagram.io](https://dbdiagram.io)) and plans. |
| `infra/` | Configuration of the infrastructure services, such as the Nginx reverse proxy. |
| `compose.yml` | Every service of the platform, for development. |

## Run everything

Requires Docker with Docker Compose.

```sh
cp .env.example .env   # then replace the passwords with random values
docker compose up -d --build
```

Then load the sample data (the users, elevators and permits the frontend uses). Until Keycloak is connected, the backend identifies the caller by the seed users, so without this every request returns 401:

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

The backend runs a job every day at 09:00 (Lisbon, `INSPECTION_REMINDER_CRON`) that reminds the owner by email, and in the app, 60 and 30 days before the deadline of an elevator's last approved inspection. The same daily job also sends the first (and only automatic) alert for permits with elevators still unregistered, `MISSING_REGISTRATION_FIRST_ALERT_DAYS` (30) days after the permit date. An hourly job tries again the emails that failed, for 3 days. The emails go to Mailpit, at http://localhost:8025. To run the job by hand, for example for the demo, optionally as if it were another day:

```sh
docker compose exec backend python -m api.reminders 2026-11-28
```

After `python -m api.seed`, that date creates the 30-day reminder of 01.05.0079. Set `SCHEDULER_ENABLED=false` to turn the jobs off.

Keycloak is not started by default. To start it as well:

```sh
docker compose --profile auth up -d
```

It runs at http://localhost:8080, and the admin console is at http://localhost:8080/admin (`admin`, and the `KEYCLOAK_ADMIN_PASSWORD` of `.env`). It keeps its data in the `keycloak-data` volume. The backend does not use it yet: until `api/auth.py` validates the OIDC token, requests still carry the `X-User-Id` header.

To stop everything, `docker compose down`. Add `-v` to also delete the database.

## Develop without Docker

Backend (requires [uv](https://docs.astral.sh/uv/)):

```sh
cd app/backend
uv sync
uv run pytest             # tests
uv run ruff check .       # lint
uv run ruff format .      # format
uv run pyrefly check      # type check (api/ only)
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
- CI runs the frontend checks (lint, types, tests, build) and the backend checks (lint, format, types, tests) on every pull request.

### Quality checks

Every pull request must pass these checks in CI (the required `ci` check waits for the `frontend`, `backend` and `mydoc-fake` jobs). Run them before pushing, so you find the problems on your machine and not in the pull request.

**Run them locally:**

```sh
# Backend (app/backend); the tests need Docker running
uv run ruff check . && uv run ruff format --check . && uv run pyrefly check && uv run pytest --cov=api

# Fake MyDoc (app/mydoc-fake)
uv run ruff check . && uv run ruff format --check . && uv run pytest

# Frontend (app/frontend)
npm run lint && npm run typecheck && npm run test:coverage && npm run build
```

The coverage minimums apply to the whole test run. Running only some tests with coverage (`uv run pytest tests/test_x.py --cov=api`, `npx vitest run tests/x.test.mjs --coverage`) fails on the minimum even when the tests pass: run them without coverage instead.

**What each check does:**

| Check | Tool and where it is configured | What it catches | How to fix it |
| --- | --- | --- | --- |
| Backend lint | [Ruff](https://docs.astral.sh/ruff/), `[tool.ruff]` in `app/backend/pyproject.toml` (same rules in `app/mydoc-fake/pyproject.toml`) | Real errors (unused imports, undefined names), likely bugs, unsorted imports, old syntax. Also: **security** (`S`: SQL built from strings, hard-coded passwords, `eval`, `assert` in app code), code that can be **simpler** (`SIM`, `C4`), slow loops (`PERF`), blocking calls inside `async` code (`ASYNC`), pytest mistakes (`PT`) and useless `# noqa` (`RUF`). | `uv run ruff check . --fix` fixes the safe ones. Each error has a code (e.g. `S608`): search it on the Ruff site to see why it matters. |
| Backend format | Ruff | Code not formatted like the rest. | `uv run ruff format .` |
| Backend types | [pyrefly](https://pyrefly.org), `[tool.pyrefly]` in `app/backend/pyproject.toml` | Type errors in `api/` without running the code: a function that says it returns `bool` but can return `None`, an attribute read on something that may be `None`, a wrong argument type. The tests are not checked. | Fix the type or the code. If the checker is wrong, silence that line with `# pyrefly: ignore[<error>]` and a comment saying why. |
| Backend tests and coverage | pytest, `[tool.coverage.report]` in `app/backend/pyproject.toml` | Failing tests, and CI fails if the tests run **less than 85%** of the lines in `api/`. | Add tests for the code you wrote. |
| Frontend lint and format | [Biome](https://biomejs.dev/), `app/frontend/biome.jsonc` | Likely bugs, accessibility problems, unused code, formatting. | `npm run format` fixes what is safe to fix. |
| Frontend types | `tsc`, `app/frontend/tsconfig.json` | Type errors (`strict` mode), plus unused variables and parameters, functions that do not always return a value, a `switch` `case` that falls into the next one, and a method that overrides another without `override`. | Fix the code; remove what is not used. |
| Frontend tests and coverage | Vitest, `coverage.thresholds` in `app/frontend/vite.config.ts` | Failing tests, and CI fails if the tests run less than **85% of the lines, 84% of the statements, 83% of the branches** (each side of an `if`) **or 78% of the functions** in `src/`. | Add tests in `app/frontend/tests/`. After `npm run test:coverage`, open `coverage/lcov-report/index.html` to see the lines that no test runs. |

**SonarQube Cloud** (configured in `app/backend/sonar-project.properties` and `app/frontend/sonar-project.properties`) also analyses each pull request: bugs, vulnerabilities, code smells, and **80% coverage on the new code**. It is informative and does not block the merge, but open the link it leaves in the pull request and fix what it finds.

**Coverage** is the share of the code that the tests run. A minimum only fails CI when the coverage goes below it: if your change does that, add tests rather than lowering the minimum.
