"""Make stock transfers reservable, cancellable and auditable.

Revision ID: c4d9e2f7a631
Revises: d1c8a7e5f902
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "c4d9e2f7a631"
down_revision: Union[str, Sequence[str], None] = "d1c8a7e5f902"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "stock_transfers",
        sa.Column("request_token", sa.String(length=64), nullable=True),
    )
    op.create_index(
        "ix_stock_transfers_request_token",
        "stock_transfers",
        ["request_token"],
        unique=True,
    )
    op.add_column(
        "stock_transfers",
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "stock_transfers",
        sa.Column("cancelled_by", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "stock_transfers",
        sa.Column("cancellation_reason", sa.String(length=500), nullable=True),
    )
    op.create_foreign_key(
        "fk_stock_transfers_cancelled_by_users",
        "stock_transfers",
        "users",
        ["cancelled_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_stock_transfers_cancelled_by",
        "stock_transfers",
        ["cancelled_by"],
    )
    op.create_index(
        "ix_stock_transfers_status_id",
        "stock_transfers",
        ["status", "id"],
    )
    # A transfer request can own only one active reservation. The predicate is
    # deliberately narrow so sales and other reservation workflows are unaffected.
    op.create_index(
        "uq_stock_reservations_active_transfer",
        "stock_reservations",
        ["reference_id"],
        unique=True,
        postgresql_where=sa.text(
            "reference_type = 'stock_transfer' AND status = 'active' AND reference_id IS NOT NULL"
        ),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_stock_reservations_active_transfer",
        table_name="stock_reservations",
    )
    op.drop_index("ix_stock_transfers_status_id", table_name="stock_transfers")
    op.drop_index("ix_stock_transfers_cancelled_by", table_name="stock_transfers")
    op.drop_constraint(
        "fk_stock_transfers_cancelled_by_users",
        "stock_transfers",
        type_="foreignkey",
    )
    op.drop_column("stock_transfers", "cancellation_reason")
    op.drop_index("ix_stock_transfers_request_token", table_name="stock_transfers")
    op.drop_column("stock_transfers", "request_token")
    op.drop_column("stock_transfers", "cancelled_by")
    op.drop_column("stock_transfers", "cancelled_at")
