"""The optional expense due date is a scheduling field, not a journal event."""
from datetime import date
from pathlib import Path
from sqlalchemy import Date
from app.modules.treasury.model import BusinessExpense
from app.modules.treasury.schemas import ExpenseIn, ExpenseDueDateIn


def test_expense_due_date_is_optional_and_can_be_reset():
    base = dict(category_id=1, expense_date=date(2026, 11, 10), amount='25000', description='storage')
    assert ExpenseIn(**base).due_on is None
    assert ExpenseIn(**base, due_on=date(2026, 11, 20)).due_on == date(2026, 11, 20)
    assert ExpenseDueDateIn(due_on=None).due_on is None
    assert ExpenseDueDateIn(due_on=date(2026, 12, 1)).due_on == date(2026, 12, 1)


def test_due_date_column_nullable_without_changing_amounts():
    due = BusinessExpense.__table__.c.due_on
    assert due.nullable
    assert isinstance(due.type, Date)
    assert BusinessExpense.__table__.c.paid_amount.nullable is False


def test_due_date_migration_is_additive():
    source = (Path(__file__).resolve().parents[1] / 'migrations' / 'versions' / 'c7e2a96b4d10_expense_optional_due_date.py').read_text()
    assert "down_revision: Union[str, Sequence[str], None] = 'ab73d91e4c20'" in source
    assert "op.add_column('business_expenses'" in source
    assert "nullable=True" in source
    assert "op.create_index('ix_business_expenses_due_on'" in source

import pytest
from types import SimpleNamespace
from unittest.mock import AsyncMock
from app.modules.treasury.service import TreasuryService


@pytest.mark.asyncio
async def test_edit_due_date_does_not_change_expense_or_paid_amount():
    expense = SimpleNamespace(id=4, amount=1000, paid_amount=250, journal_entry_id=12, due_on=None)
    db = SimpleNamespace(
        scalar=AsyncMock(return_value=expense),
        commit=AsyncMock(), refresh=AsyncMock(),
    )
    service = TreasuryService(db)
    result = await service.expense_due_date_update(4, date(2026, 11, 28))
    assert result is expense
    assert result.due_on == date(2026, 11, 28)
    assert (result.amount, result.paid_amount, result.journal_entry_id) == (1000, 250, 12)
    db.commit.assert_awaited_once()
    db.refresh.assert_awaited_once_with(expense)
