"""inspection reminders: notices.due_date, notices.days_before and notice_emails

Revision ID: b7d2e9f4a1c8
Revises: a3f1c2d4e5b6
Create Date: 2026-11-29 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7d2e9f4a1c8"
down_revision: str | Sequence[str] | None = "a3f1c2d4e5b6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

email_status = postgresql.ENUM("pending", "sent", "failed", name="email_status", create_type=False)


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("notices", sa.Column("due_date", sa.Date(), nullable=True))
    op.add_column("notices", sa.Column("days_before", sa.SmallInteger(), nullable=True))
    op.create_index(
        "notices_inspection_due_once",
        "notices",
        ["elevator_id", "due_date", "days_before"],
        unique=True,
        postgresql_where=sa.text("type = 'inspection_due'"),
    )

    email_status.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "notice_emails",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("notice_id", sa.Integer(), nullable=False),
        sa.Column("to_address", sa.String(), nullable=False),
        sa.Column("status", email_status, server_default="pending", nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["notice_id"], ["notices.id"]),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("notice_emails")
    email_status.drop(op.get_bind(), checkfirst=True)
    op.drop_index("notices_inspection_due_once", table_name="notices")
    op.drop_column("notices", "days_before")
    op.drop_column("notices", "due_date")
