"""Move production cost entry to product details and support variant overrides.

Revision ID: f9a2c4d6e810
Revises: f8a1c2d3e4b5
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "f9a2c4d6e810"
down_revision: Union[str, Sequence[str], None] = "f8a1c2d3e4b5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A NULL variant cost deliberately means "inherit products.production_cost".
    op.add_column(
        "product_variants",
        sa.Column("production_cost", sa.Numeric(15, 2), nullable=True),
    )

    # Keep products.production_cost untouched: it is the existing, already
    # calculated base amount. The former breakdown is no longer part of the UI.
    op.drop_column("products", "production_cost_mode")
    op.drop_column("products", "production_cost_items")
    op.drop_column("products", "production_cost_manual")


def downgrade() -> None:
    # Restore the former columns as a manual-cost representation. Product base
    # amounts remain preserved in products.production_cost.
    op.add_column(
        "products",
        sa.Column("production_cost_mode", sa.String(20), nullable=False, server_default="manual"),
    )
    op.add_column(
        "products",
        sa.Column(
            "production_cost_items",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "products",
        sa.Column("production_cost_manual", sa.Numeric(15, 2), nullable=False, server_default="0"),
    )
    op.execute(sa.text("UPDATE products SET production_cost_manual = production_cost"))
    op.drop_column("product_variants", "production_cost")
