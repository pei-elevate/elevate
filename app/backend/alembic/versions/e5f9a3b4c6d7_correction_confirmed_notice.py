"""notice to the owner when the maintenance company confirms a correction (ELEV-62)

Revision ID: e5f9a3b4c6d7
Revises: d4e8f1a2b3c5
Create Date: 2026-12-06 18:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e5f9a3b4c6d7"
down_revision: str | Sequence[str] | None = "d4e8f1a2b3c5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute("ALTER TYPE notice_type ADD VALUE IF NOT EXISTS 'correction_confirmed'")


def downgrade() -> None:
    """Downgrade schema.

    Postgres cannot drop a value from an enum: the type is rebuilt without it, after removing
    the notices (and their emails) of that type.
    """
    op.execute(
        "DELETE FROM notice_emails WHERE notice_id IN "
        "(SELECT id FROM notices WHERE type = 'correction_confirmed')"
    )
    op.execute("DELETE FROM notices WHERE type = 'correction_confirmed'")
    op.execute("ALTER TYPE notice_type RENAME TO notice_type_old")
    op.execute(
        "CREATE TYPE notice_type AS ENUM "
        "('inspection_due', 'inspection_required', 'missing_registration')"
    )
    op.execute("DROP INDEX IF EXISTS notices_inspection_due_once")
    op.execute(
        "ALTER TABLE notices ALTER COLUMN type TYPE notice_type USING type::text::notice_type"
    )
    op.execute("DROP TYPE notice_type_old")
    op.execute(
        "CREATE UNIQUE INDEX notices_inspection_due_once ON notices "
        "(elevator_id, due_date, days_before) WHERE type = 'inspection_due'"
    )
