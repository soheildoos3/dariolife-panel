from datetime import date
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.modules.treasury.schemas import (
    ChannelFeeRuleIn,
    SettlementAllocationIn,
    SettlementBatchIn,
)


def test_fee_rule_accepts_channel_wide_percentage_rule():
    rule = ChannelFeeRuleIn(
        channel_id=1,
        fee_type="percent",
        fee_value=Decimal("7.5"),
        effective_from=date(2026, 11, 1),
    )
    assert rule.product_id is None
    assert rule.variant_id is None
    assert rule.fee_type == "percent"


def test_fee_rule_requires_product_for_variant_scope():
    with pytest.raises(ValidationError):
        ChannelFeeRuleIn(
            channel_id=1,
            variant_id=12,
            fee_type="percent",
            fee_value=Decimal("7"),
        )


def test_fee_rule_rejects_percentage_over_one_hundred():
    with pytest.raises(ValidationError):
        ChannelFeeRuleIn(
            channel_id=1,
            fee_type="percent",
            fee_value=Decimal("101"),
        )


def test_settlement_batch_rejects_duplicate_collection_ids():
    with pytest.raises(ValidationError):
        SettlementBatchIn(
            bank_account_id=1,
            settlement_date=date(2026, 11, 9),
            external_reference="SET-2026-001",
            allocations=[
                {"collection_id": 5, "gross_amount": "1000", "fee_amount": "50"},
                {"collection_id": 5, "gross_amount": "1000", "fee_amount": "50"},
            ],
        )


def test_settlement_batch_rejects_fee_equal_to_gross():
    with pytest.raises(ValidationError):
        SettlementAllocationIn(
            collection_id=5,
            gross_amount=Decimal("1000"),
            fee_amount=Decimal("1000"),
        )


def test_settlement_batch_accepts_multiple_collections():
    batch = SettlementBatchIn(
        bank_account_id=1,
        settlement_date=date(2026, 11, 9),
        external_reference="SET-2026-002",
        allocations=[
            {"collection_id": 5, "gross_amount": "1000", "fee_amount": "50"},
            {"collection_id": 6, "gross_amount": "2000", "fee_amount": "80"},
        ],
    )
    assert len(batch.allocations) == 2
    assert sum(x.gross_amount for x in batch.allocations) == Decimal("3000")


def test_settlement_batch_validates_combined_commission_gateway_and_other_deductions():
    batch = SettlementBatchIn(
        bank_account_id=1,
        settlement_date=date(2026, 11, 9),
        external_reference="SET-2026-003",
        allocations=[{
            "collection_id": 7,
            "gross_amount": "1000",
            "fee_amount": "40",
            "gateway_fee_amount": "10",
            "other_deduction_amount": "5",
        }],
    )
    allocation = batch.allocations[0]
    assert allocation.fee_amount + allocation.gateway_fee_amount + allocation.other_deduction_amount == Decimal("55")

    with pytest.raises(ValidationError):
        SettlementBatchIn(
            bank_account_id=1,
            settlement_date=date(2026, 11, 9),
            external_reference="SET-2026-004",
            allocations=[{
                "collection_id": 8,
                "gross_amount": "100",
                "fee_amount": "60",
                "gateway_fee_amount": "30",
                "other_deduction_amount": "10",
            }],
        )


def test_settlement_batch_accepts_detailed_platform_deductions():
    batch = SettlementBatchIn(
        bank_account_id=1,
        settlement_date=date(2026, 11, 11),
        allocations=[{
            "collection_id": 15,
            "gross_amount": "1000000",
            "fee_amount": "120000",
            "storage_fee_amount": "20000",
            "processing_fee_amount": "10000",
            "packaging_fee_amount": "5000",
            "return_fee_amount": "0",
            "other_platform_fee_amount": "3000",
            "gateway_fee_amount": "0",
            "other_deduction_amount": "2000",
        }],
    )
    allocation = batch.allocations[0]
    deductions = (
        allocation.fee_amount + allocation.storage_fee_amount + allocation.processing_fee_amount
        + allocation.packaging_fee_amount + allocation.return_fee_amount
        + allocation.other_platform_fee_amount + allocation.gateway_fee_amount
        + allocation.other_deduction_amount
    )
    assert deductions == Decimal("160000")
    assert allocation.gross_amount - deductions == Decimal("840000")


def test_settlement_batch_rejects_deductions_that_consume_gross_amount():
    with pytest.raises(ValidationError):
        SettlementAllocationIn(
            collection_id=16,
            gross_amount="1000",
            fee_amount="100",
            storage_fee_amount="300",
            processing_fee_amount="200",
            packaging_fee_amount="100",
            return_fee_amount="100",
            other_platform_fee_amount="100",
            other_deduction_amount="100",
        )


def test_settlement_models_store_each_marketplace_deduction_separately():
    from app.modules.treasury.model import SalesSettlementBatch, SalesSettlementAllocation

    for model in (SalesSettlementBatch, SalesSettlementAllocation):
        columns = model.__table__.c
        assert "storage_fee_amount" in columns
        assert "processing_fee_amount" in columns
        assert "packaging_fee_amount" in columns
        assert "return_fee_amount" in columns
        assert "other_platform_fee_amount" in columns


@pytest.mark.asyncio
async def test_settle_batch_credits_wallet_net_and_posts_each_fee_to_its_own_account():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock

    from app.modules.treasury.model import SalesSettlementBatch, SalesSettlementAllocation
    from app.modules.treasury.service import TreasuryService

    collection = SimpleNamespace(
        id=15,
        channel="digikala",
        status="pending",
        amount=Decimal("1000000"),
        settled_gross_amount=Decimal("0"),
        settled_amount=Decimal("0"),
        fee_amount=Decimal("0"),
        settlement_date=None,
        cash_account_id=None,
    )
    cash = SimpleNamespace(id=4, account_code="122001")
    added = []

    def add_row(row):
        if isinstance(row, SalesSettlementBatch):
            row.id = 88
        added.append(row)

    db = SimpleNamespace(
        scalars=AsyncMock(return_value=SimpleNamespace(all=lambda: [collection])),
        add=Mock(side_effect=add_row),
        flush=AsyncMock(),
        commit=AsyncMock(),
        refresh=AsyncMock(),
    )
    service = TreasuryService(db)
    service._cash = AsyncMock(return_value=cash)
    journal = SimpleNamespace(id=901, source_id=None)
    service._journal = AsyncMock(return_value=journal)

    payload = SettlementBatchIn(
        bank_account_id=4,
        settlement_date=date(2026, 11, 11),
        allocations=[{
            "collection_id": 15,
            "gross_amount": "1000000",
            "fee_amount": "120000",
            "storage_fee_amount": "20000",
            "processing_fee_amount": "10000",
            "packaging_fee_amount": "5000",
            "other_platform_fee_amount": "3000",
        }],
    )
    result = await service.settle_batch(payload, actor=1)

    batch = next(row for row in added if isinstance(row, SalesSettlementBatch))
    allocation = next(row for row in added if isinstance(row, SalesSettlementAllocation))
    assert result is batch
    assert batch.journal_entry_id == 901
    assert batch.gross_amount == Decimal("1000000.00")
    assert batch.fee_amount == Decimal("158000.00")
    assert batch.net_amount == Decimal("842000.00")
    assert batch.storage_fee_amount == Decimal("20000.00")
    assert batch.processing_fee_amount == Decimal("10000.00")
    assert batch.packaging_fee_amount == Decimal("5000.00")
    assert batch.other_platform_fee_amount == Decimal("3000.00")
    assert allocation.net_amount == Decimal("842000.00")
    assert collection.settled_gross_amount == Decimal("1000000.00")
    assert collection.settled_amount == Decimal("842000.00")
    assert collection.fee_amount == Decimal("158000.00")
    assert journal.source_id == 88

    journal_entries = service._journal.await_args.args[5]
    by_code = {code: amount for code, amount, _ in journal_entries}
    assert by_code["122001"] == Decimal("842000.00")
    assert by_code["6250"] == Decimal("120000.00")
    assert by_code["6281"] == Decimal("20000.00")
    assert by_code["6282"] == Decimal("10000.00")
    assert by_code["6283"] == Decimal("5000.00")
    assert by_code["6286"] == Decimal("3000.00")
    assert by_code["1210"] == Decimal("-1000000.00")
    db.commit.assert_awaited_once()


def test_platform_payout_plan_accepts_single_lump_sum_payout():
    from app.modules.treasury.schemas import PlatformPayoutPlanIn

    plan = PlatformPayoutPlanIn(
        invoice_id=25,
        channel="digikala",
        recorded_on=date(2026, 11, 11),
        installments=[{"due_on": date(2026, 11, 25), "amount": "1250000"}],
    )
    assert len(plan.installments) == 1
    assert plan.installments[0].amount == Decimal("1250000")


def test_platform_deduction_accounts_are_in_default_chart():
    from app.modules.accounting.service import DEFAULT_ACCOUNTS

    by_code = {code: (name, account_type, parent, allow_posting) for code, name, account_type, parent, allow_posting in DEFAULT_ACCOUNTS}
    assert by_code["6280"][1:] == ("expense", "6000", False)
    for code in ("6281", "6282", "6283", "6284", "6286"):
        assert by_code[code][1:] == ("expense", "6280", True)


def test_platform_payout_plan_records_order_level_commission_and_other_deduction():
    from app.modules.treasury.schemas import PlatformPayoutPlanIn
    from app.modules.treasury.model import SalesCollection

    plan = PlatformPayoutPlanIn(
        invoice_id=31,
        channel="digikala",
        recorded_on=date(2026, 11, 11),
        gross_amount="1000000",
        commission_amount="120000",
        other_deduction_amount="35000",
        installments=[{"due_on": date(2026, 11, 20), "amount": "845000"}],
    )
    assert plan.gross_amount == Decimal("1000000")
    assert plan.commission_amount == Decimal("120000")
    assert plan.other_deduction_amount == Decimal("35000")
    assert plan.installments[0].amount == Decimal("845000")
    assert "platform_commission_amount" in SalesCollection.__table__.c
    assert "platform_other_deduction_amount" in SalesCollection.__table__.c


def test_platform_payout_plan_rejects_order_deductions_equal_to_gross():
    from app.modules.treasury.schemas import PlatformPayoutPlanIn

    with pytest.raises(ValidationError):
        PlatformPayoutPlanIn(
            invoice_id=32,
            channel="digikala",
            recorded_on=date(2026, 11, 11),
            gross_amount="100000",
            commission_amount="70000",
            other_deduction_amount="30000",
            installments=[{"due_on": date(2026, 11, 20), "amount": "1"}],
        )


@pytest.mark.asyncio
async def test_actual_platform_payout_settlement_records_only_gateway_fee():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock

    from app.modules.treasury.model import SalesSettlementBatch, SalesSettlementAllocation
    from app.modules.treasury.schemas import SettlementBatchIn
    from app.modules.treasury.service import TreasuryService

    collection = SimpleNamespace(
        id=44,
        channel="digikala",
        status="pending",
        amount=Decimal("845000"),
        settled_gross_amount=Decimal("0"),
        settled_amount=Decimal("0"),
        fee_amount=Decimal("0"),
        settlement_date=None,
        cash_account_id=None,
    )
    cash = SimpleNamespace(id=3, account_code="122001")
    added = []

    def add_row(row):
        if isinstance(row, SalesSettlementBatch):
            row.id = 99
        added.append(row)

    db = SimpleNamespace(
        scalars=AsyncMock(return_value=SimpleNamespace(all=lambda: [collection])),
        add=Mock(side_effect=add_row),
        flush=AsyncMock(),
        commit=AsyncMock(),
        refresh=AsyncMock(),
    )
    service = TreasuryService(db)
    service._cash = AsyncMock(return_value=cash)
    journal = SimpleNamespace(id=902, source_id=None)
    service._journal = AsyncMock(return_value=journal)

    payload = SettlementBatchIn(
        bank_account_id=3,
        settlement_date=date(2026, 11, 11),
        allocations=[{
            "collection_id": 44,
            "gross_amount": "845000",
            "gateway_fee_amount": "500",
        }],
    )
    batch = await service.settle_batch(payload, actor=1)

    allocation = next(row for row in added if isinstance(row, SalesSettlementAllocation))
    assert batch.gross_amount == Decimal("845000.00")
    assert batch.gateway_fee_amount == Decimal("500.00")
    assert batch.commission_amount == Decimal("0.00")
    assert batch.other_deduction_amount == Decimal("0.00")
    assert batch.net_amount == Decimal("844500.00")
    assert allocation.gateway_fee_amount == Decimal("500.00")
    journal_entries = service._journal.await_args.args[5]
    by_code = {code: amount for code, amount, _ in journal_entries}
    assert by_code["122001"] == Decimal("844500.00")
    assert by_code["6260"] == Decimal("500.00")
    assert by_code["1210"] == Decimal("-845000.00")
    assert "6250" not in by_code
    assert "6270" not in by_code
