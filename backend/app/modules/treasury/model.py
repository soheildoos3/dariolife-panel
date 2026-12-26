"""Sub-ledgers for cash/bank, suppliers, expenses and merchant settlements."""
from __future__ import annotations
from datetime import date,datetime
from decimal import Decimal
from sqlalchemy import BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Index, func
from sqlalchemy.orm import Mapped,mapped_column
from app.db.base import Base

class CashAccount(Base):
    __tablename__='cash_accounts'
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    name:Mapped[str]=mapped_column(String(120),nullable=False)
    kind:Mapped[str]=mapped_column(String(20),nullable=False) # bank/cash/platform_wallet
    account_code:Mapped[str]=mapped_column(String(50),nullable=False,unique=True)
    is_active:Mapped[bool]=mapped_column(Boolean,nullable=False,server_default='true')
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)

class Supplier(Base):
    __tablename__='suppliers'
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    code:Mapped[str]=mapped_column(String(50),nullable=False,unique=True)
    name:Mapped[str]=mapped_column(String(160),nullable=False,index=True)
    phone:Mapped[str|None]=mapped_column(String(40))
    contact_details:Mapped[str|None]=mapped_column(Text)
    active:Mapped[bool]=mapped_column(Boolean,nullable=False,server_default='true')
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)

class ExpenseCategory(Base):
    __tablename__='expense_categories'
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    code:Mapped[str]=mapped_column(String(50),nullable=False,unique=True)
    name:Mapped[str]=mapped_column(String(120),nullable=False)
    expense_account_code:Mapped[str]=mapped_column(String(50),nullable=False)
    active:Mapped[bool]=mapped_column(Boolean,nullable=False,server_default='true')

class BusinessExpense(Base):
    __tablename__='business_expenses'
    __table_args__=(CheckConstraint('amount > 0',name='ck_expense_amount_positive'),)
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    category_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('expense_categories.id',ondelete='RESTRICT'),nullable=False,index=True)
    supplier_id:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('suppliers.id',ondelete='RESTRICT'),index=True)
    description:Mapped[str]=mapped_column(String(500),nullable=False)
    expense_date:Mapped[date]=mapped_column(Date,nullable=False,index=True)
    # Optional scheduling date; expense recognition stays on expense_date.
    due_on:Mapped[date|None]=mapped_column(Date,nullable=True,index=True)
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    paid_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    status:Mapped[str]=mapped_column(String(20),nullable=False,server_default='posted')
    journal_entry_id:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'))
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)

class ExpensePayment(Base):
    __tablename__='expense_payments'
    __table_args__=(UniqueConstraint('external_reference',name='uq_expense_payment_reference'),CheckConstraint('amount > 0',name='ck_expense_payment_amount'))
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    expense_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('business_expenses.id',ondelete='RESTRICT'),nullable=False,index=True)
    bank_account_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'),nullable=False)
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    paid_on:Mapped[date]=mapped_column(Date,nullable=False)
    external_reference:Mapped[str]=mapped_column(String(120),nullable=False)
    journal_entry_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'),nullable=False)
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)

class PlatformExpenseBatch(Base):
    """One monthly summary of variable charges reported by a marketplace."""
    __tablename__ = "platform_expense_batches"
    __table_args__ = (
        UniqueConstraint("supplier_id", "period_start", name="uq_platform_expense_supplier_period"),
        CheckConstraint("total_amount > 0", name="ck_platform_expense_batch_total_positive"),
        CheckConstraint("paid_amount >= 0 AND paid_amount <= total_amount", name="ck_platform_expense_batch_paid_range"),
        Index("ix_platform_expense_batch_period", "period_start", "period_end"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    supplier_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("suppliers.id", ondelete="RESTRICT"), nullable=False, index=True)
    period_start: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    period_end: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    statement_reference: Mapped[str | None] = mapped_column(String(120))
    notes: Mapped[str | None] = mapped_column(String(500))
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    paid_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    journal_entry_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("journal_entries.id", ondelete="RESTRICT"))
    created_by: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PlatformExpenseBatchLine(Base):
    __tablename__ = "platform_expense_batch_lines"
    __table_args__ = (
        UniqueConstraint("batch_id", "category_id", name="uq_platform_expense_batch_category"),
        CheckConstraint("amount > 0", name="ck_platform_expense_batch_line_positive"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("platform_expense_batches.id", ondelete="RESTRICT"), nullable=False, index=True)
    category_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("expense_categories.id", ondelete="RESTRICT"), nullable=False, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)


class PlatformExpenseBatchPayment(Base):
    __tablename__ = "platform_expense_batch_payments"
    __table_args__ = (
        UniqueConstraint("external_reference", name="uq_platform_expense_batch_payment_reference"),
        CheckConstraint("amount > 0", name="ck_platform_expense_batch_payment_positive"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("platform_expense_batches.id", ondelete="RESTRICT"), nullable=False, index=True)
    cash_account_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("cash_accounts.id", ondelete="RESTRICT"), nullable=False, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    date_is_estimated: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    external_reference: Mapped[str] = mapped_column(String(120), nullable=False)
    journal_entry_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("journal_entries.id", ondelete="RESTRICT"))
    created_by: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PlatformWalletReconciliation(Base):
    """Month-end snapshot comparing platform wallet statement with the GL balance."""
    __tablename__ = "platform_wallet_reconciliations"
    __table_args__ = (
        UniqueConstraint("cash_account_id", "period_end", name="uq_platform_wallet_reconciliation_period"),
        CheckConstraint("actual_balance >= 0", name="ck_platform_wallet_reconciliation_actual_nonnegative"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    cash_account_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("cash_accounts.id", ondelete="RESTRICT"), nullable=False, index=True)
    period_end: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    book_balance: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    actual_balance: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    difference: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500))
    created_by: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class SalesCollection(Base):
    __tablename__='sales_collections'
    __table_args__=(
        UniqueConstraint('external_reference',name='uq_sales_collection_reference'),
        CheckConstraint('amount > 0',name='ck_sales_collection_positive'),
        CheckConstraint('settled_gross_amount = settled_amount + fee_amount AND settled_gross_amount <= amount',name='ck_sales_collection_settlement_reconciliation'),
        CheckConstraint('platform_commission_amount >= 0 AND platform_other_deduction_amount >= 0', name='ck_sales_collection_platform_deductions'),
    )
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    invoice_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('sales_invoices.id',ondelete='RESTRICT'),nullable=False,index=True)
    installment_id:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('invoice_installments.id',ondelete='RESTRICT'),index=True)
    channel:Mapped[str]=mapped_column(String(50),nullable=False) # direct/gateway/digikala/snappay/other
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    # Order-level deductions are recorded when the platform receivable is created.
    # `amount` is the net amount still expected from the platform after these deductions.
    platform_commission_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    platform_other_deduction_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    collected_on:Mapped[date]=mapped_column(Date,nullable=False)
    due_on:Mapped[date|None]=mapped_column(Date)
    external_reference:Mapped[str]=mapped_column(String(120),nullable=False)
    status:Mapped[str]=mapped_column(String(20),nullable=False,server_default='pending')
    settled_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    settled_gross_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    fee_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    settlement_date:Mapped[date|None]=mapped_column(Date)
    settlement_reference:Mapped[str|None]=mapped_column(String(120),unique=True)
    cash_account_id:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'))
    journal_entry_id:Mapped[int|None]=mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'))
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)

class InvoiceInstallment(Base):
    __tablename__='invoice_installments'
    __table_args__=(UniqueConstraint('invoice_id','sequence',name='uq_installment_sequence'),CheckConstraint('amount > 0',name='ck_installment_positive'))
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    invoice_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('sales_invoices.id',ondelete='RESTRICT'),nullable=False,index=True)
    sequence:Mapped[int]=mapped_column(Integer,nullable=False)
    due_on:Mapped[date]=mapped_column(Date,nullable=False,index=True)
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    paid_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')

class Customer(Base):
    __tablename__='customers'
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    code:Mapped[str]=mapped_column(String(50),nullable=False,unique=True)
    name:Mapped[str]=mapped_column(String(160),nullable=False,index=True)
    phone:Mapped[str|None]=mapped_column(String(40),index=True)
    notes:Mapped[str|None]=mapped_column(Text)
    active:Mapped[bool]=mapped_column(Boolean,nullable=False,server_default='true')
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)

class CustomerRefund(Base):
    __tablename__='customer_refunds'
    __table_args__=(UniqueConstraint('external_reference',name='uq_customer_refund_reference'),CheckConstraint('amount > 0',name='ck_customer_refund_amount'))
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    return_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('sales_returns.id',ondelete='RESTRICT'),nullable=False,index=True)
    bank_account_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'),nullable=False)
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    paid_on:Mapped[date]=mapped_column(Date,nullable=False)
    external_reference:Mapped[str]=mapped_column(String(120),nullable=False)
    journal_entry_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'),nullable=False)
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)


class CashTransfer(Base):
    """Independent cash-to-cash movement; never recognized as revenue/expense."""
    __tablename__ = 'cash_transfers'
    __table_args__ = (
        UniqueConstraint('external_reference',name='uq_cash_transfer_reference'),
        CheckConstraint('amount > 0',name='ck_cash_transfer_amount_positive'),
        CheckConstraint('fee_amount >= 0 AND fee_amount < amount',name='ck_cash_transfer_fee_valid'),
        CheckConstraint('source_cash_id <> target_cash_id',name='ck_cash_transfer_distinct_accounts'),
    )
    id:Mapped[int]=mapped_column(BigInteger,primary_key=True,autoincrement=True)
    source_cash_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'),nullable=False,index=True)
    target_cash_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('cash_accounts.id',ondelete='RESTRICT'),nullable=False,index=True)
    amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False)
    fee_amount:Mapped[Decimal]=mapped_column(Numeric(18,2),nullable=False,server_default='0')
    transferred_on:Mapped[date]=mapped_column(Date,nullable=False,index=True)
    external_reference:Mapped[str]=mapped_column(String(120),nullable=False)
    description:Mapped[str]=mapped_column(String(500),nullable=False)
    journal_entry_id:Mapped[int]=mapped_column(BigInteger,ForeignKey('journal_entries.id',ondelete='RESTRICT'),nullable=False)
    created_by:Mapped[int]=mapped_column(BigInteger,ForeignKey('users.id',ondelete='RESTRICT'),nullable=False)
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now(),nullable=False)


class ChannelFeeRule(Base):
    """Versioned marketplace/payment-channel fee rule used only as an estimate."""
    __tablename__ = "channel_fee_rules"
    __table_args__ = (
        CheckConstraint("fee_type IN ('percent', 'fixed_per_unit')", name="ck_channel_fee_rule_type"),
        CheckConstraint("fee_value >= 0", name="ck_channel_fee_rule_value"),
        CheckConstraint("(product_id IS NOT NULL) OR (variant_id IS NULL)", name="ck_channel_fee_rule_variant_scope"),
        CheckConstraint("effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from", name="ck_channel_fee_rule_dates"),
        Index("ix_channel_fee_rule_lookup", "channel_id", "is_active", "effective_from"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    channel_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("sales_channels.id", ondelete="RESTRICT"), nullable=False, index=True)
    product_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=True, index=True)
    variant_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("product_variants.id", ondelete="RESTRICT"), nullable=True, index=True)
    fee_type: Mapped[str] = mapped_column(String(20), nullable=False)
    fee_value: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true", index=True)
    notes: Mapped[str | None] = mapped_column(String(500))
    created_by: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class SalesSettlementBatch(Base):
    __tablename__ = "sales_settlement_batches"
    __table_args__ = (
        UniqueConstraint("external_reference", name="uq_sales_settlement_batch_reference"),
        CheckConstraint("gross_amount > 0", name="ck_sales_settlement_batch_gross"),
        CheckConstraint("fee_amount >= 0 AND net_amount >= 0", name="ck_sales_settlement_batch_amounts"),
        CheckConstraint(
            "commission_amount >= 0 AND gateway_fee_amount >= 0 AND storage_fee_amount >= 0 "
            "AND processing_fee_amount >= 0 AND packaging_fee_amount >= 0 AND return_fee_amount >= 0 "
            "AND other_platform_fee_amount >= 0 AND other_deduction_amount >= 0",
            name="ck_sales_settlement_batch_fee_components",
        ),
        CheckConstraint(
            "fee_amount = commission_amount + gateway_fee_amount + storage_fee_amount + processing_fee_amount "
            "+ packaging_fee_amount + return_fee_amount + other_platform_fee_amount + other_deduction_amount "
            "AND gross_amount = fee_amount + net_amount",
            name="ck_sales_settlement_batch_reconciliation",
        ),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    channel: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    bank_account_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("cash_accounts.id", ondelete="RESTRICT"), nullable=False, index=True)
    settlement_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    external_reference: Mapped[str] = mapped_column(String(120), nullable=False)
    gross_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    commission_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    gateway_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    storage_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    processing_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    packaging_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    return_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    other_platform_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    other_deduction_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    net_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    journal_entry_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("journal_entries.id", ondelete="RESTRICT"), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(500))
    created_by: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class SalesSettlementAllocation(Base):
    __tablename__ = "sales_settlement_allocations"
    __table_args__ = (
        UniqueConstraint("collection_id", "batch_id", name="uq_sales_settlement_allocation_batch_collection"),
        CheckConstraint("gross_amount > 0 AND fee_amount >= 0 AND net_amount >= 0", name="ck_sales_settlement_allocation_amounts"),
        CheckConstraint(
            "commission_amount >= 0 AND gateway_fee_amount >= 0 AND storage_fee_amount >= 0 "
            "AND processing_fee_amount >= 0 AND packaging_fee_amount >= 0 AND return_fee_amount >= 0 "
            "AND other_platform_fee_amount >= 0 AND other_deduction_amount >= 0",
            name="ck_sales_settlement_allocation_fee_components",
        ),
        CheckConstraint(
            "fee_amount = commission_amount + gateway_fee_amount + storage_fee_amount + processing_fee_amount "
            "+ packaging_fee_amount + return_fee_amount + other_platform_fee_amount + other_deduction_amount "
            "AND gross_amount = fee_amount + net_amount",
            name="ck_sales_settlement_allocation_reconciliation",
        ),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("sales_settlement_batches.id", ondelete="RESTRICT"), nullable=False, index=True)
    collection_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("sales_collections.id", ondelete="RESTRICT"), nullable=False, index=True)
    gross_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    commission_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    gateway_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    storage_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    processing_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    packaging_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    return_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    other_platform_fee_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    other_deduction_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False, server_default="0")
    net_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
