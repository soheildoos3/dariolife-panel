"""Traceable accrual-to-cash workflows. No external gateway success is inferred."""
from __future__ import annotations
from datetime import date
from calendar import monthrange
from uuid import uuid4
from decimal import Decimal, ROUND_HALF_UP
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.modules.accounting.model import Account
from app.modules.accounting.service import AccountingService
from app.modules.accounting.schemas import JournalCreate, JournalLineCreate
from app.modules.sales.model import SalesInvoice, SalesReturn
from app.modules.catalog.model import Product, ProductVariant
from app.modules.channels.model import SalesChannel
from app.modules.treasury.model import (BusinessExpense, CashAccount, ExpenseCategory, ExpensePayment, InvoiceInstallment, SalesCollection, Supplier, Customer, CustomerRefund, CashTransfer, ChannelFeeRule, SalesSettlementBatch, SalesSettlementAllocation, PlatformExpenseBatch, PlatformExpenseBatchLine, PlatformExpenseBatchPayment, PlatformWalletReconciliation)
from app.modules.treasury.schemas import *

CENT = Decimal('0.01')
def money(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def allocate_proportionally(total: Decimal, weights: list[Decimal], denominator: Decimal) -> list[Decimal]:
    """Allocate a monetary total by weights, keeping every cent in the final row."""
    total = money(total)
    if not weights:
        return []
    if total == 0:
        return [Decimal("0.00") for _ in weights]
    if denominator <= 0:
        raise ValueError("Allocation denominator must be positive")
    allocated = Decimal("0.00")
    result: list[Decimal] = []
    for index, weight in enumerate(weights):
        if index == len(weights) - 1:
            part = money(total - allocated)
        else:
            part = money(total * money(weight) / denominator)
            remaining = money(total - allocated)
            if part > remaining:
                part = remaining
        result.append(part)
        allocated = money(allocated + part)
    return result


def fail(message, code=409):
    raise HTTPException(code, message)

class TreasuryService:
    def __init__(self,db: AsyncSession):
        self.db=db
        self.ac=AccountingService(db)

    @staticmethod
    def _reference(prefix: str, on: date, provided: str | None) -> str:
        value = (provided or '').strip()
        return value or f"{prefix}-{on:%Y%m%d}-{uuid4().hex[:20].upper()}"

    async def _journal(self, actor:int, description:str, source:str, source_id:int | None, on:date, entries:list[tuple[str,Decimal,str|None]]):
        """Entries are (account code, SIGNED amount, memo). Positive debit, negative credit."""
        debit=sum((v for _,v,_ in entries if v>0),Decimal('0'))
        credit=-sum((v for _,v,_ in entries if v<0),Decimal('0'))
        if debit<=0 or debit!=credit: fail('Unbalanced journal posting')
        await self.ac.ensure_defaults()
        codes={code for code,value,_ in entries if value}
        accounts={a.code:a for a in (await self.db.scalars(select(Account).where(Account.code.in_(codes)))).all()}
        if len(accounts)!=len(codes):
            missing = sorted(codes - set(accounts))
            fail(f"سرفصل حسابداری با کد {', '.join(missing)} در کدینگ پیدا نشد؛ ابتدا حساب را ایجاد و فعال کن.")
        lines=[]
        for code,value,memo in entries:
            if not value:continue
            account=accounts[code]
            if not account.is_active or not account.allow_posting:fail('GL account not active/postable')
            lines.append(JournalLineCreate(account_id=account.id,debit=value if value>0 else Decimal('0'),credit=-value if value<0 else Decimal('0'),memo=memo))
        return await self.ac.post(JournalCreate(entry_date=on,description=description,source_type=source,source_id=source_id,lines=lines),actor,commit=False)

    async def _cash(self, id:int, lock:bool=False):
        q=select(CashAccount).where(CashAccount.id==id,CashAccount.is_active.is_(True))
        if lock:q=q.with_for_update()
        x=await self.db.scalar(q)
        if not x: fail('Cash/bank account does not exist')
        account=await self.ac.account_by_code(x.account_code)
        if account.account_type!='asset' or not account.allow_posting:fail('Cash account must point to a posting asset account')
        return x

    async def customer_create(self,p:CustomerIn):
        x=Customer(**p.model_dump());self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def supplier_create(self,p:SupplierIn):
        x=Supplier(**p.model_dump());self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def cash_create(self,p:CashAccountIn):
        account=await self.ac.account_by_code(p.account_code)
        if account.account_type!='asset' or not account.allow_posting:fail('Cash account requires a posting asset account')
        x=CashAccount(**p.model_dump());self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def category_create(self,p:ExpenseCategoryIn):
        account=await self.ac.account_by_code(p.expense_account_code)
        if account.account_type!='expense' or not account.allow_posting:fail('Expense category requires an expense account')
        x=ExpenseCategory(**p.model_dump());self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def expense_create(self,p:ExpenseIn,actor:int):
        category=await self.db.get(ExpenseCategory,p.category_id)
        if not category or not category.active:fail('Expense category is not active')
        if p.supplier_id and not await self.db.get(Supplier,p.supplier_id):fail('Unknown supplier',404)
        amount=money(p.amount)
        x=BusinessExpense(**{**p.model_dump(), 'amount': amount},created_by=actor)
        self.db.add(x);await self.db.flush()
        je=await self._journal(actor,f'Expense: {p.description}','business_expense',x.id,p.expense_date,[(category.expense_account_code,amount,'Expense accrual'),('2150',-amount,'Payable')])
        x.journal_entry_id=je.id
        await self.db.commit();await self.db.refresh(x);return x

    async def expense_due_date_update(self,id:int,due_on:date|None):
        """Edit the planned date without touching journals, balances or payments."""
        x=await self.db.scalar(select(BusinessExpense).where(BusinessExpense.id==id).with_for_update())
        if not x:fail('هزینه موردنظر پیدا نشد',404)
        x.due_on=due_on
        await self.db.commit();await self.db.refresh(x);return x

    async def expense_pay(self,id:int,p:PaymentIn,actor:int):
        x=await self.db.scalar(select(BusinessExpense).where(BusinessExpense.id==id).with_for_update())
        if not x:fail('Expense not found',404)
        cash=await self._cash(p.bank_account_id)
        amount=money(p.amount)
        if amount>money(x.amount)-money(x.paid_amount):fail('Payment exceeds remaining expense balance')
        reference=self._reference('EXP', p.paid_on, p.external_reference)
        je=await self._journal(actor,f'پرداخت هزینه #{id}','expense_payment',None,p.paid_on,[('2150',amount,None),(cash.account_code,-amount,None)])
        pay=ExpensePayment(expense_id=id,bank_account_id=cash.id,amount=amount,paid_on=p.paid_on,external_reference=reference,created_by=actor,journal_entry_id=je.id)
        self.db.add(pay);await self.db.flush()
        je.source_id=pay.id
        x.paid_amount=money(x.paid_amount)+amount
        await self.db.commit();await self.db.refresh(pay);return pay

    @staticmethod
    def _month_bounds(period_on: date) -> tuple[date, date]:
        start = period_on.replace(day=1)
        end = period_on.replace(day=monthrange(period_on.year, period_on.month)[1])
        return start, end

    async def _platform_batch_payment(self, batch: PlatformExpenseBatch, p: PlatformExpenseBatchPaymentIn, actor: int):
        cash = await self._cash(p.bank_account_id, lock=True)
        if cash.kind != "platform_wallet":
            fail("برای ثبت برداشت هزینه‌های ماهانه، حساب پرداخت‌کننده باید از نوع کیف پول پلتفرم باشد")
        amount = money(p.amount)
        remaining = money(batch.total_amount) - money(batch.paid_amount)
        if amount > remaining:
            fail("مبلغ برداشت از کیف پول از مانده پرداخت‌نشده این گزارش ماهانه بیشتر است")
        paid_on = p.paid_on or batch.period_end
        estimated = p.paid_on is None
        reference = self._reference("PLTEXP", paid_on, p.external_reference)
        payment = PlatformExpenseBatchPayment(
            batch_id=batch.id,
            cash_account_id=cash.id,
            amount=amount,
            paid_on=paid_on,
            date_is_estimated=estimated,
            external_reference=reference,
            created_by=actor,
        )
        self.db.add(payment)
        await self.db.flush()
        journal = await self._journal(
            actor,
            f"برداشت تجمیعی هزینه‌های پلتفرم #{batch.id}",
            "platform_expense_batch_payment",
            payment.id,
            paid_on,
            [("2150", amount, "تسویه هزینه‌های پرداختنی پلتفرم"), (cash.account_code, -amount, "کسر تجمیعی از کیف پول / حساب پلتفرم")],
        )
        payment.journal_entry_id = journal.id
        batch.paid_amount = money(batch.paid_amount) + amount
        return payment

    async def platform_expense_batch_create(self, p: PlatformExpenseBatchIn, actor: int):
        supplier = await self.db.get(Supplier, p.supplier_id)
        if not supplier or not supplier.active:
            fail("پلتفرم / تأمین‌کننده انتخاب‌شده فعال نیست یا پیدا نشد", 404)
        period_start, period_end = self._month_bounds(p.period_on)
        existing = await self.db.scalar(select(PlatformExpenseBatch.id).where(
            PlatformExpenseBatch.supplier_id == p.supplier_id,
            PlatformExpenseBatch.period_start == period_start,
        ).limit(1))
        if existing:
            fail("برای این پلتفرم و این ماه قبلاً گزارش تجمیعی ثبت شده است؛ برای جلوگیری از ثبت تکراری، همان گزارش را بررسی کن")

        category_ids = [line.category_id for line in p.lines]
        categories = list((await self.db.scalars(select(ExpenseCategory).where(ExpenseCategory.id.in_(category_ids)))).all())
        by_id = {category.id: category for category in categories}
        if len(by_id) != len(category_ids):
            fail("یکی از دسته‌های هزینه پیدا نشد", 404)
        entries: list[tuple[str, Decimal, str | None]] = []
        total = Decimal("0")
        for line in p.lines:
            category = by_id[line.category_id]
            if not category.active:
                fail(f"دسته هزینه «{category.name}» غیرفعال است")
            amount = money(line.amount)
            if amount <= 0:
                continue
            account = await self.ac.account_by_code(category.expense_account_code)
            if account.account_type != "expense" or not account.allow_posting or not account.is_active:
                fail(f"سرفصل حسابداری دسته «{category.name}» فعال و قابل ثبت مستقیم نیست")
            entries.append((category.expense_account_code, amount, category.name))
            total += amount
        total = money(total)
        if total <= 0:
            fail("جمع هزینه‌های واردشده باید بیشتر از صفر باشد")

        batch = PlatformExpenseBatch(
            supplier_id=supplier.id,
            period_start=period_start,
            period_end=period_end,
            statement_reference=p.statement_reference,
            notes=p.notes,
            total_amount=total,
            paid_amount=Decimal("0"),
            created_by=actor,
        )
        self.db.add(batch)
        await self.db.flush()
        for line in p.lines:
            amount = money(line.amount)
            if amount > 0:
                self.db.add(PlatformExpenseBatchLine(batch_id=batch.id, category_id=line.category_id, amount=amount))
        await self.db.flush()
        entries.append(("2150", -total, "هزینه‌های تجمیعی پرداختنی پلتفرم"))
        journal = await self._journal(
            actor,
            f"هزینه‌های تجمیعی {supplier.name} · {period_start:%Y/%m}",
            "platform_expense_batch",
            batch.id,
            period_end,
            entries,
        )
        batch.journal_entry_id = journal.id
        await self.db.commit()
        await self.db.refresh(batch)
        return await self.platform_expense_batch_detail(batch.id)

    async def platform_expense_batch_detail(self, batch_id: int):
        batch = await self.db.get(PlatformExpenseBatch, batch_id)
        if not batch:
            fail("گزارش ماهانه پیدا نشد", 404)
        supplier = await self.db.get(Supplier, batch.supplier_id)
        line_rows = (await self.db.execute(
            select(PlatformExpenseBatchLine, ExpenseCategory)
            .join(ExpenseCategory, ExpenseCategory.id == PlatformExpenseBatchLine.category_id)
            .where(PlatformExpenseBatchLine.batch_id == batch.id)
            .order_by(PlatformExpenseBatchLine.id)
        )).all()
        payments = list((await self.db.scalars(
            select(PlatformExpenseBatchPayment).where(PlatformExpenseBatchPayment.batch_id == batch.id).order_by(PlatformExpenseBatchPayment.id)
        )).all())
        remaining = money(batch.total_amount) - money(batch.paid_amount)
        return {
            "id": batch.id,
            "supplier_id": batch.supplier_id,
            "supplier_name": supplier.name if supplier else "—",
            "period_start": batch.period_start.isoformat(),
            "period_end": batch.period_end.isoformat(),
            "statement_reference": batch.statement_reference,
            "notes": batch.notes,
            "total_amount": str(money(batch.total_amount)),
            "paid_amount": str(money(batch.paid_amount)),
            "remaining_amount": str(remaining),
            "status": "paid" if remaining == 0 else "partial" if batch.paid_amount > 0 else "unpaid",
            "journal_entry_id": batch.journal_entry_id,
            "lines": [{"category_id": line.category_id, "category_name": category.name, "expense_account_code": category.expense_account_code, "amount": str(money(line.amount))} for line, category in line_rows],
            "payment_date_label": ("بدون برداشت ثبت‌شده" if not payments else "تاریخ تجمیعی پایان ماه" if any(payment.date_is_estimated for payment in payments) else payments[-1].paid_on.isoformat()),
            "payments": [{"id": payment.id, "cash_account_id": payment.cash_account_id, "amount": str(money(payment.amount)), "paid_on": payment.paid_on.isoformat(), "date_is_estimated": payment.date_is_estimated, "external_reference": payment.external_reference, "journal_entry_id": payment.journal_entry_id} for payment in payments],
        }

    async def platform_expense_batches(self, limit: int = 100, offset: int = 0):
        batches = list((await self.db.scalars(
            select(PlatformExpenseBatch).order_by(PlatformExpenseBatch.period_start.desc(), PlatformExpenseBatch.id.desc()).offset(offset).limit(limit)
        )).all())
        result = []
        for batch in batches:
            result.append(await self.platform_expense_batch_detail(batch.id))
        return result

    async def platform_expense_batch_pay(self, batch_id: int, p: PlatformExpenseBatchPaymentIn, actor: int):
        batch = await self.db.scalar(select(PlatformExpenseBatch).where(PlatformExpenseBatch.id == batch_id).with_for_update())
        if not batch:
            fail("گزارش ماهانه هزینه‌ها پیدا نشد", 404)
        payment = await self._platform_batch_payment(batch, p, actor)
        await self.db.commit()
        await self.db.refresh(payment)
        return payment

    async def platform_wallet_reconciliation_create(self, p: PlatformWalletReconciliationIn, actor: int):
        from app.modules.accounting.model import JournalEntry, JournalLine
        cash = await self._cash(p.cash_account_id)
        if cash.kind != "platform_wallet":
            fail("مغایرت‌گیری فقط برای حساب‌های کیف پول پلتفرم قابل انجام است")
        _, period_end = self._month_bounds(p.period_on)
        account = await self.ac.account_by_code(cash.account_code)
        result = await self.db.execute(
            select(
                func.coalesce(func.sum(JournalLine.debit), 0),
                func.coalesce(func.sum(JournalLine.credit), 0),
            )
            .join(JournalEntry, JournalEntry.id == JournalLine.entry_id)
            .where(
                JournalLine.account_id == account.id,
                JournalEntry.status == "posted",
                JournalEntry.entry_date <= period_end,
            )
        )
        debit, credit = result.one()
        book_balance = money(Decimal(debit) - Decimal(credit))
        actual_balance = money(p.actual_balance)
        row = await self.db.scalar(select(PlatformWalletReconciliation).where(
            PlatformWalletReconciliation.cash_account_id == cash.id,
            PlatformWalletReconciliation.period_end == period_end,
        ).with_for_update())
        if row:
            row.book_balance = book_balance
            row.actual_balance = actual_balance
            row.difference = money(actual_balance - book_balance)
            row.notes = p.notes
        else:
            row = PlatformWalletReconciliation(
                cash_account_id=cash.id,
                period_end=period_end,
                book_balance=book_balance,
                actual_balance=actual_balance,
                difference=money(actual_balance - book_balance),
                notes=p.notes,
                created_by=actor,
            )
            self.db.add(row)
        await self.db.commit()
        await self.db.refresh(row)
        return row

    async def platform_wallet_reconciliations(self, limit: int = 100, offset: int = 0):
        rows = (await self.db.execute(
            select(PlatformWalletReconciliation, CashAccount)
            .join(CashAccount, CashAccount.id == PlatformWalletReconciliation.cash_account_id)
            .order_by(PlatformWalletReconciliation.period_end.desc(), PlatformWalletReconciliation.id.desc())
            .offset(offset).limit(limit)
        )).all()
        return [{
            "id": row.id,
            "cash_account_id": row.cash_account_id,
            "cash_account_name": cash.name,
            "period_end": row.period_end.isoformat(),
            "book_balance": str(money(row.book_balance)),
            "actual_balance": str(money(row.actual_balance)),
            "difference": str(money(row.difference)),
            "status": "matched" if money(row.difference) == 0 else "difference",
            "notes": row.notes,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        } for row, cash in rows]

    async def installment_plan(self,id:int,p:InstallmentPlanIn):
        invoice=await self.db.scalar(select(SalesInvoice).where(SalesInvoice.id==id).with_for_update())
        if not invoice or invoice.status=='cancelled':fail('Invoice not found or cancelled')
        if await self.db.scalar(select(SalesCollection.id).where(SalesCollection.invoice_id==id).limit(1)):fail('Cannot change installment plan after collection')
        if await self.db.scalar(select(InvoiceInstallment.id).where(InvoiceInstallment.invoice_id==id).limit(1)):fail('Plan already exists')
        returned = await self.db.scalar(select(func.coalesce(func.sum(SalesReturn.total_refund),0)).where(SalesReturn.invoice_id==id))
        expected_total = money(invoice.total_amount) - money(returned or 0)
        if expected_total <= 0:fail('Invoice has no remaining amount to schedule')
        if money(sum((x.amount for x in p.installments),Decimal('0'))) != expected_total:
            fail(f'Installments must total exactly the remaining invoice amount ({expected_total})')
        for i,inst in enumerate(p.installments,1):self.db.add(InvoiceInstallment(invoice_id=id,sequence=i,**inst.model_dump()))
        await self.db.commit();return {'invoice_id':id,'installments':len(p.installments)}

    async def fee_rules(self, limit: int = 200, offset: int = 0):
        return list((await self.db.scalars(
            select(ChannelFeeRule).order_by(ChannelFeeRule.channel_id, ChannelFeeRule.id.desc()).offset(offset).limit(limit)
        )).all())

    async def fee_rule_create(self, p: ChannelFeeRuleIn, actor: int):
        channel = await self.db.get(SalesChannel, p.channel_id)
        if channel is None:
            fail("کانال فروش پیدا نشد", 404)
        if p.product_id is not None and await self.db.get(Product, p.product_id) is None:
            fail("محصول انتخاب‌شده پیدا نشد", 404)
        if p.variant_id is not None:
            variant = await self.db.get(ProductVariant, p.variant_id)
            if variant is None or variant.product_id != p.product_id:
                fail("تنوع انتخاب‌شده متعلق به محصول انتخابی نیست")
        scope = (
            ChannelFeeRule.channel_id == p.channel_id,
            ChannelFeeRule.product_id.is_(None) if p.product_id is None else ChannelFeeRule.product_id == p.product_id,
            ChannelFeeRule.variant_id.is_(None) if p.variant_id is None else ChannelFeeRule.variant_id == p.variant_id,
            ChannelFeeRule.effective_from.is_(None) if p.effective_from is None else ChannelFeeRule.effective_from == p.effective_from,
            ChannelFeeRule.is_active.is_(True),
        )
        duplicate = await self.db.scalar(select(ChannelFeeRule.id).where(*scope).limit(1))
        if duplicate:
            fail("برای همین کانال، محدوده محصول و تاریخ شروع، تعرفه فعال وجود دارد")
        row = ChannelFeeRule(**p.model_dump(), created_by=actor)
        self.db.add(row)
        await self.db.commit()
        await self.db.refresh(row)
        return row

    async def settlement_batches(self, limit: int = 200, offset: int = 0):
        return list((await self.db.scalars(
            select(SalesSettlementBatch).order_by(SalesSettlementBatch.id.desc()).offset(offset).limit(limit)
        )).all())

    async def settle_batch(self, p: SettlementBatchIn, actor: int):
        cash = await self._cash(p.bank_account_id, lock=True)
        collection_ids = sorted(x.collection_id for x in p.allocations)
        locked = list((await self.db.scalars(
            select(SalesCollection).where(SalesCollection.id.in_(collection_ids)).order_by(SalesCollection.id).with_for_update()
        )).all())
        if len(locked) != len(collection_ids):
            fail("یکی از وصول‌های انتخاب‌شده پیدا نشد", 404)
        by_id = {x.id: x for x in locked}
        channels = {row.channel for row in locked}
        if len(channels) != 1:
            fail("یک سند تسویه فقط می‌تواند وصول‌های یک کانال دریافت را شامل شود")

        fee_fields = (
            "fee_amount", "gateway_fee_amount", "storage_fee_amount", "processing_fee_amount",
            "packaging_fee_amount", "return_fee_amount", "other_platform_fee_amount", "other_deduction_amount",
        )
        fee_totals = {field: Decimal("0") for field in fee_fields}
        gross_total = Decimal("0")
        net_total = Decimal("0")
        prepared_allocations = []

        for allocation in p.allocations:
            row = by_id[allocation.collection_id]
            if row.status not in {"pending", "partially_settled"}:
                fail(f"وصول {row.id} قبلاً به‌طور کامل تسویه شده است")
            already_gross = money(row.settled_gross_amount or 0)
            remaining = money(row.amount) - already_gross
            gross = money(allocation.gross_amount)
            deductions = {field: money(getattr(allocation, field)) for field in fee_fields}
            fee = money(sum(deductions.values(), Decimal("0")))
            if gross > remaining:
                fail(f"مبلغ ناخالص تخصیص وصول {row.id} از مانده تسویه آن بیشتر است")
            if fee >= gross:
                fail(f"مجموع کسورات وصول {row.id} باید کمتر از مبلغ ناخالص باشد")
            net = money(gross - fee)
            gross_total += gross
            net_total += net
            for field, value in deductions.items():
                fee_totals[field] += value
            prepared_allocations.append((allocation, row, gross, deductions, fee, net))

        gross_total = money(gross_total)
        net_total = money(net_total)
        fee_totals = {field: money(value) for field, value in fee_totals.items()}
        fee_total = money(sum(fee_totals.values(), Decimal("0")))

        entries = [(cash.account_code, net_total, "واریز خالص به حساب مقصد")]
        expense_accounts = (
            ("fee_amount", "6250", "کمیسیون پلتفرم فروش"),
            ("gateway_fee_amount", "6260", "کارمزد درگاه پرداخت"),
            ("storage_fee_amount", "6281", "هزینه انبارداری پلتفرم"),
            ("processing_fee_amount", "6282", "هزینه پردازش سفارش پلتفرم"),
            ("packaging_fee_amount", "6283", "هزینه بسته‌بندی سفارش پلتفرم"),
            ("return_fee_amount", "6284", "هزینه خدمات مرجوعی پلتفرم"),
            ("other_platform_fee_amount", "6286", "سایر هزینه‌های پلتفرم"),
            ("other_deduction_amount", "6270", "سایر کسورات تسویه فروش"),
        )
        for field, account_code, memo in expense_accounts:
            amount = fee_totals[field]
            if amount > 0:
                entries.append((account_code, amount, memo))
        entries.append(("1210", -gross_total, "تسویه حساب واسط / بازارگاه"))

        # Create the journal first with a temporary NULL source_id, then attach the
        # generated settlement batch id. This avoids inserting FK placeholder 0.
        journal = await self._journal(
            actor,
            f"تسویه گروهی {next(iter(channels))} · {p.external_reference or 'رسید داخلی'}",
            "sales_settlement_batch",
            None,
            p.settlement_date,
            entries,
        )
        batch = SalesSettlementBatch(
            channel=next(iter(channels)),
            bank_account_id=cash.id,
            settlement_date=p.settlement_date,
            external_reference=self._reference('STL', p.settlement_date, p.external_reference),
            gross_amount=gross_total,
            fee_amount=fee_total,
            commission_amount=fee_totals["fee_amount"],
            gateway_fee_amount=fee_totals["gateway_fee_amount"],
            storage_fee_amount=fee_totals["storage_fee_amount"],
            processing_fee_amount=fee_totals["processing_fee_amount"],
            packaging_fee_amount=fee_totals["packaging_fee_amount"],
            return_fee_amount=fee_totals["return_fee_amount"],
            other_platform_fee_amount=fee_totals["other_platform_fee_amount"],
            other_deduction_amount=fee_totals["other_deduction_amount"],
            net_amount=net_total,
            journal_entry_id=journal.id,
            notes=p.notes,
            created_by=actor,
        )
        self.db.add(batch)
        await self.db.flush()
        journal.source_id = batch.id

        for allocation, row, gross, deductions, fee, net in prepared_allocations:
            self.db.add(SalesSettlementAllocation(
                batch_id=batch.id,
                collection_id=row.id,
                gross_amount=gross,
                fee_amount=fee,
                commission_amount=deductions["fee_amount"],
                gateway_fee_amount=deductions["gateway_fee_amount"],
                storage_fee_amount=deductions["storage_fee_amount"],
                processing_fee_amount=deductions["processing_fee_amount"],
                packaging_fee_amount=deductions["packaging_fee_amount"],
                return_fee_amount=deductions["return_fee_amount"],
                other_platform_fee_amount=deductions["other_platform_fee_amount"],
                other_deduction_amount=deductions["other_deduction_amount"],
                net_amount=net,
            ))
            row.settled_gross_amount = money(row.settled_gross_amount or 0) + gross
            row.fee_amount = money(row.fee_amount or 0) + fee
            row.settled_amount = money(row.settled_amount or 0) + net
            row.status = "settled" if row.settled_gross_amount >= money(row.amount) else "partially_settled"
            row.settlement_date = p.settlement_date
            row.cash_account_id = cash.id

        await self.db.commit()
        await self.db.refresh(batch)
        return batch

    async def platform_payout_plan(self, p: PlatformPayoutPlanIn, actor: int):
        """Register gross order value and its platform deductions once, then schedule net payouts.

        Each SalesCollection.amount is the net amount expected from the platform. The
        commission and other order-level deductions are stored on the collection row
        and recognized in the same journal as the transfer of the gross customer
        receivable to the platform clearing account. Later actual settlement only
        deducts a gateway fee, if one is really withheld from that payout.
        """
        invoice = await self.db.scalar(
            select(SalesInvoice).where(SalesInvoice.id == p.invoice_id).with_for_update()
        )
        if invoice is None or invoice.status not in {'shipped', 'partially_returned'}:
            fail('ثبت طلب پلتفرم فقط برای فاکتور ارسال‌شده قابل انجام است', 409)

        has_customer_plan = await self.db.scalar(
            select(InvoiceInstallment.id).where(InvoiceInstallment.invoice_id == invoice.id).limit(1)
        )
        if has_customer_plan:
            fail('برای این فاکتور برنامه اقساط مشتری ثبت شده است؛ برنامه تسویه پلتفرم را جداگانه روی همان فاکتور ثبت نکنید')

        existing_collection = await self.db.scalar(
            select(SalesCollection.id).where(SalesCollection.invoice_id == invoice.id).limit(1)
        )
        if existing_collection:
            fail('برای این فاکتور قبلاً دریافت یا برنامه تسویه ثبت شده است؛ از ثبت دوباره برنامه جلوگیری شد')

        returned = await self.db.scalar(
            select(func.coalesce(func.sum(SalesReturn.total_refund), 0)).where(SalesReturn.invoice_id == invoice.id)
        )
        expected_gross = money(invoice.total_amount) - money(returned or 0)
        gross_amount = money(p.gross_amount if p.gross_amount is not None else expected_gross)
        commission = money(p.commission_amount)
        other_deduction = money(p.other_deduction_amount)
        if expected_gross <= 0:
            fail('مانده قابل تسویه این فاکتور صفر است')
        if gross_amount != expected_gross:
            fail(f'مبلغ ناخالص تسویه باید برابر مانده فاکتور ({expected_gross}) باشد')
        if commission < 0 or other_deduction < 0 or commission + other_deduction >= gross_amount:
            fail('مجموع کمیسیون و سایر کسورات باید از مبلغ ناخالص کمتر باشد')

        net_expected = money(gross_amount - commission - other_deduction)
        planned_total = money(sum((item.amount for item in p.installments), Decimal('0')))
        if planned_total != net_expected:
            fail(f'جمع واریزی‌های خالص باید دقیقاً برابر مبلغ خالص قابل دریافت ({net_expected}) باشد')

        net_installments = [money(item.amount) for item in p.installments]
        commission_parts = allocate_proportionally(commission, net_installments, net_expected)
        other_parts = allocate_proportionally(other_deduction, net_installments, net_expected)
        created_rows = []
        try:
            for sequence, (item, net_amount, commission_part, other_part) in enumerate(
                zip(p.installments, net_installments, commission_parts, other_parts), start=1
            ):
                gross_part = money(net_amount + commission_part + other_part)
                row = SalesCollection(
                    invoice_id=invoice.id,
                    installment_id=None,
                    channel=p.channel,
                    amount=net_amount,
                    platform_commission_amount=commission_part,
                    platform_other_deduction_amount=other_part,
                    collected_on=p.recorded_on,
                    due_on=item.due_on,
                    external_reference=self._reference(f'PLT{sequence:02d}', item.due_on, None),
                    created_by=actor,
                )
                self.db.add(row)
                await self.db.flush()
                journal_lines = [
                    ('1210', net_amount, 'طلب خالص از پلتفرم / واسط تسویه'),
                    ('6250', commission_part, 'کمیسیون پلتفرم ثبت‌شده برای سفارش'),
                    ('6270', other_part, 'سایر کسورات ثبت‌شده برای سفارش'),
                    ('1200', -gross_part, 'انتقال طلب ناخالص فاکتور به پلتفرم'),
                ]
                journal = await self._journal(
                    actor,
                    f'ثبت طلب و کسورات سفارش {sequence} از {p.channel} بابت فاکتور {invoice.number}',
                    'sales_collection',
                    row.id,
                    p.recorded_on,
                    journal_lines,
                )
                row.journal_entry_id = journal.id
                created_rows.append(row)

            await self.db.commit()
            for row in created_rows:
                await self.db.refresh(row)
        except Exception:
            await self.db.rollback()
            raise
        return {
            'invoice_id': invoice.id,
            'invoice_number': invoice.number,
            'channel': p.channel,
            'recorded_on': p.recorded_on,
            'gross_amount': str(gross_amount),
            'commission_amount': str(commission),
            'other_deduction_amount': str(other_deduction),
            'net_amount': str(net_expected),
            'total_amount': str(net_expected),
            'installments': created_rows,
        }

    async def collect(self,p:CollectionIn,actor:int):
        invoice=await self.db.scalar(select(SalesInvoice).where(SalesInvoice.id==p.invoice_id).with_for_update())
        if not invoice or invoice.status not in {'shipped','partially_returned'}:fail('Only shipped/partially returned invoices can be collected')
        has_plan = await self.db.scalar(select(InvoiceInstallment.id).where(InvoiceInstallment.invoice_id==p.invoice_id).limit(1))
        platform_channels = {'digikala', 'snappay', 'torobpay', 'other'}
        if p.channel in platform_channels:
            if p.installment_id is not None:
                fail('قسط مشتری را به وصول پلتفرم متصل نکنید؛ برای اقساط پلتفرم از برنامه تسویه پلتفرم استفاده کنید')
            if has_plan:
                fail('این فاکتور برنامه اقساط مشتری دارد؛ دریافت پلتفرم باید در گردش جداگانه ثبت شود')
        else:
            if has_plan and p.installment_id is None:fail('Installment plan exists: reference a scheduled installment')
            if p.installment_id and not has_plan:fail('Invoice has no installment plan')
        if p.installment_id:
            inst=await self.db.scalar(select(InvoiceInstallment).where(InvoiceInstallment.id==p.installment_id,InvoiceInstallment.invoice_id==invoice.id).with_for_update())
            if not inst:fail('Installment does not belong to this invoice')
            if money(inst.paid_amount)+money(p.amount)>money(inst.amount):fail('Installment payment exceeds scheduled amount')
            inst.paid_amount=money(inst.paid_amount)+money(p.amount)
        returned=await self.db.scalar(select(func.coalesce(func.sum(SalesReturn.total_refund),0)).where(SalesReturn.invoice_id==invoice.id))
        collected=await self.db.scalar(select(func.coalesce(func.sum(SalesCollection.amount + SalesCollection.platform_commission_amount + SalesCollection.platform_other_deduction_amount),0)).where(SalesCollection.invoice_id==invoice.id))
        amount=money(p.amount)
        if money(collected)+amount>money(invoice.total_amount)-money(returned):fail('Customer receipts exceed invoice balance after returns')
        # The external transaction reference is optional (e.g. cash/in-person sales).
        # Keep the DB's unique, non-null reference invariant by generating an internal
        # receipt identifier when the operator has no provider/bank reference.
        reference = (p.external_reference or '').strip()
        if not reference:
            reference = f"RCV-{p.collected_on:%Y%m%d}-{uuid4().hex[:20].upper()}"
        collection_data = p.model_dump(exclude={'external_reference'})
        x=SalesCollection(**collection_data,external_reference=reference,created_by=actor)
        self.db.add(x);await self.db.flush()
        je=await self._journal(actor,f'Customer receipt invoice {invoice.number}','sales_collection',x.id,p.collected_on,[('1210',amount,'Gateway/marketplace clearing'),('1200',-amount,'Customer receivable')])
        x.journal_entry_id=je.id
        await self.db.commit();await self.db.refresh(x);return x

    async def settle(self,id:int,p:SettleIn,actor:int):
        row = await self.db.scalar(select(SalesCollection).where(SalesCollection.id == id).with_for_update())
        if row is None:
            fail("وصول فروش پیدا نشد", 404)
        remaining = money(row.amount) - money(row.settled_gross_amount or 0)
        if remaining <= 0:
            fail("این وصول قبلاً به‌طور کامل تسویه شده است")
        batch = await self.settle_batch(
            SettlementBatchIn(
                bank_account_id=p.bank_account_id,
                settlement_date=p.settlement_date,
                external_reference=p.external_reference,
                allocations=[SettlementAllocationIn(
                    collection_id=id,
                    gross_amount=remaining,
                    fee_amount=p.fee_amount,
                    gateway_fee_amount=p.gateway_fee_amount,
                    storage_fee_amount=p.storage_fee_amount,
                    processing_fee_amount=p.processing_fee_amount,
                    packaging_fee_amount=p.packaging_fee_amount,
                    return_fee_amount=p.return_fee_amount,
                    other_platform_fee_amount=p.other_platform_fee_amount,
                    other_deduction_amount=p.other_deduction_amount,
                )],
            ),
            actor,
        )
        row = await self.db.get(SalesCollection, id)
        if row is not None:
            row.settlement_reference = batch.external_reference
            await self.db.commit()
            await self.db.refresh(row)
        return row

    async def receivables(self,limit:int=100,offset:int=0):
        recognized_collection_gross = (
            SalesCollection.amount
            + SalesCollection.platform_commission_amount
            + SalesCollection.platform_other_deduction_amount
        )
        collected=select(SalesCollection.invoice_id,func.coalesce(func.sum(recognized_collection_gross),0).label('amount')).group_by(SalesCollection.invoice_id).subquery()
        refunded=select(SalesReturn.invoice_id,func.coalesce(func.sum(SalesReturn.total_refund),0).label('amount')).group_by(SalesReturn.invoice_id).subquery()
        returned_cash=select(SalesReturn.invoice_id,func.coalesce(func.sum(CustomerRefund.amount),0).label('amount')).join(CustomerRefund,CustomerRefund.return_id==SalesReturn.id).group_by(SalesReturn.invoice_id).subquery()
        rows=(await self.db.execute(select(SalesInvoice.id,SalesInvoice.number,SalesInvoice.customer_id,SalesInvoice.customer_name,SalesInvoice.total_amount,func.coalesce(collected.c.amount,0).label('collected'),func.coalesce(refunded.c.amount,0).label('refunded'),func.coalesce(returned_cash.c.amount,0).label('cash_refunded')).outerjoin(collected,collected.c.invoice_id==SalesInvoice.id).outerjoin(refunded,refunded.c.invoice_id==SalesInvoice.id).outerjoin(returned_cash,returned_cash.c.invoice_id==SalesInvoice.id).where(SalesInvoice.status.in_(['shipped','partially_returned','returned'])).order_by(SalesInvoice.id.desc()).limit(limit).offset(offset))).all()
        return [{'invoice_id':x.id,'number':x.number,'customer_id':x.customer_id,'customer':x.customer_name,'total':str(x.total_amount),'collected':str(x.collected),'returned':str(x.refunded),'cash_refunded':str(x.cash_refunded),'open':str(money(x.total_amount)-money(x.collected)-money(x.refunded)+money(x.cash_refunded))} for x in rows]

    async def refund_customer(self,return_id,p:RefundIn,actor:int):
        ret=await self.db.scalar(select(SalesReturn).where(SalesReturn.id==return_id).with_for_update())
        if not ret:fail('Sales return not found',404)
        cash=await self._cash(p.bank_account_id)
        previously=await self.db.scalar(select(func.coalesce(func.sum(CustomerRefund.amount),0)).where(CustomerRefund.return_id==return_id))
        amount=money(p.amount)
        if amount>money(ret.total_refund)-money(previously):fail('Refund exceeds remaining sales return amount')
        collected=await self.db.scalar(select(func.coalesce(func.sum(SalesCollection.amount + SalesCollection.platform_commission_amount + SalesCollection.platform_other_deduction_amount),0)).where(SalesCollection.invoice_id==ret.invoice_id))
        all_refunds=await self.db.scalar(select(func.coalesce(func.sum(CustomerRefund.amount),0)).join(SalesReturn,SalesReturn.id==CustomerRefund.return_id).where(SalesReturn.invoice_id==ret.invoice_id))
        if money(all_refunds)+amount>money(collected):fail('Cannot cash-refund more than customer payments received')
        reference=self._reference('RFND', p.paid_on, p.external_reference)
        je=await self._journal(actor,f'بازپرداخت مرجوعی #{return_id}','customer_refund',None,p.paid_on,[('1200',amount,'Reverse customer credit balance'),(cash.account_code,-amount,'Refund paid')])
        row=CustomerRefund(return_id=return_id,bank_account_id=cash.id,amount=amount,paid_on=p.paid_on,external_reference=reference,journal_entry_id=je.id,created_by=actor)
        self.db.add(row);await self.db.flush()
        je.source_id=row.id
        await self.db.commit();await self.db.refresh(row);return row

    async def cash_balances(self):
        from app.modules.accounting.model import JournalEntry,JournalLine
        accounts=(await self.db.execute(select(CashAccount,Account).join(Account,Account.code==CashAccount.account_code).where(CashAccount.is_active.is_(True)).order_by(CashAccount.id))).all()
        ids=[account.id for _,account in accounts]
        if not ids:return []
        rows=(await self.db.execute(select(JournalLine.account_id,func.coalesce(func.sum(JournalLine.debit),0).label('debit'),func.coalesce(func.sum(JournalLine.credit),0).label('credit')).join(JournalEntry,JournalEntry.id==JournalLine.entry_id).where(JournalLine.account_id.in_(ids),JournalEntry.status=='posted').group_by(JournalLine.account_id))).all()
        balances={r.account_id:(money(r.debit),money(r.credit)) for r in rows}
        return [{'id':bank.id,'name':bank.name,'code':bank.account_code,'debit':str(balances.get(account.id,(0,0))[0]),'credit':str(balances.get(account.id,(0,0))[1]),'balance':str(Decimal(balances.get(account.id,(0,0))[0])-Decimal(balances.get(account.id,(0,0))[1]))} for bank,account in accounts]

    async def obligations(self):
        from app.modules.workforce.model import PayrollLine, PayrollRun
        expenses = (await self.db.execute(
            select(BusinessExpense.id, BusinessExpense.amount, BusinessExpense.paid_amount, BusinessExpense.due_on)
            .where(BusinessExpense.amount > BusinessExpense.paid_amount)
            .order_by(BusinessExpense.id.desc()).limit(200)
        )).all()
        payroll = (await self.db.execute(
            select(PayrollLine.id, PayrollLine.user_id, PayrollLine.net, PayrollLine.paid_amount)
            .join(PayrollRun, PayrollRun.id == PayrollLine.run_id)
            .where(PayrollRun.status == "approved", PayrollLine.net > PayrollLine.paid_amount)
            .order_by(PayrollLine.id.desc()).limit(200)
        )).all()
        platform_batches = (await self.db.scalars(
            select(PlatformExpenseBatch)
            .where(PlatformExpenseBatch.total_amount > PlatformExpenseBatch.paid_amount)
            .order_by(PlatformExpenseBatch.period_end.desc()).limit(200)
        )).all()
        return {
            "business_expenses": [
                {"id": row.id, "due": str(money(row.amount) - money(row.paid_amount)),
                 "due_on": row.due_on.isoformat() if row.due_on else None}
                for row in expenses
            ],
            "platform_expense_batches": [
                {"id": row.id, "supplier_id": row.supplier_id,
                 "period_start": row.period_start.isoformat(), "period_end": row.period_end.isoformat(),
                 "due": str(money(row.total_amount) - money(row.paid_amount))}
                for row in platform_batches
            ],
            "employees": [
                {"line_id": row.id, "user_id": row.user_id,
                 "due": str(money(row.net) - money(row.paid_amount))}
                for row in payroll
            ],
        }

    async def transfer(self,p:CashTransferIn,actor:int):
        """Transfer is an asset-to-asset journal, posted atomically with its audit source."""
        if p.source_cash_id==p.target_cash_id:fail('Cannot transfer to same account')
        source=await self._cash(p.source_cash_id)
        target=await self._cash(p.target_cash_id)
        amount=money(p.amount)
        fee=money(p.fee_amount)
        if fee < 0 or fee >= amount:
            fail('کارمزد انتقال باید صفر یا بیشتر و کمتر از مبلغ ناخالص انتقال باشد')
        net=money(amount-fee)
        transfer_data = p.model_dump()
        transfer_data['external_reference'] = self._reference('TRF', p.transferred_on, p.external_reference)
        lines=[(target.account_code,net,'واریز خالص به حساب مقصد'),(source.account_code,-amount,'خروج ناخالص از حساب مبدأ')]
        if fee:
            lines.append(('6250',fee,'کارمزد انتقال از کیف پول / حساب'))
        journal=await self._journal(actor,f'انتقال بین حساب‌ها: {p.description}','cash_transfer',None,p.transferred_on,lines)
        x=CashTransfer(**{**transfer_data,'amount':amount,'fee_amount':fee},created_by=actor,journal_entry_id=journal.id)
        self.db.add(x);await self.db.flush()
        journal.source_id=x.id
        await self.db.commit();await self.db.refresh(x);return x
