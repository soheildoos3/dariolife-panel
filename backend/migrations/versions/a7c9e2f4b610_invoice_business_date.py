"""add invoice business date for backdated sales

Revision ID: a7c9e2f4b610
Revises: e5b6c7d8f901
Create Date: 2026-11-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "a7c9e2f4b610"
down_revision: Union[str, Sequence[str], None] = "e5b6c7d8f901"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sales_invoices",
        sa.Column("invoice_date", sa.Date(), nullable=False, server_default=sa.text("CURRENT_DATE")),
    )
    op.create_index("ix_sales_invoices_invoice_date", "sales_invoices", ["invoice_date"])


def downgrade() -> None:
    op.drop_index("ix_sales_invoices_invoice_date", table_name="sales_invoices")
    op.drop_column("sales_invoices", "invoice_date")
