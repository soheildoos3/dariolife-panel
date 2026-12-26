from types import SimpleNamespace
from datetime import date

import pytest

from app.modules.inventory.constants import ProductItemStatus
from app.modules.sales.service import SalesError, SalesService


class FakeSession:
    def __init__(self, invoice, item):
        self.invoice = invoice
        self.item = item
        self.calls = 0
        self.committed = False
        self.rolled_back = False

    async def scalar(self, statement):
        self.calls += 1
        return self.invoice if self.calls == 1 else self.item

    async def get(self, model, key):
        return self.item

    async def refresh(self, obj, attrs=None):
        return None

    async def commit(self):
        self.committed = True

    async def rollback(self):
        self.rolled_back = True


@pytest.mark.asyncio
async def test_cancelled_invoice_reopens_only_after_new_stock_reservations():
    line = SimpleNamespace(id=12, item_id=44, variant_id=7, location_id=3, reservation_id=8)
    invoice = SimpleNamespace(
        id=21, number="INV-0021", status="cancelled", lines=[line],
        confirmed_by=9, confirmed_at="previous-confirmation",
    )
    item = SimpleNamespace(
        id=44, status=ProductItemStatus.IN_STOCK, location_id=5, variant_id=7,
    )
    session = FakeSession(invoice, item)
    service = SalesService(session)
    reservations = []
    audits = []

    async def reserve(payload, *, commit=True):
        reservations.append(payload)
        return SimpleNamespace(id=99)

    async def audit(**kwargs):
        audits.append(kwargs)

    service.inventory.reserve = reserve
    async def lock_stock(*args, **kwargs):
        return SimpleNamespace(quantity=3, reserved=0)
    service.inventory.repo.get_stock = lock_stock
    service.accounting.log_audit = audit

    updated = await service.reopen_cancelled(21, "لغو اشتباه ثبت شده بود", user_id=4)

    assert updated.status == "draft"
    assert updated.confirmed_by is None
    assert updated.confirmed_at is None
    assert line.reservation_id == 99
    assert line.location_id == 5
    assert len(reservations) == 1
    assert session.committed is True
    assert session.rolled_back is False
    assert audits[0]["action"] == "sales.invoice.reopen_cancelled"


@pytest.mark.asyncio
async def test_cancelled_invoice_reopen_rolls_back_when_item_is_not_available():
    line = SimpleNamespace(id=12, item_id=44, variant_id=7, location_id=3, reservation_id=8)
    invoice = SimpleNamespace(id=21, number="INV-0021", status="cancelled", lines=[line])
    item = SimpleNamespace(
        id=44, status=ProductItemStatus.RESERVED, location_id=5, variant_id=7,
    )
    session = FakeSession(invoice, item)
    service = SalesService(session)

    async def unexpected_reserve(*args, **kwargs):
        raise AssertionError("reserve must not run for an unavailable item")

    service.inventory.reserve = unexpected_reserve
    async def lock_stock(*args, **kwargs):
        return SimpleNamespace(quantity=3, reserved=0)
    service.inventory.repo.get_stock = lock_stock

    with pytest.raises(SalesError, match="موجودی آزاد نیست"):
        await service.reopen_cancelled(21, "لغو اشتباه ثبت شده بود", user_id=4)

    assert session.committed is False
    assert session.rolled_back is True
    assert invoice.status == "cancelled"


def test_user_category_create_schema_accepts_custom_type_with_base_behavior():
    from app.modules.user.schemas import UserCategoryCreate

    category = UserCategoryCreate(
        code="tailor_lead",
        name="سرپرست خیاطی",
        base_type="employee",
    )
    assert category.code == "tailor_lead"
    assert category.base_type == "employee"
