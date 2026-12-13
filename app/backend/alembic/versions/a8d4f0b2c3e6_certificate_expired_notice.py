"""notice to the owner when the certificate expires without an inspection requested (ELEV-89)

Revision ID: a8d4f0b2c3e6
Revises: a7c3e5f9b1d2
Create Date: 2026-12-13 12:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a8d4f0b2c3e6"
down_revision: str | Sequence[str] | None = "a7c3e5f9b1d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    The follow-up unique index (type, elevator_id, due_date) already keeps this notice to one per
    certificate: it has a deadline (due_date = the end of the certificate) and no threshold.
    """
    op.execute("ALTER TYPE notice_type ADD VALUE IF NOT EXISTS 'certificate_expired'")


def downgrade() -> None:
    """Downgrade schema.

    Postgres cannot drop a value from an enum: the type is rebuilt without it, after removing the
    notices (and their emails) of that type.
    """
    op.execute(
        "DELETE FROM notice_emails WHERE notice_id IN "
        "(SELECT id FROM notices WHERE type = 'certificate_expired')"
    )
    op.execute("DELETE FROM notices WHERE type = 'certificate_expired'")
    op.execute("DROP INDEX IF EXISTS notices_inspection_due_once")
    op.execute("ALTER TYPE notice_type RENAME TO notice_type_old")
    op.execute(
        "CREATE TYPE notice_type AS ENUM ('inspection_due', 'inspection_required', "
        "'missing_registration', 'correction_confirmed', 'correction_overdue', "
        "'reinspection_deadline')"
    )
    op.execute(
        "ALTER TABLE notices ALTER COLUMN type TYPE notice_type USING type::text::notice_type"
    )
    op.execute("DROP TYPE notice_type_old")
    op.execute(
        "CREATE UNIQUE INDEX notices_inspection_due_once ON notices "
        "(elevator_id, due_date, days_before) WHERE type = 'inspection_due'"
    )
