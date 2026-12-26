"""add catalog-level default warranty policy

Revision ID: d4a7b9c2e610
Revises: f2c8a9d1e630
Create Date: 2026-11-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "d4a7b9c2e610"
down_revision: Union[str, Sequence[str], None] = "f2c8a9d1e630"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing products retain their previous behavior: store warranty, same duration.
    op.add_column(
        "products",
        sa.Column(
            "default_warranty_type",
            sa.String(length=20),
            nullable=False,
            server_default="store",
        ),
    )
    op.add_column(
        "products",
        sa.Column("default_warranty_provider", sa.String(length=150), nullable=True),
    )
    # The old catalog schema required >= 1 month. Keep existing rows valid.
    op.execute("UPDATE products SET warranty_months = 12 WHERE warranty_months IS NULL OR warranty_months < 1")
    op.create_check_constraint(
        "ck_products_default_warranty_policy",
        "products",
        "("
        "(default_warranty_type = 'none' AND warranty_months = 0 AND default_warranty_provider IS NULL) OR "
        "(default_warranty_type = 'store' AND warranty_months >= 1 AND default_warranty_provider IS NULL) OR "
        "(default_warranty_type = 'company' AND warranty_months >= 1 "
        "AND default_warranty_provider IS NOT NULL AND length(trim(default_warranty_provider)) > 0)"
        ")",
    )


def downgrade() -> None:
    op.drop_constraint("ck_products_default_warranty_policy", "products", type_="check")
    op.execute("UPDATE products SET warranty_months = 12 WHERE warranty_months = 0")
    op.drop_column("products", "default_warranty_provider")
    op.drop_column("products", "default_warranty_type")
