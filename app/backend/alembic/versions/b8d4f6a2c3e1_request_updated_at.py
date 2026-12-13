"""When each inspection request last changed, for the owner's dashboard (ELEV-87)

Revision ID: b8d4f6a2c3e1
Revises: a7c3e5f9b1d2
Create Date: 2026-12-13 19:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b8d4f6a2c3e1"
down_revision: str | Sequence[str] | None = "a7c3e5f9b1d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    The requests that already exist did not record when they were scheduled. A completed one
    takes the moment its result was recorded, and any other one the moment it arrived. The
    database records inspections.created_at in UTC, and updated_at is in Aveiro's local time,
    like submitted_at.
    """
    op.add_column("inspection_requests", sa.Column("updated_at", sa.DateTime(), nullable=True))
    op.execute(
        """
        UPDATE inspection_requests AS r
        SET updated_at = GREATEST(
            r.submitted_at,
            COALESCE(
                i.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Lisbon', r.submitted_at
            )
        )
        FROM inspection_requests AS s
        LEFT JOIN inspections AS i ON i.request_id = s.id
        WHERE s.id = r.id
        """
    )
    op.alter_column("inspection_requests", "updated_at", nullable=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("inspection_requests", "updated_at")
