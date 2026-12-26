"""Add channel fee rules and grouped/partial marketplace settlements.

Revision ID: e5b6c7d8f901
Revises: d4a7b9c2e610
Create Date: 2026-11-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "e5b6c7d8f901"
down_revision: Union[str, Sequence[str], None] = "d4a7b9c2e610"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sales_invoice_lines",
        sa.Column("estimated_fee_amount", sa.Numeric(18, 2), nullable=True),
    )
    op.add_column(
        "sales_invoice_lines",
        sa.Column("fee_rule_id", sa.BigInteger(), nullable=True),
    )
    op.create_index("ix_sales_invoice_lines_fee_rule_id", "sales_invoice_lines", ["fee_rule_id"])

    op.add_column(
        "sales_collections",
        sa.Column("settled_gross_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
    )
    # Preserve completed legacy settlements when the gross-tracking column is introduced.
    op.execute(
        "UPDATE sales_collections SET settled_gross_amount = amount "
        "WHERE status = 'settled' AND settled_gross_amount = 0"
    )
    op.create_check_constraint(
        "ck_sales_collection_settlement_reconciliation",
        "sales_collections",
        "settled_gross_amount = settled_amount + fee_amount AND settled_gross_amount <= amount",
    )

    op.create_table(
        "channel_fee_rules",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("channel_id", sa.BigInteger(), sa.ForeignKey("sales_channels.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("product_id", sa.BigInteger(), sa.ForeignKey("products.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("variant_id", sa.BigInteger(), sa.ForeignKey("product_variants.id", ondelete="RESTRICT"), nullable=True),
        sa.Column("fee_type", sa.String(20), nullable=False),
        sa.Column("fee_value", sa.Numeric(18, 4), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=True),
        sa.Column("effective_to", sa.Date(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("notes", sa.String(500), nullable=True),
        sa.Column("created_by", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("fee_type IN ('percent', 'fixed_per_unit')", name="ck_channel_fee_rule_type"),
        sa.CheckConstraint("fee_value >= 0", name="ck_channel_fee_rule_value"),
        sa.CheckConstraint("(product_id IS NOT NULL) OR (variant_id IS NULL)", name="ck_channel_fee_rule_variant_scope"),
        sa.CheckConstraint("effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from", name="ck_channel_fee_rule_dates"),
    )
    op.create_index("ix_channel_fee_rules_channel_id", "channel_fee_rules", ["channel_id"])
    op.create_index("ix_channel_fee_rules_product_id", "channel_fee_rules", ["product_id"])
    op.create_index("ix_channel_fee_rules_variant_id", "channel_fee_rules", ["variant_id"])
    op.create_index("ix_channel_fee_rules_effective_from", "channel_fee_rules", ["effective_from"])
    op.create_index("ix_channel_fee_rules_is_active", "channel_fee_rules", ["is_active"])
    op.create_index("ix_channel_fee_rule_lookup", "channel_fee_rules", ["channel_id", "is_active", "effective_from"])
    op.create_foreign_key(
        "fk_sales_invoice_lines_fee_rule_id_channel_fee_rules",
        "sales_invoice_lines", "channel_fee_rules", ["fee_rule_id"], ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "sales_settlement_batches",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("channel", sa.String(50), nullable=False),
        sa.Column("bank_account_id", sa.BigInteger(), sa.ForeignKey("cash_accounts.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("settlement_date", sa.Date(), nullable=False),
        sa.Column("external_reference", sa.String(120), nullable=False),
        sa.Column("gross_amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("fee_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
        sa.Column("net_amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("journal_entry_id", sa.BigInteger(), sa.ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("notes", sa.String(500), nullable=True),
        sa.Column("created_by", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("external_reference", name="uq_sales_settlement_batch_reference"),
        sa.CheckConstraint("gross_amount > 0", name="ck_sales_settlement_batch_gross"),
        sa.CheckConstraint("fee_amount >= 0 AND net_amount >= 0", name="ck_sales_settlement_batch_amounts"),
    )
    op.create_index("ix_sales_settlement_batches_channel", "sales_settlement_batches", ["channel"])
    op.create_index("ix_sales_settlement_batches_bank_account_id", "sales_settlement_batches", ["bank_account_id"])
    op.create_index("ix_sales_settlement_batches_settlement_date", "sales_settlement_batches", ["settlement_date"])
    op.add_column("sales_settlement_batches", sa.Column("commission_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.add_column("sales_settlement_batches", sa.Column("gateway_fee_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.add_column("sales_settlement_batches", sa.Column("other_deduction_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.create_check_constraint(
        "ck_sales_settlement_batch_fee_components", "sales_settlement_batches",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_batch_reconciliation", "sales_settlement_batches",
        "fee_amount = commission_amount + gateway_fee_amount + other_deduction_amount AND gross_amount = fee_amount + net_amount",
    )

    op.create_table(
        "sales_settlement_allocations",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("batch_id", sa.BigInteger(), sa.ForeignKey("sales_settlement_batches.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("collection_id", sa.BigInteger(), sa.ForeignKey("sales_collections.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("gross_amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("fee_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
        sa.Column("net_amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("collection_id", "batch_id", name="uq_sales_settlement_allocation_batch_collection"),
        sa.CheckConstraint("gross_amount > 0 AND fee_amount >= 0 AND net_amount >= 0", name="ck_sales_settlement_allocation_amounts"),
    )
    op.create_index("ix_sales_settlement_allocations_batch_id", "sales_settlement_allocations", ["batch_id"])
    op.create_index("ix_sales_settlement_allocations_collection_id", "sales_settlement_allocations", ["collection_id"])
    op.add_column("sales_settlement_allocations", sa.Column("commission_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.add_column("sales_settlement_allocations", sa.Column("gateway_fee_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.add_column("sales_settlement_allocations", sa.Column("other_deduction_amount", sa.Numeric(18, 2), nullable=False, server_default="0"))
    op.execute("UPDATE sales_settlement_allocations SET commission_amount = fee_amount")
    op.create_check_constraint(
        "ck_sales_settlement_allocation_fee_components", "sales_settlement_allocations",
        "commission_amount >= 0 AND gateway_fee_amount >= 0 AND other_deduction_amount >= 0",
    )
    op.create_check_constraint(
        "ck_sales_settlement_allocation_reconciliation", "sales_settlement_allocations",
        "fee_amount = commission_amount + gateway_fee_amount + other_deduction_amount AND gross_amount = fee_amount + net_amount",
    )

    # Backfill existing batch totals as platform commission when present.
    op.execute("UPDATE sales_settlement_batches SET commission_amount = fee_amount")

def downgrade() -> None:
    op.drop_constraint("ck_sales_settlement_allocation_reconciliation", "sales_settlement_allocations", type_="check")
    op.drop_constraint("ck_sales_settlement_allocation_fee_components", "sales_settlement_allocations", type_="check")
    op.drop_constraint("ck_sales_settlement_batch_reconciliation", "sales_settlement_batches", type_="check")
    op.drop_constraint("ck_sales_settlement_batch_fee_components", "sales_settlement_batches", type_="check")
    op.drop_constraint("ck_sales_collection_settlement_reconciliation", "sales_collections", type_="check")
    op.drop_column("sales_settlement_allocations", "other_deduction_amount")
    op.drop_column("sales_settlement_allocations", "gateway_fee_amount")
    op.drop_column("sales_settlement_allocations", "commission_amount")
    op.drop_column("sales_settlement_batches", "other_deduction_amount")
    op.drop_column("sales_settlement_batches", "gateway_fee_amount")
    op.drop_column("sales_settlement_batches", "commission_amount")
    op.drop_index("ix_sales_settlement_allocations_collection_id", table_name="sales_settlement_allocations")
    op.drop_index("ix_sales_settlement_allocations_batch_id", table_name="sales_settlement_allocations")
    op.drop_table("sales_settlement_allocations")
    op.drop_index("ix_sales_settlement_batches_settlement_date", table_name="sales_settlement_batches")
    op.drop_index("ix_sales_settlement_batches_bank_account_id", table_name="sales_settlement_batches")
    op.drop_index("ix_sales_settlement_batches_channel", table_name="sales_settlement_batches")
    op.drop_table("sales_settlement_batches")
    op.drop_index("ix_channel_fee_rule_lookup", table_name="channel_fee_rules")
    op.drop_index("ix_channel_fee_rules_is_active", table_name="channel_fee_rules")
    op.drop_index("ix_channel_fee_rules_effective_from", table_name="channel_fee_rules")
    op.drop_index("ix_channel_fee_rules_variant_id", table_name="channel_fee_rules")
    op.drop_index("ix_channel_fee_rules_product_id", table_name="channel_fee_rules")
    op.drop_index("ix_channel_fee_rules_channel_id", table_name="channel_fee_rules")
    op.drop_table("channel_fee_rules")
    op.drop_column("sales_collections", "settled_gross_amount")
    op.drop_index("ix_sales_invoice_lines_fee_rule_id", table_name="sales_invoice_lines")
    op.drop_constraint("fk_sales_invoice_lines_fee_rule_id_channel_fee_rules", "sales_invoice_lines", type_="foreignkey")
    op.drop_column("sales_invoice_lines", "fee_rule_id")
    op.drop_column("sales_invoice_lines", "estimated_fee_amount")
