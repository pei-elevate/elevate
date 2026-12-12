"""unaccent and an index on requests by elevator, for the elevator list in SQL (ELEV-94)

Revision ID: a7c3e5f9b1d2
Revises: f6a1b2c3d4e5
Create Date: 2026-12-12 18:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7c3e5f9b1d2"
down_revision: str | Sequence[str] | None = "f6a1b2c3d4e5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    The elevator list searches without accents, so "sao" finds "São Bernardo". unaccent comes
    with Postgres (contrib); creating it needs the CREATE privilege on the database.
    """
    op.execute("CREATE EXTENSION IF NOT EXISTS unaccent")
    # The list looks up the latest request and the last inspection once per elevator.
    op.create_index(
        "inspection_requests_elevator_latest",
        "inspection_requests",
        ["elevator_id", "submitted_at", "id"],
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("inspection_requests_elevator_latest", table_name="inspection_requests")
    op.execute("DROP EXTENSION IF EXISTS unaccent")
