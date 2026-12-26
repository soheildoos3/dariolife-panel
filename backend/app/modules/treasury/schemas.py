from __future__ import annotations
from datetime import date
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel, Field, model_validator

class SupplierIn(BaseModel):
    code: str = Field(min_length=1,max_length=50)
    name: str = Field(min_length=1,max_length=160)
    phone: str | None = Field(None,max_length=40)
    contact_details: str | None = Field(None,max_length=3000)

class CashAccountIn(BaseModel):
    name: str = Field(min_length=1,max_length=120)
    kind: Literal['cash','bank','platform_wallet']
    account_code: str = Field(pattern=r'^\d{4,20}$')

class ExpenseCategoryIn(BaseModel):
    code: str = Field(min_length=1,max_length=50)
    name: str = Field(min_length=1,max_length=120)
    expense_account_code: str = Field(pattern=r'^\d{4,20}$')

class ExpenseIn(BaseModel):
    category_id: int
    supplier_id: int | None = None
    description: str = Field(min_length=2,max_length=500)
    expense_date: date
    # Planned payment deadline only; it never automatically posts a payment.
    due_on: date | None = None
    amount: Decimal = Field(gt=0,decimal_places=2)

class ExpenseDueDateIn(BaseModel):
    due_on: date | None = None

class PlatformExpenseBatchLineIn(BaseModel):
    category_id: int
    amount: Decimal = Field(gt=0, decimal_places=2)


class PlatformExpenseBatchPaymentIn(BaseModel):
    amount: Decimal = Field(gt=0, decimal_places=2)
    bank_account_id: int
    # Blank means the exact deduction date is unknown; the service records the
    # aggregate at the last day of the selected month and flags it as estimated.
    paid_on: date | None = None
    external_reference: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def normalize_reference(self):
        reference = (self.external_reference or "").strip()
        if reference and len(reference) < 4:
            raise ValueError("شماره پیگیری باید حداقل ۴ نویسه باشد؛ در غیر این صورت خالی بگذارید")
        self.external_reference = reference or None
        return self


class PlatformExpenseBatchIn(BaseModel):
    supplier_id: int
    # Any date within the month; the service normalizes it to month start/end.
    period_on: date
    statement_reference: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=500)
    lines: list[PlatformExpenseBatchLineIn] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def validate_batch(self):
        ids = [line.category_id for line in self.lines]
        if len(ids) != len(set(ids)):
            raise ValueError("هر دسته هزینه را فقط یک‌بار در گزارش ماهانه وارد کن")
        total = sum((line.amount for line in self.lines), Decimal("0"))
        if total <= 0:
            raise ValueError("حداقل یک مبلغ هزینه باید بیشتر از صفر وارد شود")
        reference = (self.statement_reference or "").strip()
        self.statement_reference = reference or None
        return self


class PlatformWalletReconciliationIn(BaseModel):
    cash_account_id: int
    period_on: date
    actual_balance: Decimal = Field(ge=0, decimal_places=2)
    notes: str | None = Field(default=None, max_length=500)


class PaymentIn(BaseModel):
    amount: Decimal = Field(gt=0,decimal_places=2)
    paid_on: date
    bank_account_id: int
    external_reference: str | None = Field(default=None, max_length=120)

    @model_validator(mode='after')
    def normalize_external_reference(self):
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری باید حداقل ۴ نویسه باشد؛ برای پرداخت نقدی فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self

class CollectionIn(BaseModel):
    invoice_id: int
    channel: Literal['direct','gateway','digikala','snappay','torobpay','other']
    amount: Decimal = Field(gt=0,decimal_places=2)
    collected_on: date
    due_on: date | None = None
    # Optional external payment reference. Blank/omitted means the service
    # will generate a unique internal receipt number.
    external_reference: str | None = Field(default=None, max_length=120)
    installment_id: int | None = None

    @model_validator(mode='after')
    def normalize_external_reference(self):
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری واردشده باید حداقل ۴ نویسه باشد؛ در غیر این صورت فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self

class SettleIn(BaseModel):
    bank_account_id: int
    settlement_date: date
    fee_amount: Decimal = Field(default=Decimal('0'),ge=0,decimal_places=2)  # commission
    gateway_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    storage_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    processing_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    packaging_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    return_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    other_platform_fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    other_deduction_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    external_reference: str | None = Field(default=None, max_length=120)

    @model_validator(mode='after')
    def normalize_external_reference(self):
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری باید حداقل ۴ نویسه باشد؛ در غیر این صورت فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self

class PlatformPayoutInstallmentIn(BaseModel):
    due_on: date
    amount: Decimal = Field(gt=0, decimal_places=2)

class PlatformPayoutPlanIn(BaseModel):
    invoice_id: int
    channel: Literal['digikala', 'snappay', 'torobpay', 'other']
    recorded_on: date
    # Gross invoice settlement amount. Optional only for backwards compatibility
    # with older clients; the service then uses the invoice's open gross balance.
    gross_amount: Decimal | None = Field(default=None, gt=0, decimal_places=2)
    commission_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    other_deduction_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    # Installment amounts are the net amounts expected to arrive after the
    # platform commission and other order-level deductions have been recognized.
    installments: list[PlatformPayoutInstallmentIn] = Field(min_length=1, max_length=120)

    @model_validator(mode='after')
    def validate_schedule(self):
        due_dates = [item.due_on for item in self.installments]
        if due_dates != sorted(due_dates):
            raise ValueError('سررسید واریزی‌های پلتفرم باید به ترتیب زمانی وارد شود')
        if len(due_dates) != len(set(due_dates)):
            raise ValueError('برای هر نوبت واریز پلتفرم، تاریخ سررسید باید متفاوت باشد')
        if self.gross_amount is not None and self.commission_amount + self.other_deduction_amount >= self.gross_amount:
            raise ValueError('مجموع کمیسیون و سایر کسورات باید از مبلغ ناخالص کمتر باشد')
        return self

class InstallmentIn(BaseModel):
    due_on: date
    amount: Decimal = Field(gt=0,decimal_places=2)

class InstallmentPlanIn(BaseModel):
    installments: list[InstallmentIn] = Field(min_length=1,max_length=120)

    @model_validator(mode='after')
    def validate_schedule(self):
        due_dates = [item.due_on for item in self.installments]
        if due_dates != sorted(due_dates):
            raise ValueError('سررسید اقساط مشتری باید به ترتیب زمانی وارد شود')
        if len(due_dates) != len(set(due_dates)):
            raise ValueError('برای هر قسط مشتری، تاریخ سررسید باید متفاوت باشد')
        return self

class CustomerIn(BaseModel):
    code:str=Field(min_length=1,max_length=50)
    name:str=Field(min_length=1,max_length=160)
    phone:str|None=Field(None,max_length=40)
    notes:str|None=Field(None,max_length=2000)

class RefundIn(BaseModel):
    bank_account_id: int
    amount: Decimal = Field(gt=0,decimal_places=2)
    paid_on: date
    external_reference: str | None = Field(default=None, max_length=120)

    @model_validator(mode='after')
    def normalize_external_reference(self):
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری باید حداقل ۴ نویسه باشد؛ در غیر این صورت فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self


class CashTransferIn(BaseModel):
    source_cash_id: int
    target_cash_id: int
    amount: Decimal = Field(gt=0,decimal_places=2)
    fee_amount: Decimal = Field(default=Decimal('0'), ge=0, decimal_places=2)
    transferred_on: date
    external_reference: str | None = Field(default=None, max_length=120)
    description: str = Field(min_length=3,max_length=500)
    @model_validator(mode='after')
    def validate_transfer(self):
        if self.source_cash_id == self.target_cash_id:
            raise ValueError('Source and destination cash accounts must differ')
        if self.fee_amount >= self.amount:
            raise ValueError('کارمزد انتقال باید کمتر از مبلغ ناخالص انتقال باشد')
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری باید حداقل ۴ نویسه باشد؛ برای انتقال داخلی بدون مرجع فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self


class ChannelFeeRuleIn(BaseModel):
    channel_id: int
    product_id: int | None = None
    variant_id: int | None = None
    fee_type: Literal["percent", "fixed_per_unit"]
    fee_value: Decimal = Field(ge=0, decimal_places=4)
    effective_from: date | None = None
    effective_to: date | None = None
    notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_scope_and_dates(self):
        if self.variant_id is not None and self.product_id is None:
            raise ValueError("برای تعرفه مختص تنوع، شناسه محصول نیز الزامی است")
        if self.effective_from and self.effective_to and self.effective_to < self.effective_from:
            raise ValueError("تاریخ پایان تعرفه نمی‌تواند قبل از تاریخ شروع باشد")
        if self.fee_type == "percent" and self.fee_value > 100:
            raise ValueError("درصد کارمزد نمی‌تواند بیشتر از ۱۰۰ باشد")
        return self


class SettlementAllocationIn(BaseModel):
    collection_id: int
    gross_amount: Decimal = Field(gt=0, decimal_places=2)
    fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)  # platform commission
    gateway_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    storage_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    processing_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    packaging_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    return_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    other_platform_fee_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    other_deduction_amount: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)

    @model_validator(mode="after")
    def fees_below_gross(self):
        total_fees = sum((
            self.fee_amount, self.gateway_fee_amount, self.storage_fee_amount,
            self.processing_fee_amount, self.packaging_fee_amount, self.return_fee_amount,
            self.other_platform_fee_amount, self.other_deduction_amount,
        ), Decimal("0"))
        if total_fees >= self.gross_amount:
            raise ValueError("مجموع کمیسیون، کارمزد و کسورات باید از مبلغ ناخالص کمتر باشد")
        return self


class SettlementBatchIn(BaseModel):
    bank_account_id: int
    settlement_date: date
    external_reference: str | None = Field(default=None, max_length=120)
    allocations: list[SettlementAllocationIn] = Field(min_length=1, max_length=500)
    notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_batch(self):
        ids = [x.collection_id for x in self.allocations]
        if len(ids) != len(set(ids)):
            raise ValueError("هر وصول فقط یک بار در یک سند تسویه قابل انتخاب است")
        reference = (self.external_reference or '').strip()
        if reference and len(reference) < 4:
            raise ValueError('شماره پیگیری تسویه باید حداقل ۴ نویسه باشد؛ در غیر این صورت فیلد را خالی بگذارید')
        self.external_reference = reference or None
        return self
