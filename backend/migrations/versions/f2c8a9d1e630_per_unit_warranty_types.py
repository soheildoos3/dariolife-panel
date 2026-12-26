"""add per-unit warranty type and external provider

Revision ID: f2c8a9d1e630
Revises: d61f2a7c8e40
Create Date: 2026-11-08
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "f2c8a9d1e630"
down_revision: Union[str, Sequence[str], None] = "c8f4a1d29e70"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing serialized units keep their current store-warranty behavior.
    op.add_column(
        "warranties",
        sa.Column("warranty_type", sa.String(length=20), nullable=False, server_default="store"),
    )
    op.add_column(
        "warranties",
        sa.Column("warranty_provider", sa.String(length=150), nullable=True),
    )
    op.alter_column("warranties", "status", type_=sa.String(length=24))
    op.create_index("ix_warranties_warranty_type", "warranties", ["warranty_type"])
    op.create_check_constraint(
        "ck_warranties_warranty_type",
        "warranties",
        "warranty_type IN ('store', 'company', 'none')",
    )
    op.create_check_constraint(
        "ck_warranties_warranty_months_by_type",
        "warranties",
        "(warranty_type = 'none' AND warranty_months = 0) OR "
        "(warranty_type IN ('store', 'company') AND warranty_months >= 1)",
    )
    op.create_check_constraint(
        "ck_warranties_company_provider",
        "warranties",
        "warranty_type <> 'company' OR "
        "(warranty_provider IS NOT NULL AND length(trim(warranty_provider)) > 0)",
    )


def downgrade() -> None:
    op.drop_constraint("ck_warranties_company_provider", "warranties", type_="check")
    op.drop_constraint("ck_warranties_warranty_months_by_type", "warranties", type_="check")
    op.drop_constraint("ck_warranties_warranty_type", "warranties", type_="check")
    op.drop_index("ix_warranties_warranty_type", table_name="warranties")
    op.alter_column("warranties", "status", type_=sa.String(length=20))
    op.drop_column("warranties", "warranty_provider")
    op.drop_column("warranties", "warranty_type")
