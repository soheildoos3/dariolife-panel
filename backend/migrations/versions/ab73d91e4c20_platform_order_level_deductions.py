"""Record platform commission and other deductions at order registration.

Revision ID: ab73d91e4c20
Revises: f6a1d2c3b450
Create Date: 2026-11-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "ab73d91e4c20"
down_revision: Union[str, Sequence[str], None] = "f6a1d2c3b450"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sales_collections",
        sa.Column("platform_commission_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
    )
    op.add_column(
        "sales_collections",
        sa.Column("platform_other_deduction_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        "ck_sales_collection_platform_deductions",
        "sales_collections",
        "platform_commission_amount >= 0 AND platform_other_deduction_amount >= 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_sales_collection_platform_deductions", "sales_collections", type_="check")
    op.drop_column("sales_collections", "platform_other_deduction_amount")
    op.drop_column("sales_collections", "platform_commission_amount")
