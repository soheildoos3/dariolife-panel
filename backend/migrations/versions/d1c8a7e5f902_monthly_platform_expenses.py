"""Monthly aggregated marketplace expenses and wallet reconciliation.

Revision ID: d1c8a7e5f902
Revises: c7e2a96b4d10
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "d1c8a7e5f902"
down_revision: Union[str, Sequence[str], None] = "c7e2a96b4d10"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "platform_expense_batches",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("supplier_id", sa.BigInteger(), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("statement_reference", sa.String(length=120), nullable=True),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("total_amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("paid_amount", sa.Numeric(18, 2), server_default="0", nullable=False),
        sa.Column("journal_entry_id", sa.BigInteger(), nullable=True),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("total_amount > 0", name="ck_platform_expense_batch_total_positive"),
        sa.CheckConstraint("paid_amount >= 0 AND paid_amount <= total_amount", name="ck_platform_expense_batch_paid_range"),
        sa.ForeignKeyConstraint(["supplier_id"], ["suppliers.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["journal_entry_id"], ["journal_entries.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("supplier_id", "period_start", name="uq_platform_expense_supplier_period"),
    )
    op.create_index("ix_platform_expense_batches_supplier_id", "platform_expense_batches", ["supplier_id"])
    op.create_index("ix_platform_expense_batches_period_start", "platform_expense_batches", ["period_start"])
    op.create_index("ix_platform_expense_batches_period_end", "platform_expense_batches", ["period_end"])
    op.create_index("ix_platform_expense_batch_period", "platform_expense_batches", ["period_start", "period_end"])

    op.create_table(
        "platform_expense_batch_lines",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("batch_id", sa.BigInteger(), nullable=False),
        sa.Column("category_id", sa.BigInteger(), nullable=False),
        sa.Column("amount", sa.Numeric(18, 2), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_platform_expense_batch_line_positive"),
        sa.ForeignKeyConstraint(["batch_id"], ["platform_expense_batches.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["category_id"], ["expense_categories.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("batch_id", "category_id", name="uq_platform_expense_batch_category"),
    )
    op.create_index("ix_platform_expense_batch_lines_batch_id", "platform_expense_batch_lines", ["batch_id"])
    op.create_index("ix_platform_expense_batch_lines_category_id", "platform_expense_batch_lines", ["category_id"])

    op.create_table(
        "platform_expense_batch_payments",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("batch_id", sa.BigInteger(), nullable=False),
        sa.Column("cash_account_id", sa.BigInteger(), nullable=False),
        sa.Column("amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("date_is_estimated", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("external_reference", sa.String(length=120), nullable=False),
        sa.Column("journal_entry_id", sa.BigInteger(), nullable=True),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_platform_expense_batch_payment_positive"),
        sa.ForeignKeyConstraint(["batch_id"], ["platform_expense_batches.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["cash_account_id"], ["cash_accounts.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["journal_entry_id"], ["journal_entries.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("external_reference", name="uq_platform_expense_batch_payment_reference"),
    )
    op.create_index("ix_platform_expense_batch_payments_batch_id", "platform_expense_batch_payments", ["batch_id"])
    op.create_index("ix_platform_expense_batch_payments_cash_account_id", "platform_expense_batch_payments", ["cash_account_id"])

    op.create_table(
        "platform_wallet_reconciliations",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("cash_account_id", sa.BigInteger(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("book_balance", sa.Numeric(18, 2), nullable=False),
        sa.Column("actual_balance", sa.Numeric(18, 2), nullable=False),
        sa.Column("difference", sa.Numeric(18, 2), nullable=False),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("actual_balance >= 0", name="ck_platform_wallet_reconciliation_actual_nonnegative"),
        sa.ForeignKeyConstraint(["cash_account_id"], ["cash_accounts.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("cash_account_id", "period_end", name="uq_platform_wallet_reconciliation_period"),
    )
    op.create_index("ix_platform_wallet_reconciliations_cash_account_id", "platform_wallet_reconciliations", ["cash_account_id"])
    op.create_index("ix_platform_wallet_reconciliations_period_end", "platform_wallet_reconciliations", ["period_end"])

    # Extend the operational-source idempotency index for the two new monthly flows.
    op.drop_index("uq_journal_operational_source", table_name="journal_entries")
    op.create_index(
        "uq_journal_operational_source",
        "journal_entries",
        ["source_type", "source_id"],
        unique=True,
        postgresql_where=sa.text(
            "source_type IN ('payroll_run','payroll_payment','labor_payout','supplier_payment',"
            "'expense_payment','customer_refund','sales_collection','sales_settlement','business_expense',"
            "'cash_transfer','sales_settlement_batch','platform_expense_batch','platform_expense_batch_payment') "
            "AND source_id IS NOT NULL"
        ),
    )


def downgrade() -> None:
    op.drop_index("uq_journal_operational_source", table_name="journal_entries")
    op.create_index(
        "uq_journal_operational_source",
        "journal_entries",
        ["source_type", "source_id"],
        unique=True,
        postgresql_where=sa.text(
            "source_type IN ('payroll_run','payroll_payment','labor_payout','supplier_payment',"
            "'expense_payment','customer_refund','sales_collection','sales_settlement','business_expense','cash_transfer') "
            "AND source_id IS NOT NULL"
        ),
    )
    op.drop_index("ix_platform_wallet_reconciliations_period_end", table_name="platform_wallet_reconciliations")
    op.drop_index("ix_platform_wallet_reconciliations_cash_account_id", table_name="platform_wallet_reconciliations")
    op.drop_table("platform_wallet_reconciliations")
    op.drop_index("ix_platform_expense_batch_payments_cash_account_id", table_name="platform_expense_batch_payments")
    op.drop_index("ix_platform_expense_batch_payments_batch_id", table_name="platform_expense_batch_payments")
    op.drop_table("platform_expense_batch_payments")
    op.drop_index("ix_platform_expense_batch_lines_category_id", table_name="platform_expense_batch_lines")
    op.drop_index("ix_platform_expense_batch_lines_batch_id", table_name="platform_expense_batch_lines")
    op.drop_table("platform_expense_batch_lines")
    op.drop_index("ix_platform_expense_batch_period", table_name="platform_expense_batches")
    op.drop_index("ix_platform_expense_batches_period_end", table_name="platform_expense_batches")
    op.drop_index("ix_platform_expense_batches_period_start", table_name="platform_expense_batches")
    op.drop_index("ix_platform_expense_batches_supplier_id", table_name="platform_expense_batches")
    op.drop_table("platform_expense_batches")
