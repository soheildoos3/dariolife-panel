"""Regression coverage for monthly platform expense aggregation."""
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.db.base import Base
from app.modules.accounting.model import JournalEntry
from app.modules.treasury.model import (
    PlatformExpenseBatch,
    PlatformExpenseBatchLine,
    PlatformExpenseBatchPayment,
    PlatformWalletReconciliation,
)
from app.modules.treasury.schemas import (
    PlatformExpenseBatchIn,
    PlatformExpenseBatchPaymentIn,
    PlatformWalletReconciliationIn,
)
from app.modules.treasury.service import TreasuryService
import app.modules.models  # noqa: F401 - register all models


def test_monthly_batch_accepts_one_month_and_multiple_category_totals():
    payload = PlatformExpenseBatchIn(
        supplier_id=1,
        period_on=date(2026, 11, 13),
        lines=[
            {"category_id": 10, "amount": "250000"},
            {"category_id": 11, "amount": "75000"},
        ],
    )
    assert payload.period_on == date(2026, 11, 13)
    assert sum((line.amount for line in payload.lines), Decimal("0")) == Decimal("325000")


def test_monthly_batch_rejects_duplicate_category_and_payment_over_total():
    with pytest.raises(ValidationError):
        PlatformExpenseBatchIn(
            supplier_id=1,
            period_on=date(2026, 11, 1),
            lines=[{"category_id": 10, "amount": "100"}, {"category_id": 10, "amount": "50"}],
        )


def test_blank_aggregate_payment_date_is_allowed_and_reference_is_optional():
    payment = PlatformExpenseBatchPaymentIn(amount="100", bank_account_id=3)
    assert payment.paid_on is None
    assert payment.external_reference is None


def test_month_range_normalizes_any_day_to_calendar_month_end():
    start, end = TreasuryService._month_bounds(date(2026, 11, 13))
    assert start == date(2026, 11, 1)
    assert end == date(2026, 11, 30)
    assert TreasuryService._month_bounds(date(2024, 2, 2))[1] == date(2024, 2, 29)


def test_monthly_platform_tables_and_uniqueness_constraints_exist():
    assert {"platform_expense_batches", "platform_expense_batch_lines", "platform_expense_batch_payments", "platform_wallet_reconciliations"}.issubset(Base.metadata.tables)
    batch_constraints = {c.name for c in PlatformExpenseBatch.__table__.constraints}
    assert "uq_platform_expense_supplier_period" in batch_constraints
    line_constraints = {c.name for c in PlatformExpenseBatchLine.__table__.constraints}
    assert "uq_platform_expense_batch_category" in line_constraints
    payment_constraints = {c.name for c in PlatformExpenseBatchPayment.__table__.constraints}
    assert "uq_platform_expense_batch_payment_reference" in payment_constraints
    reconciliation_constraints = {c.name for c in PlatformWalletReconciliation.__table__.constraints}
    assert "uq_platform_wallet_reconciliation_period" in reconciliation_constraints


def test_monthly_journal_sources_are_idempotent():
    index = next(x for x in JournalEntry.__table__.indexes if x.name == "uq_journal_operational_source")
    from app.modules.accounting.model import OPERATIONAL_SOURCES
    assert "platform_expense_batch" in OPERATIONAL_SOURCES
    assert "platform_expense_batch_payment" in OPERATIONAL_SOURCES
    assert index.unique is True


@pytest.mark.asyncio
async def test_aggregate_payment_without_exact_date_uses_period_end_and_marks_estimated():
    added = []
    db = SimpleNamespace(add=Mock(side_effect=added.append), flush=AsyncMock())
    service = TreasuryService(db)
    service._cash = AsyncMock(return_value=SimpleNamespace(id=3, kind="platform_wallet", account_code="122001"))
    service._journal = AsyncMock(return_value=SimpleNamespace(id=91))
    batch = SimpleNamespace(id=7, total_amount=Decimal("500"), paid_amount=Decimal("0"), period_end=date(2026, 11, 30))

    result = await service._platform_batch_payment(
        batch,
        PlatformExpenseBatchPaymentIn(amount="300", bank_account_id=3),
        actor=1,
    )

    payment = next(item for item in added if isinstance(item, PlatformExpenseBatchPayment))
    assert result is payment
    assert payment.paid_on == date(2026, 11, 30)
    assert payment.date_is_estimated is True
    assert batch.paid_amount == Decimal("300.00")
    service._journal.assert_awaited_once()


@pytest.mark.asyncio
async def test_aggregate_payment_rejects_amount_above_monthly_balance():
    db = SimpleNamespace(add=Mock(), flush=AsyncMock())
    service = TreasuryService(db)
    service._cash = AsyncMock(return_value=SimpleNamespace(id=3, kind="platform_wallet", account_code="122001"))
    batch = SimpleNamespace(id=7, total_amount=Decimal("500"), paid_amount=Decimal("400"), period_end=date(2026, 11, 30))
    with pytest.raises(HTTPException):
        await service._platform_batch_payment(
            batch,
            PlatformExpenseBatchPaymentIn(amount="101", bank_account_id=3),
            actor=1,
        )


def test_monthly_expense_migration_is_additive_and_extends_source_index():
    migration = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "d1c8a7e5f902_monthly_platform_expenses.py"
    source = migration.read_text()
    assert 'down_revision: Union[str, Sequence[str], None] = "c7e2a96b4d10"' in source
    for table in ("platform_expense_batches", "platform_expense_batch_lines", "platform_expense_batch_payments", "platform_wallet_reconciliations"):
        assert f'op.create_table(\n        "{table}"' in source
    assert "platform_expense_batch_payment" in source
    assert "op.drop_index(\"uq_journal_operational_source\"" in source
