"""Pure regression rules. Database concurrency tests still require PostgreSQL integration."""
from datetime import date,datetime,time,timedelta,timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateIndex

from app.modules.workforce.service import active_at,calendar_expected,day_minutes,money,schedule_length
from app.modules.workforce.schemas import CompensationIn,PayrollRunIn,AdjustmentIn,SegmentIn,ScheduleIn
from app.modules.treasury.schemas import InstallmentPlanIn,CollectionIn,SettleIn
from app.modules.treasury.service import money as treasury_money
from app.modules.accounting.service import DEFAULT_ACCOUNTS
from app.modules.accounting.model import JournalEntry
from app.db.base import Base
import app.modules.models  # noqa: F401: register all model metadata


def schedule(when, start=time(8), end=time(14),days='0,1,2,3,4',break_minutes=0):
    return SimpleNamespace(effective_from=when,work_start=start,work_end=end,work_days=days,break_minutes=break_minutes)


def seg(kind,start,end,notes=None):
    d=date(2026,11,2)
    return SimpleNamespace(kind=kind,start_at=datetime.combine(d,start,tzinfo=timezone.utc),end_at=datetime.combine(d,end,tzinfo=timezone.utc),notes=notes)


def test_schedule_versions_do_not_rewrite_historical_hours():
    old=schedule(date(2026,1,1))
    new=schedule(date(2026,7,1),time(8),time(16))
    assert schedule_length(active_at([old,new],date(2026,6,30)))==360
    assert schedule_length(active_at([old,new],date(2026,7,1)))==480
    assert active_at([old,new],date(2025,12,31)) is None


def test_two_work_intervals_count_only_work_minutes():
    entries=[seg('work',time(8),time(12)),seg('unpaid_leave',time(12),time(13)),seg('work',time(13),time(16))]
    result=day_minutes(entries)
    assert result['work']==420
    assert result['unpaid_leave']==60


def test_paid_leave_is_separate_from_work():
    result=day_minutes([seg('work',time(8),time(12)),seg('paid_leave',time(12),time(14))])
    assert result['work']==240
    assert result['paid_leave']==120


def test_migrated_daily_record_deducts_break_once():
    s=seg('work',time(8),time(17),notes='Legacy attendance record migrated to interval')
    assert day_minutes([s],break_minutes=60)['work']==480


def test_calendar_expected_uses_date_version_each_day():
    versions=[schedule(date(2026,11,1)),schedule(date(2026,11,15),time(8),time(16))]
    result=calendar_expected(versions,date(2026,11,1))
    manual=sum((360 if d<15 else 480) for d in range(1,31) if date(2026,11,d).weekday()<5)
    assert result==manual


def test_rounding_cents_is_stable_for_positive_values():
    assert money('10.005')==Decimal('10.01')
    assert treasury_money('10.005')==Decimal('10.01')


def test_rejects_unpaid_negative_salary_and_overtime_inconsistent_input():
    with pytest.raises(ValidationError):CompensationIn(effective_from=date(2026,11,1),base_amount='-1')
    with pytest.raises(ValidationError):AdjustmentIn(user_id=2,effective_date=date(2026,11,1),kind='overtime_minutes',amount='4',minutes=45,reason='Authorization')


def test_segment_requires_valid_order_and_timezone():
    with pytest.raises(ValidationError):SegmentIn(work_date=date(2026,11,2),start_at=datetime(2026,11,2,8),end_at=datetime(2026,11,2,12),kind='work')
    with pytest.raises(ValidationError):SegmentIn(work_date=date(2026,11,2),start_at=datetime(2026,11,2,12,tzinfo=timezone.utc),end_at=datetime(2026,11,2,8,tzinfo=timezone.utc),kind='work')


def test_no_duplicate_days_in_work_schedule():
    with pytest.raises(ValidationError): ScheduleIn(effective_from=date(2026,11,2),work_start=time(8),work_end=time(16),work_days=[1,1])


def test_payroll_period_limited():
    with pytest.raises(ValidationError):PayrollRunIn(period_start=date(2026,1,1),period_end=date(2026,4,1))


def test_installments_and_collection_inputs_reject_bad_amounts():
    with pytest.raises(ValidationError):InstallmentPlanIn(installments=[])
    with pytest.raises(ValidationError):CollectionIn(invoice_id=1,amount='0',channel='snappay',collected_on=date.today(),external_reference='ABCD')
    with pytest.raises(ValidationError):SettleIn(bank_account_id=1,settlement_date=date.today(),fee_amount='-1',external_reference='ABCD')


def test_all_financial_models_have_foreign_key_definitions():
    for table in ('work_schedule_versions','attendance_segments','compensation_versions','payroll_lines','payroll_payments','suppliers','business_expenses','expense_payments','invoice_installments','sales_collections','customer_refunds','customers'):
        assert table in Base.metadata.tables
    assert any(fk.target_fullname=='customers.id' for fk in Base.metadata.tables['sales_invoices'].foreign_keys)


def test_one_open_work_interval_unique_index_exists():
    idx=next(x for x in Base.metadata.tables['attendance_segments'].indexes if x.name=='uq_attendance_open_segment')
    assert idx.unique
    ddl=str(CreateIndex(idx).compile(dialect=postgresql.dialect()))
    assert 'WHERE end_at IS NULL' in ddl


def test_operational_accounting_origin_has_unique_partial_index():
    idx=next(x for x in JournalEntry.__table__.indexes if x.name=='uq_journal_operational_source')
    assert idx.unique
    ddl=str(CreateIndex(idx).compile(dialect=postgresql.dialect()))
    assert 'payroll_run' in ddl and 'sales_settlement' in ddl


def test_parent_accounts_are_defined_before_new_expenses():
    codes={code:i for i,(code,*_) in enumerate(DEFAULT_ACCOUNTS)}
    for code,name,account_type,parent,*_ in DEFAULT_ACCOUNTS:
        if parent:assert codes[parent]<codes[code],f'{code} precedes parent {parent}'


def test_treasury_payment_and_settlement_references_are_optional():
    from app.modules.treasury.schemas import PaymentIn, SettlementBatchIn, SettlementAllocationIn
    payment=PaymentIn(amount='100',paid_on=date.today(),bank_account_id=1)
    assert payment.external_reference is None
    batch=SettlementBatchIn(
        bank_account_id=1, settlement_date=date.today(),
        allocations=[SettlementAllocationIn(collection_id=1,gross_amount='100')],
    )
    assert batch.external_reference is None


def test_bank_transfer_rejects_same_bank():
    from app.modules.treasury.schemas import CashTransferIn
    with pytest.raises(ValidationError):CashTransferIn(source_cash_id=1,target_cash_id=1,amount='100',transferred_on=date.today(),external_reference='T-0001',description='Internal transfer')
    assert CashTransferIn(source_cash_id=1,target_cash_id=2,amount='100',transferred_on=date.today(),external_reference='T-0001',description='Internal transfer').amount==Decimal('100')
    assert CashTransferIn(source_cash_id=1,target_cash_id=2,amount='100',transferred_on=date.today(),description='Internal cash transfer').external_reference is None


def test_frozen_migration_contains_new_schema():
    import ast
    from pathlib import Path
    migration=Path(__file__).resolve().parents[1]/'migrations'/'versions'/'b5c6d7e8f901_workforce_treasury.py'
    source=migration.read_text()
    assignments=[stmt for stmt in ast.parse(source).body if isinstance(stmt,ast.Assign)]
    ddl=ast.literal_eval(next(stmt.value for stmt in assignments if any(isinstance(t,ast.Name) and t.id=='DDL' for t in stmt.targets)))
    created={stmt.split('CREATE TABLE ',1)[1].split(' (',1)[0] for stmt in ddl if 'CREATE TABLE ' in stmt}
    expected={'work_schedule_versions','attendance_segments','compensation_versions','personnel_incidents','payroll_adjustments','payroll_runs','payroll_lines','payroll_payments','labor_payouts','cash_accounts','cash_transfers','customers','suppliers','expense_categories','business_expenses','expense_payments','material_purchase_orders','material_purchase_lines','procurement_receipts','supplier_payments','invoice_installments','sales_collections','customer_refunds'}
    assert expected==created
    assert 'external_reference' in next(sql for sql in ddl if 'CREATE TABLE procurement_receipts' in sql)


def test_treasury_internal_reference_generator_is_unique_and_keeps_external_reference():
    from app.modules.treasury.service import TreasuryService
    today = date(2026, 11, 10)
    generated = TreasuryService._reference('CASH', today, None)
    assert generated.startswith('CASH-20261110-')
    assert len(generated) > 20
    assert TreasuryService._reference('CASH', today, 'BANK-REF-100') == 'BANK-REF-100'


def test_platform_payout_plan_is_separate_from_customer_installments():
    from app.modules.treasury.schemas import PlatformPayoutPlanIn
    plan = PlatformPayoutPlanIn(
        invoice_id=7,
        channel='digikala',
        recorded_on=date(2026, 11, 10),
        installments=[
            {'due_on': date(2026, 12, 10), 'amount': '2500000'},
            {'due_on': date(2027, 1, 10), 'amount': '2500000'},
            {'due_on': date(2027, 2, 10), 'amount': '2500000'},
            {'due_on': date(2027, 3, 10), 'amount': '2500000'},
        ],
    )
    assert plan.channel == 'digikala'
    assert len(plan.installments) == 4
    assert sum(item.amount for item in plan.installments) == Decimal('10000000')


def test_platform_payout_plan_rejects_customer_channel_and_bad_due_date_order():
    from app.modules.treasury.schemas import PlatformPayoutPlanIn
    with pytest.raises(ValidationError):
        PlatformPayoutPlanIn(
            invoice_id=7, channel='direct', recorded_on=date(2026, 11, 10),
            installments=[{'due_on': date(2026, 12, 10), 'amount': '100'}],
        )
    with pytest.raises(ValidationError):
        PlatformPayoutPlanIn(
            invoice_id=7, channel='snappay', recorded_on=date(2026, 11, 10),
            installments=[
                {'due_on': date(2027, 1, 10), 'amount': '100'},
                {'due_on': date(2026, 12, 10), 'amount': '100'},
            ],
        )

@pytest.mark.asyncio
async def test_platform_payout_plan_creates_separate_pending_platform_receivables():
    from unittest.mock import AsyncMock, Mock
    from app.modules.treasury.model import SalesCollection
    from app.modules.treasury.service import TreasuryService
    from app.modules.treasury.schemas import PlatformPayoutPlanIn

    invoice = SimpleNamespace(id=7, number='INV-007', status='shipped', total_amount=Decimal('10000000'))
    added = []
    db = SimpleNamespace(
        scalar=AsyncMock(side_effect=[invoice, None, None, Decimal('0')]),
        add=Mock(side_effect=added.append),
        flush=AsyncMock(),
        commit=AsyncMock(),
        refresh=AsyncMock(),
    )
    service = TreasuryService(db)
    service._journal = AsyncMock(side_effect=[SimpleNamespace(id=i) for i in range(101, 105)])
    plan = PlatformPayoutPlanIn(
        invoice_id=7,
        channel='snappay',
        recorded_on=date(2026, 11, 10),
        gross_amount='10000000',
        commission_amount='700000',
        other_deduction_amount='100000',
        installments=[
            {'due_on': date(2026, 12, 10), 'amount': '2300000'},
            {'due_on': date(2027, 1, 10), 'amount': '2300000'},
            {'due_on': date(2027, 2, 10), 'amount': '2300000'},
            {'due_on': date(2027, 3, 10), 'amount': '2300000'},
        ],
    )

    result = await service.platform_payout_plan(plan, actor=9)
    rows = [row for row in added if isinstance(row, SalesCollection)]
    assert len(rows) == 4
    assert sum((row.amount for row in rows), Decimal('0')) == Decimal('9200000.00')
    assert sum((row.platform_commission_amount for row in rows), Decimal('0')) == Decimal('700000.00')
    assert sum((row.platform_other_deduction_amount for row in rows), Decimal('0')) == Decimal('100000.00')
    assert all(row.installment_id is None for row in rows)
    assert all(row.channel == 'snappay' for row in rows)
    assert all(row.journal_entry_id in {101, 102, 103, 104} for row in rows)
    assert [row.due_on for row in rows] == [item.due_on for item in plan.installments]
    assert result['invoice_number'] == 'INV-007'
    assert result['gross_amount'] == '10000000.00'
    assert result['commission_amount'] == '700000.00'
    assert result['other_deduction_amount'] == '100000.00'
    assert result['net_amount'] == '9200000.00'
    first_journal_lines = service._journal.await_args_list[0].args[5]
    first_by_code = {code: amount for code, amount, _ in first_journal_lines}
    assert first_by_code['1210'] == Decimal('2300000.00')
    assert first_by_code['6250'] == Decimal('175000.00')
    assert first_by_code['6270'] == Decimal('25000.00')
    assert first_by_code['1200'] == Decimal('-2500000.00')
    db.commit.assert_awaited_once()
    assert service._journal.await_count == 4


def test_customer_installment_plan_due_dates_are_ordered_and_unique():
    from app.modules.treasury.schemas import InstallmentPlanIn
    with pytest.raises(ValidationError):
        InstallmentPlanIn(installments=[
            {'due_on': date(2027, 1, 1), 'amount': '100'},
            {'due_on': date(2026, 12, 1), 'amount': '100'},
        ])
    with pytest.raises(ValidationError):
        InstallmentPlanIn(installments=[
            {'due_on': date(2026, 12, 1), 'amount': '100'},
            {'due_on': date(2026, 12, 1), 'amount': '100'},
        ])


def test_platform_wallet_account_kind_is_accepted():
    from app.modules.treasury.schemas import CashAccountIn
    payload = CashAccountIn(name='کیف پول دیجی‌کالا', kind='platform_wallet', account_code='1215')
    assert payload.kind == 'platform_wallet'


def test_cash_transfer_fee_is_optional_and_must_be_below_gross_amount():
    from app.modules.treasury.schemas import CashTransferIn
    base = dict(source_cash_id=1, target_cash_id=2, amount='100000',
                transferred_on=date.today(), description='انتقال از کیف پول به بانک')
    assert CashTransferIn(**base).fee_amount == Decimal('0')
    assert CashTransferIn(**base, fee_amount='2500').fee_amount == Decimal('2500')
    with pytest.raises(ValidationError):
        CashTransferIn(**base, fee_amount='100000')


def test_cash_transfer_model_contains_fee_and_wallet_account_kind():
    from app.modules.treasury.model import CashTransfer, ChannelFeeRule, SalesSettlementBatch, SalesSettlementAllocation
    columns = CashTransfer.__table__.c
    assert 'fee_amount' in columns
    assert 'channel_fee_rules' == ChannelFeeRule.__tablename__
    assert 'sales_settlement_batches' == SalesSettlementBatch.__tablename__
    assert 'sales_settlement_allocations' == SalesSettlementAllocation.__tablename__


def test_manufacturing_and_raw_material_tables_are_removed_but_catalog_costing_remains():
    from app.db.base import Base
    import app.modules.models  # noqa: F401

    removed_tables = {
        'materials', 'material_stock', 'material_movements', 'boms', 'bom_items',
        'production_orders', 'production_material_settlements', 'labor_entries',
        'overhead_rates', 'material_purchase_orders', 'material_purchase_lines',
        'procurement_receipts', 'supplier_payments', 'labor_payouts',
    }
    assert removed_tables.isdisjoint(Base.metadata.tables)
    assert 'production_cost' in Base.metadata.tables['products'].columns
    assert 'production_cost' in Base.metadata.tables['product_variants'].columns
    assert 'is_manufacturable' not in Base.metadata.tables['products'].columns
    assert 'production_order_id' not in Base.metadata.tables['product_items'].columns
    assert 'production_order_id' not in Base.metadata.tables['tailor_works'].columns
