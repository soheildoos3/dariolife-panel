from types import SimpleNamespace
from decimal import Decimal
from datetime import date

import pytest
from pydantic import ValidationError

from app.modules.sales.schemas import ShippedInvoiceMetadataCorrection
from app.modules.sales.service import SalesError, SalesService
from app.modules.sales.model import SalesInvoice
from app.modules.channels.model import SalesChannel
from app.modules.catalog.model import ProductVariant


class FakeSession:
    def __init__(self, invoice, duplicate_id=None):
        self.invoice = invoice
        self.duplicate_id = duplicate_id
        self.scalar_calls = 0
        self.audit_events = []
        self.committed = False

    async def scalar(self, statement):
        self.scalar_calls += 1
        if self.scalar_calls == 1:
            return self.invoice
        # The second scalar query checks the channel + platform-reference uniqueness.
        return self.duplicate_id

    async def get(self, model, key):
        if model is SalesChannel:
            return SimpleNamespace(id=key)
        if model is ProductVariant:
            return SimpleNamespace(id=key)
        return None

    def add(self, obj):
        self.audit_events.append(obj)

    async def flush(self):
        return None

    async def commit(self):
        self.committed = True

    async def rollback(self):
        self.committed = False

    async def refresh(self, obj, attrs=None):
        return None


def make_invoice(status="shipped"):
    return SimpleNamespace(
        id=41,
        number="INV-0041",
        status=status,
        invoice_date=date(2026, 11, 28),
        channel_id=2,
        customer_id=None,
        customer_name="مشتری قبلی",
        customer_phone="09120000000",
        external_reference="OLD-REF",
        notes="یادداشت قبلی",
        lines=[],
    )


@pytest.mark.asyncio
async def test_shipped_invoice_metadata_can_be_corrected_and_audited():
    invoice = make_invoice()
    session = FakeSession(invoice)
    service = SalesService(session)
    payload = ShippedInvoiceMetadataCorrection(
        external_reference="NEW-REF",
        customer_name="مشتری صحیح",
        notes="یادداشت اصلاح‌شده",
        reason="شماره سفارش هنگام ثبت اشتباه بود",
    )

    updated = await service.correct_shipped_metadata(41, payload, user_id=7)

    assert updated.external_reference == "NEW-REF"
    assert updated.customer_name == "مشتری صحیح"
    assert updated.notes == "یادداشت اصلاح‌شده"
    assert updated.number == "INV-0041"
    assert session.committed is True
    assert len(session.audit_events) == 1
    event = session.audit_events[0]
    assert event.action == "sales.invoice.correct_shipped_metadata"
    assert event.before_data["external_reference"] == "OLD-REF"
    assert event.after_data["external_reference"] == "NEW-REF"
    assert event.after_data["correction_reason"] == "شماره سفارش هنگام ثبت اشتباه بود"


@pytest.mark.asyncio
async def test_metadata_correction_is_rejected_for_draft_invoice():
    session = FakeSession(make_invoice(status="draft"))
    service = SalesService(session)
    payload = ShippedInvoiceMetadataCorrection(
        external_reference="NEW-REF",
        reason="اصلاح شماره سفارش اشتباه",
    )

    with pytest.raises(SalesError, match="فقط برای فاکتور ارسال‌شده"):
        await service.correct_shipped_metadata(41, payload, user_id=7)

    assert session.committed is False
    assert session.audit_events == []


def test_metadata_correction_requires_a_reason():
    with pytest.raises(ValidationError):
        ShippedInvoiceMetadataCorrection(external_reference="NEW-REF", reason="abc")


@pytest.mark.asyncio
async def test_metadata_correction_rejects_duplicate_platform_reference():
    session = FakeSession(make_invoice(), duplicate_id=99)
    service = SalesService(session)
    payload = ShippedInvoiceMetadataCorrection(
        external_reference="TAKEN-REF",
        reason="اصلاح شماره سفارش پلتفرم",
    )

    with pytest.raises(SalesError, match="قبلاً ثبت شده"):
        await service.correct_shipped_metadata(41, payload, user_id=7)

    assert session.committed is False
    assert session.audit_events == []


@pytest.mark.asyncio
async def test_platform_correction_recalculates_only_estimated_fee_snapshot():
    invoice = make_invoice()
    line = SimpleNamespace(
        id=5,
        variant_id=12,
        unit_sale_price=Decimal("1000"),
        estimated_fee_amount=Decimal("50"),
        fee_rule_id=3,
    )
    invoice.lines = [line]
    session = FakeSession(invoice)

    class FeeAwareSalesService(SalesService):
        async def _resolve_fee_rule(self, channel_id, variant, on_date):
            assert channel_id == 4
            assert variant.id == 12
            return SimpleNamespace(id=8, fee_type="percent", fee_value=Decimal("10"))

    service = FeeAwareSalesService(session)
    payload = ShippedInvoiceMetadataCorrection(
        channel_id=4,
        reason="پلتفرم فروش هنگام ثبت اشتباه انتخاب شده بود",
    )

    updated = await service.correct_shipped_metadata(41, payload, user_id=7)

    assert updated.channel_id == 4
    assert line.estimated_fee_amount == Decimal("100.00")
    assert line.fee_rule_id == 8
    audit_after = session.audit_events[0].after_data
    assert audit_after["financial_journals_rewritten"] is False
    assert audit_after["stock_movements_rewritten"] is False
    assert audit_after["fee_snapshot_changes"][0]["before_amount"] == "50"
    assert audit_after["fee_snapshot_changes"][0]["after_amount"] == "100.00"

@pytest.mark.asyncio
async def test_cancelled_invoice_metadata_can_be_corrected_with_audit():
    invoice = make_invoice(status="cancelled")
    session = FakeSession(invoice)
    service = SalesService(session)
    payload = ShippedInvoiceMetadataCorrection(
        customer_name="نام اصلاح‌شده",
        reason="اصلاح نام مشتری در فاکتور لغوشده",
    )

    updated = await service.correct_shipped_metadata(41, payload, user_id=7)

    assert updated.customer_name == "نام اصلاح‌شده"
    assert session.committed is True
    assert session.audit_events[0].before_data["customer_name"] == "مشتری قبلی"
    assert session.audit_events[0].after_data["correction_reason"] == "اصلاح نام مشتری در فاکتور لغوشده"
