from datetime import datetime, timezone
from types import SimpleNamespace

from app.modules.inventory.service import (
    warranty_allows_product_identity_correction,
    warranty_correction_block_message,
)


def warranty(status, *, outbound_at=None, activated_at=None, serial="2026-11-09-000394-8"):
    return SimpleNamespace(
        status=status,
        outbound_at=outbound_at,
        activated_at=activated_at,
        serial=serial,
    )


def test_unused_store_warranty_can_be_reclassified():
    assert warranty_allows_product_identity_correction(warranty("inactive")) is True


def test_never_outbound_no_warranty_unit_can_be_reclassified():
    assert warranty_allows_product_identity_correction(warranty("not_applicable")) is True


def test_returned_unit_can_be_reclassified_without_resetting_warranty_history():
    outbound = datetime(2026, 11, 10, tzinfo=timezone.utc)
    activated = datetime(2026, 11, 10, tzinfo=timezone.utc)
    record = warranty("returned", outbound_at=outbound, activated_at=activated)
    assert warranty_allows_product_identity_correction(record) is True
    # The helper is deliberately read-only: historical dates remain intact.
    assert record.outbound_at == outbound
    assert record.activated_at == activated


def test_grace_active_expired_and_void_warranties_remain_blocked():
    for status in ("grace", "active", "expired", "void"):
        assert warranty_allows_product_identity_correction(warranty(status)) is False


def test_not_applicable_with_outbound_history_remains_blocked():
    outbound = datetime(2026, 11, 10, tzinfo=timezone.utc)
    assert warranty_allows_product_identity_correction(
        warranty("not_applicable", outbound_at=outbound)
    ) is False


def test_block_message_explains_current_state_and_history():
    outbound = datetime(2026, 11, 10, tzinfo=timezone.utc)
    message = warranty_correction_block_message(
        warranty("grace", outbound_at=outbound)
    )
    assert "2026-11-09-000394-8" in message
    assert "مهلت انتظار" in message
    assert "تاریخ خروج" in message
