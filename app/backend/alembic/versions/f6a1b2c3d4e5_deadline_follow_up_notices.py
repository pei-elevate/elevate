"""notices of the deadline follow-up of a failed inspection (ELEV-76)

Revision ID: f6a1b2c3d4e5
Revises: e5f9a3b4c6d7
Create Date: 2026-12-06 22:30:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f6a1b2c3d4e5"
down_revision: str | Sequence[str] | None = "e5f9a3b4c6d7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_TYPES = ("correction_overdue", "reinspection_deadline")


def upgrade() -> None:
    """Upgrade schema.

    The index does not name the new types: a new enum value cannot be used in the transaction that
    adds it. The follow-ups are the notices with a deadline and no threshold (the reminders of
    inspection_due always have both), and type is part of the key.
    """
    for value in NEW_TYPES:
        op.execute(f"ALTER TYPE notice_type ADD VALUE IF NOT EXISTS '{value}'")
    op.execute(
        "CREATE UNIQUE INDEX notices_deadline_follow_up_once ON notices "
        "(type, elevator_id, due_date) "
        "WHERE due_date IS NOT NULL AND days_before IS NULL"
    )


def downgrade() -> None:
    """Downgrade schema.

    Postgres cannot drop a value from an enum: the type is rebuilt without them, after removing
    the notices (and their emails) of those types.
    """
    op.execute("DROP INDEX IF EXISTS notices_deadline_follow_up_once")
    op.execute(
        "DELETE FROM notice_emails WHERE notice_id IN "
        "(SELECT id FROM notices WHERE type IN ('correction_overdue', 'reinspection_deadline'))"
    )
    op.execute("DELETE FROM notices WHERE type IN ('correction_overdue', 'reinspection_deadline')")
    op.execute("DROP INDEX IF EXISTS notices_inspection_due_once")
    op.execute("ALTER TYPE notice_type RENAME TO notice_type_old")
    op.execute(
        "CREATE TYPE notice_type AS ENUM "
        "('inspection_due', 'inspection_required', 'missing_registration', 'correction_confirmed')"
    )
    op.execute(
        "ALTER TABLE notices ALTER COLUMN type TYPE notice_type USING type::text::notice_type"
    )
    op.execute("DROP TYPE notice_type_old")
    op.execute(
        "CREATE UNIQUE INDEX notices_inspection_due_once ON notices "
        "(elevator_id, due_date, days_before) WHERE type = 'inspection_due'"
    )
