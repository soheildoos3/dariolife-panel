"""Add effective operation date/time to stock movements.

Revision ID: c8f4a1d29e70
Revises: b5c6d7e8f901
"""
from alembic import op
import sqlalchemy as sa

revision = "c8f4a1d29e70"
down_revision = "b5c6d7e8f901"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "stock_movements",
        sa.Column("event_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Preserve historical behavior for every existing row.
    op.execute("UPDATE stock_movements SET event_at = created_at WHERE event_at IS NULL")
    op.alter_column(
        "stock_movements", "event_at",
        existing_type=sa.DateTime(timezone=True), nullable=False,
        server_default=sa.text("now()"),
    )
    op.create_index("ix_stock_movements_event_at", "stock_movements", ["event_at"])


def downgrade() -> None:
    op.drop_index("ix_stock_movements_event_at", table_name="stock_movements")
    op.drop_column("stock_movements", "event_at")
