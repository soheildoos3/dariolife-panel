"""Add detailed marketplace deduction categories to grouped settlements.

Revision ID: f6a1d2c3b450
Revises: 42f478096c89
Create Date: 2026-11-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "f6a1d2c3b450"
down_revision: Union[str, Sequence[str], None] = "42f478096c89"
branch_labels = None
depends_on = None


NEW_FEE_COLUMNS = (
    "storage_fee_amount",
    "processing_fee_amount",
    "packaging_fee_amount",
    "return_fee_amount",
    "other_platform_fee_amount",
)


def _fee_expression() -> str:
    return (
        "commission_amount + gateway_fee_amount + storage_fee_amount + processing_fee_amount "
        "+ packaging_fee_amount + return_fee_amount + other_platform_fee_amount + other_deduction_amount"
    )


def upgrade() -> None:
    for table in ("sales_settlement_batches", "sales_settlement_allocations"):
        op.drop_constraint(
            "ck_sales_settlement_batch_reconciliation" if table.endswith("batches") else "ck_sales_settlement_allocation_reconciliation",
            table,
            type_="check",
        )
        op.drop_constraint(
            "ck_sales_settlement_batch_fee_components" if table.endswith("batches") else "ck_sales_settlement_allocation_fee_components",
            table,
            type_="check",
        )
        for column in NEW_FEE_COLUMNS:
            op.add_column(
                table,
                sa.Column(column, sa.Numeric(18, 2), nullable=False, server_default="0"),
            )

    fee_expr = _fee_expression()
    op.create_check_constraint(
        "ck_sales_settlement_batch_fee_components",
        "sales_settlement_batches",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND storage_fee_amount >= 0 "
        "AND processing_fee_amount >= 0 AND packaging_fee_amount >= 0 AND return_fee_amount >= 0 "
        "AND other_platform_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_batch_reconciliation",
        "sales_settlement_batches",
        f"fee_amount = {fee_expr} AND gross_amount = fee_amount + net_amount",
    )
    op.create_check_constraint(
        "ck_sales_settlement_allocation_fee_components",
        "sales_settlement_allocations",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND storage_fee_amount >= 0 "
        "AND processing_fee_amount >= 0 AND packaging_fee_amount >= 0 AND return_fee_amount >= 0 "
        "AND other_platform_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_allocation_reconciliation",
        "sales_settlement_allocations",
        f"fee_amount = {fee_expr} AND gross_amount = fee_amount + net_amount",
    )


def downgrade() -> None:
    op.drop_constraint("ck_sales_settlement_allocation_reconciliation", "sales_settlement_allocations", type_="check")
    op.drop_constraint("ck_sales_settlement_allocation_fee_components", "sales_settlement_allocations", type_="check")
    op.drop_constraint("ck_sales_settlement_batch_reconciliation", "sales_settlement_batches", type_="check")
    op.drop_constraint("ck_sales_settlement_batch_fee_components", "sales_settlement_batches", type_="check")

    for table in ("sales_settlement_batches", "sales_settlement_allocations"):
        for column in reversed(NEW_FEE_COLUMNS):
            op.drop_column(table, column)

    op.create_check_constraint(
        "ck_sales_settlement_batch_fee_components",
        "sales_settlement_batches",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_batch_reconciliation",
        "sales_settlement_batches",
        "fee_amount = commission_amount + gateway_fee_amount + other_deduction_amount AND gross_amount = fee_amount + net_amount",
    )
    op.create_check_constraint(
        "ck_sales_settlement_allocation_fee_components",
        "sales_settlement_allocations",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_allocation_reconciliation",
        "sales_settlement_allocations",
        "fee_amount = commission_amount + gateway_fee_amount + other_deduction_amount AND gross_amount = fee_amount + net_amount",
    )
