"""A bulk stock discrepancy must never label every serial as moved."""
import asyncio
from datetime import datetime, timezone
from app.modules.inventory.api import invoice_item_search
from app.modules.inventory.constants import QCStatus, ProductItemStatus
from app.modules.inventory.model import ProductItem


class Rows:
    def __init__(self, data):
        self.data = data

    def all(self):
        return self.data


class SearchSession:
    def __init__(self, *, with_transfer=True, available=1):
        self.calls = 0
        self.with_transfer = with_transfer
        self.available = available
        self.item = ProductItem(
            id=10, variant_id=100, serial_number='NOT-MOVED-10',
            warranty_serial=None, unit_cost_snapshot=None,
            qc_status=QCStatus.PASSED, qc_checked_by=None, qc_checked_at=None,
            qc_notes=None, qc_label_printed=False, warranty_label_printed=False,
            status=ProductItemStatus.IN_STOCK, location_id=11, warehouse_id=1,
            received_at=None, moved_out_at=None, sold_at=None,
            created_at=datetime.now(timezone.utc),
        )

    async def scalar(self, stmt):
        return 1

    async def execute(self, stmt):
        self.calls += 1
        if self.calls == 1:
            return Rows([(self.item, 'Product', 'SKU-1', {}, 'Main', 'MAIN', 'A', 'A', 'A')])
        if self.calls == 2:  # variant attribute values
            return Rows([])
        if self.calls == 3:  # aggregate stock by shelf
            return Rows([
                (100, 11, self.available, 0, 'A', 'A', 'A', 'Main', 'MAIN'),
                (100, 22, 2, 0, 'B', 'B', 'B', 'Main', 'MAIN'),
            ])
        if self.calls == 4:  # count of serialized units: three at A, none at B
            return Rows([(100, 11, 3)])
        if self.calls == 5:  # historical quantity-only transfer A -> B
            return Rows([(100, 11, 22)] if self.with_transfer else [])
        raise AssertionError('Unexpected query')


def test_unmoved_serial_not_blocked_by_another_serial_legacy_bulk_transfer():
    db = SearchSession(with_transfer=True, available=1)
    out = asyncio.run(invoice_item_search(q='Prod', offset=0, limit=30, db=db))
    row = out['items'][0]
    assert row['item'].serial_number == 'NOT-MOVED-10'
    assert row['location_name'] == 'A'
    assert row['stock_available_at_location'] == 1
    assert row['location_mismatch'] is False
    # Candidate is available only if operator explicitly decides to verify this serial.
    assert row['location_repair_options'][0]['location_id'] == 22


def test_no_transfers_does_not_create_speculative_repair_or_alert():
    db = SearchSession(with_transfer=False, available=1)
    row = asyncio.run(invoice_item_search(q='Prod', offset=0, limit=30, db=db))['items'][0]
    assert row['location_mismatch'] is False
    assert row['location_repair_options'] == []


def test_no_available_stock_is_reported_without_claiming_serial_was_moved():
    db = SearchSession(with_transfer=True, available=0)
    row = asyncio.run(invoice_item_search(q='Prod', offset=0, limit=30, db=db))['items'][0]
    assert row['stock_available_at_location'] == 0
    assert row['location_mismatch'] is False
