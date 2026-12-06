"""what the maintenance company corrected on a failed inspection, and when (ELEV-62)

Revision ID: d4e8f1a2b3c5
Revises: b7d2e9f4a1c8
Create Date: 2026-12-06 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d4e8f1a2b3c5"
down_revision: str | Sequence[str] | None = "b7d2e9f4a1c8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("inspections", sa.Column("correction_notes", sa.Text(), nullable=True))
    op.add_column("inspections", sa.Column("resolved_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("inspections", "resolved_at")
    op.drop_column("inspections", "correction_notes")
