# AGENTS.md

Elevate manages and inspects the municipal elevators of the Câmara Municipal de Aveiro. Each municipality runs its own instance, with its own database and identity provider.

## Read before you change

- **Running, testing, migrations, Git Flow:** [README.md](README.md).
- **Adding a backend area, a service or an integration:** [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).
- **Anything in `app/frontend/`:** [app/frontend/README.md](app/frontend/README.md), for the folder layout, routes and import rules.
- **Tables and columns:** [docs/database/schema.dbml](docs/database/schema.dbml).

## Language

- European Portuguese (pt-PT): interface text, notices and emails sent to users, commit messages, pull request titles and descriptions, and code comments in `app/frontend/`.
- English: code identifiers, comments and docstrings in the Python apps, and documentation in Markdown.

## Conventions the checks rely on

- **A model change is three changes:** the SQLAlchemy model, an Alembic migration in `app/backend/alembic/versions/`, and `docs/database/schema.dbml`. `tests/test_models.py` fails when the model and the `.dbml` disagree.
- **Dates come in as parameters.** Code that depends on the current date takes `today: date` (see `api/elevators/certificate.py` and `api/elevators/views.py`), and tests pass the date they need.
- **Database tests use the `db` or `client` fixture** from `app/backend/tests/conftest.py`. They run on a real Postgres in Docker and roll back after each test. `api.database.engine` and `SessionLocal` point to no database during tests.
- **Endpoints declare their role** with `Depends(require_role(UserRole.X))`. Authentication is provisional (the `X-User-Id` header) until Keycloak is connected; only `get_current_user` will change.
- **The frontend keeps its markup:** existing ids, `aria-*` attributes and texts are covered by the tests and the accessibility audit.
- **`python -m api.seed` empties every table** before loading the sample data. Development only.

## Done means

Every CI job in [.github/workflows/ci.yml](.github/workflows/ci.yml) for the apps you changed passes locally: lint, format, type check, tests and build.
