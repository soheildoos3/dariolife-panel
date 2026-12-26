"""Regression tests for one-time stock-transfer approval and cancellation."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.modules.inventory.constants import ProductItemStatus, StockMovementType, StockReservationStatus
from app.modules.inventory_operations.constants import StockTransferStatus
from app.modules.inventory_operations.schemas import StockTransferCreate
from app.modules.inventory_operations.service import InventoryOperationsService, OperationConflictError
from app.modules.inventory_operations.model import StockTransfer
from app.modules.inventory.service import InventoryService


class FakeSession:
    def __init__(self):
        self.added = []
        self.committed = False
        self.rolled_back = False
        self.get = AsyncMock()
        self.scalar = AsyncMock()
        self.scalars = AsyncMock()
        self.execute = AsyncMock()
        self.commit = AsyncMock(side_effect=self._commit)
        self.rollback = AsyncMock(side_effect=self._rollback)
        self.refresh = AsyncMock()

    async def _commit(self):
        self.committed = True

    async def _rollback(self):
        self.rolled_back = True

    def add(self, value):
        self.added.append(value)


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows



def test_create_transfer_schema_requires_a_nonblank_idempotency_token():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        StockTransferCreate(
            variant_id=5, from_location_id=10, to_location_id=20,
            quantity=1, requested_by=9,
        )
    with pytest.raises(ValidationError):
        StockTransferCreate(
            request_token="                ", variant_id=5,
            from_location_id=10, to_location_id=20, quantity=1, requested_by=9,
        )


def test_repeated_create_request_returns_existing_transfer_without_reserving_again():
    db = FakeSession()
    existing = SimpleNamespace(
        id=70, transfer_number="TRF-70", request_token="transfer-request-token-0070",
        requested_by=9, item_id=None, variant_id=5, from_location_id=10,
        to_location_id=20, quantity=3, notes="same request",
    )
    db.scalar = AsyncMock(return_value=existing)
    service = InventoryOperationsService(db)
    service.inv.get_stock = AsyncMock()
    service.repo.create_transfer = AsyncMock()

    result = asyncio.run(service.create_transfer(StockTransferCreate(
        request_token="transfer-request-token-0070", variant_id=5,
        from_location_id=10, to_location_id=20, quantity=3,
        requested_by=9, notes="same request",
    )))

    assert result is existing
    service.inv.get_stock.assert_not_awaited()
    service.repo.create_transfer.assert_not_awaited()
    assert db.committed


def test_repeated_create_request_is_rechecked_after_source_stock_lock():
    db = FakeSession()
    existing = SimpleNamespace(
        id=72, transfer_number="TRF-72", request_token="transfer-request-token-0072",
        requested_by=9, item_id=None, variant_id=5, from_location_id=10,
        to_location_id=20, quantity=3, notes=None,
    )
    db.scalar = AsyncMock(side_effect=[None, existing])
    db.get.side_effect = [
        SimpleNamespace(id=10, is_active=True),
        SimpleNamespace(id=20, is_active=True),
    ]
    service = InventoryOperationsService(db)
    service.inv.get_stock = AsyncMock(return_value=SimpleNamespace(quantity=3))
    service.repo.create_transfer = AsyncMock()

    result = asyncio.run(service.create_transfer(StockTransferCreate(
        request_token="transfer-request-token-0072", variant_id=5,
        from_location_id=10, to_location_id=20, quantity=3, requested_by=9,
    )))

    assert result is existing
    service.repo.create_transfer.assert_not_awaited()
    assert db.committed


def test_reusing_idempotency_token_with_different_payload_is_rejected():
    db = FakeSession()
    existing = SimpleNamespace(
        id=70, transfer_number="TRF-70", request_token="transfer-request-token-0070",
        requested_by=9, item_id=None, variant_id=5, from_location_id=10,
        to_location_id=20, quantity=3, notes="same request",
    )
    db.scalar = AsyncMock(return_value=existing)
    service = InventoryOperationsService(db)

    with pytest.raises(OperationConflictError, match="شناسه تکرار درخواست"):
        asyncio.run(service.create_transfer(StockTransferCreate(
            request_token="transfer-request-token-0070", variant_id=5,
            from_location_id=10, to_location_id=20, quantity=4,
            requested_by=9, notes="same request",
        )))

    assert db.rolled_back
    assert not db.committed


def test_new_transfer_without_its_reservation_cannot_be_approved():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=91, request_token="transfer-request-token-0091",
        status=StockTransferStatus.PENDING,
    )
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=None)
    service._lock_transfer_stock_pair = AsyncMock()

    with pytest.raises(OperationConflictError, match="رزرو این انتقال جدید پیدا نشد"):
        asyncio.run(service.complete_transfer(91, approved_by=4))

    service._lock_transfer_stock_pair.assert_not_awaited()
    assert db.rolled_back


def test_new_transfer_without_its_reservation_cannot_be_cancelled():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=92, request_token="transfer-request-token-0092",
        status=StockTransferStatus.PENDING,
    )
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=None)
    service.inv.get_stock = AsyncMock()

    with pytest.raises(OperationConflictError, match="رزرو این انتقال جدید پیدا نشد"):
        asyncio.run(service.cancel_transfer(92, cancelled_by=4, reason="ثبت اشتباه انتقال"))

    service.inv.get_stock.assert_not_awaited()
    assert db.rolled_back


def test_cancel_rejects_reservation_that_does_not_match_transfer():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=93, request_token="transfer-request-token-0093",
        status=StockTransferStatus.PENDING, variant_id=5,
        from_location_id=10, to_location_id=20, quantity=3,
        item_id=None, transfer_number="TRF-93",
    )
    reservation = SimpleNamespace(
        id=101, status=StockReservationStatus.ACTIVE, variant_id=5,
        location_id=10, quantity=2, item_id=None, reference_id=93,
    )
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service.inv.get_stock = AsyncMock()

    with pytest.raises(OperationConflictError, match="اطلاعات رزرو با سند انتقال"):
        asyncio.run(service.cancel_transfer(93, cancelled_by=4, reason="انتقال اشتباه ثبت شده"))

    service.inv.get_stock.assert_not_awaited()
    assert db.rolled_back


def test_transfer_to_inactive_destination_cannot_be_approved():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=94, request_token="transfer-request-token-0094",
        status=StockTransferStatus.PENDING, to_location_id=20,
    )
    reservation = SimpleNamespace(status=StockReservationStatus.ACTIVE)
    db.get = AsyncMock(return_value=SimpleNamespace(id=20, is_active=False))
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service._lock_transfer_stock_pair = AsyncMock()

    with pytest.raises(OperationConflictError, match="مکان مقصد غیرفعال شده"):
        asyncio.run(service.complete_transfer(94, approved_by=4))

    service._lock_transfer_stock_pair.assert_not_awaited()
    assert db.rolled_back


def test_create_transfer_reserves_available_stock_and_links_reservation(monkeypatch):
    db = FakeSession()
    db.get.side_effect = [
        SimpleNamespace(id=10, is_active=True),
        SimpleNamespace(id=20, is_active=True),
    ]
    db.scalar = AsyncMock(return_value=None)  # variant has no serialized ProductItem
    service = InventoryOperationsService(db)
    service.inv.get_stock = AsyncMock(return_value=SimpleNamespace(quantity=8))
    transfer = SimpleNamespace(id=71, transfer_number="TRF-71")
    service.repo.create_transfer = AsyncMock(return_value=transfer)
    reserve = AsyncMock()
    monkeypatch.setattr(InventoryService, "reserve", reserve)

    result = asyncio.run(service.create_transfer(StockTransferCreate(
        transfer_number="TRF-71", request_token="transfer-request-token-0001", variant_id=5, from_location_id=10,
        to_location_id=20, quantity=3, requested_by=9,
    )))

    assert result is transfer
    reserve.assert_awaited_once()
    reservation_payload = reserve.await_args.args[0]
    assert reservation_payload.reference_type == "stock_transfer"
    assert reservation_payload.reference_id == 71
    assert reservation_payload.quantity == 3
    assert reservation_payload.created_by == 9
    assert reserve.await_args.kwargs == {"commit": False}
    assert db.committed


def test_second_approval_of_same_transfer_is_rejected_without_stock_mutation():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=12, status=StockTransferStatus.COMPLETED,
        transfer_number="TRF-12", variant_id=1, from_location_id=10,
        to_location_id=20, quantity=1, item_id=55,
    )
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock()
    service._lock_transfer_stock_pair = AsyncMock()

    with pytest.raises(OperationConflictError, match="دوباره قابل تأیید نیست"):
        asyncio.run(service.complete_transfer(12, approved_by=4))

    service.repo.get_transfer_reservation.assert_not_awaited()
    service._lock_transfer_stock_pair.assert_not_awaited()
    assert not db.committed
    assert db.rolled_back


def test_cancel_pending_bulk_transfer_releases_reservation_once():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=13, status=StockTransferStatus.PENDING, transfer_number="TRF-13",
        variant_id=2, from_location_id=10, to_location_id=20,
        quantity=4, item_id=None, cancelled_by=None, cancelled_at=None,
        cancellation_reason=None,
    )
    reservation = SimpleNamespace(
        id=90, status=StockReservationStatus.ACTIVE, variant_id=2,
        location_id=10, quantity=4, item_id=None, reference_id=13,
    )
    source = SimpleNamespace(quantity=6, reserved=4)
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service.inv.get_stock = AsyncMock(return_value=source)
    service.inv.add_movement = AsyncMock()

    result = asyncio.run(service.cancel_transfer(13, cancelled_by=8, reason="مقصد اشتباه انتخاب شد"))

    assert result is transfer
    assert source.quantity == 10
    assert source.reserved == 0
    assert reservation.status == StockReservationStatus.RELEASED
    assert transfer.status == StockTransferStatus.CANCELLED
    assert transfer.cancelled_by == 8
    assert transfer.cancellation_reason == "مقصد اشتباه انتخاب شد"
    service.inv.add_movement.assert_awaited_once()
    movement = service.inv.add_movement.await_args.kwargs
    assert movement["type"] == StockMovementType.RELEASE
    assert movement["quantity"] == 4
    assert db.committed


def test_cancel_completed_transfer_is_rejected():
    db = FakeSession()
    transfer = SimpleNamespace(id=14, status=StockTransferStatus.COMPLETED)
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock()
    service.inv.get_stock = AsyncMock()

    with pytest.raises(OperationConflictError, match="فقط انتقال"):
        asyncio.run(service.cancel_transfer(14, cancelled_by=8, reason="ثبت اشتباه"))

    service.repo.get_transfer_reservation.assert_not_awaited()
    service.inv.get_stock.assert_not_awaited()
    assert not db.committed


def test_serial_transfer_cannot_be_created_twice_while_first_request_is_pending():
    db = FakeSession()
    db.get.side_effect = [
        SimpleNamespace(id=10, is_active=True),
        SimpleNamespace(id=20, is_active=True),
    ]
    db.scalar = AsyncMock(side_effect=[None, None, 55])  # two token lookups, then serialized-variant lookup
    service = InventoryOperationsService(db)
    service.inv.get_stock = AsyncMock(return_value=SimpleNamespace(quantity=5))
    service.repo.create_transfer = AsyncMock()

    with pytest.raises(OperationConflictError, match="سریال"):
        asyncio.run(service.create_transfer(StockTransferCreate(
            transfer_number="TRF-15", request_token="transfer-request-token-0015", variant_id=5, from_location_id=10,
            to_location_id=20, quantity=1, requested_by=9,
        )))

    service.repo.create_transfer.assert_not_awaited()
    assert db.rolled_back


def test_completing_reserved_transfer_moves_only_reserved_balance_and_adds_destination_stock():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=16, transfer_number="TRF-16", status=StockTransferStatus.PENDING,
        variant_id=3, from_location_id=10, to_location_id=20,
        quantity=2, item_id=None, approved_by=None, completed_at=None,
    )
    reservation = SimpleNamespace(
        status=StockReservationStatus.ACTIVE, variant_id=3,
        location_id=10, quantity=2, item_id=None,
    )
    source = SimpleNamespace(quantity=7, reserved=2)
    destination = SimpleNamespace(quantity=4, reserved=0)
    db.scalar = AsyncMock(return_value=None)
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service._lock_transfer_stock_pair = AsyncMock(return_value=(source, destination))
    service.inv.add_movement = AsyncMock()

    result = asyncio.run(service.complete_transfer(16, approved_by=6))

    assert result is transfer
    assert source.quantity == 7  # already reduced when reserved
    assert source.reserved == 0
    assert destination.quantity == 6
    assert reservation.status == StockReservationStatus.FULFILLED
    assert transfer.status == StockTransferStatus.COMPLETED
    assert transfer.approved_by == 6
    assert service.inv.add_movement.await_count == 2
    source_event, destination_event = [call.kwargs for call in service.inv.add_movement.await_args_list]
    assert source_event["quantity"] == 0
    assert source_event["reason"] == "transfer_out_reserved"
    assert destination_event["quantity"] == 2
    assert destination_event["qty_after"] == 6
    assert db.committed


def test_cancel_serial_transfer_releases_item_status_and_stock_reservation():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=17, status=StockTransferStatus.PENDING, transfer_number="TRF-17",
        variant_id=4, from_location_id=10, to_location_id=20,
        quantity=1, item_id=55, cancelled_by=None, cancelled_at=None,
        cancellation_reason=None,
    )
    reservation = SimpleNamespace(
        status=StockReservationStatus.ACTIVE, variant_id=4,
        location_id=10, quantity=1, item_id=55, reference_id=17,
    )
    item = SimpleNamespace(
        id=55, variant_id=4, location_id=10,
        status=ProductItemStatus.RESERVED,
    )
    source = SimpleNamespace(quantity=9, reserved=1)
    db.scalar = AsyncMock(return_value=item)
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service.inv.get_stock = AsyncMock(return_value=source)
    service.inv.add_movement = AsyncMock()

    asyncio.run(service.cancel_transfer(17, cancelled_by=8, reason="QR اشتباه انتخاب شده بود"))

    assert source.quantity == 10
    assert source.reserved == 0
    assert item.status == ProductItemStatus.IN_STOCK
    assert reservation.status == StockReservationStatus.RELEASED
    assert transfer.status == StockTransferStatus.CANCELLED
    assert service.inv.add_movement.await_args.kwargs["item_id"] == 55
    assert db.committed


def test_transfer_search_query_is_server_side_and_status_filtered():
    from sqlalchemy.dialects import postgresql
    from app.modules.inventory_operations.repository import InventoryOperationsRepository

    class SearchSession:
        def __init__(self):
            self.count_statement = None
            self.page_statement = None

        async def scalar(self, statement):
            self.count_statement = statement
            return 12

        async def execute(self, statement):
            self.page_statement = statement
            return type("Rows", (), {"all": lambda self: []})()

    db = SearchSession()
    rows, total = asyncio.run(InventoryOperationsRepository(db).list_transfers_page(
        offset=20, limit=20, search="TRF-2026", status=StockTransferStatus.PENDING,
    ))
    count_sql = str(db.count_statement.compile(dialect=postgresql.dialect())).lower()
    compiled_page = db.page_statement.compile(dialect=postgresql.dialect())
    page_sql = str(compiled_page).lower()
    assert rows == [] and total == 12
    assert "stock_transfers.status" in count_sql
    assert "stock_transfers.transfer_number ilike" in count_sql
    assert "products.name ilike" in count_sql
    assert "locations_1.path ilike" in count_sql
    assert "limit %(param_1)s offset %(param_2)s" in page_sql
    assert compiled_page.params["param_1"] == 20
    assert compiled_page.params["param_2"] == 20


def test_serial_transfer_request_reserves_the_exact_physical_unit(monkeypatch):
    db = FakeSession()
    db.get.side_effect = [
        SimpleNamespace(id=10, is_active=True),
        SimpleNamespace(id=20, is_active=True),
    ]
    item = SimpleNamespace(
        id=77, variant_id=8, location_id=10,
        status=ProductItemStatus.IN_STOCK,
    )
    db.scalar = AsyncMock(side_effect=[None, None, item])
    service = InventoryOperationsService(db)
    service.inv.get_stock = AsyncMock(return_value=SimpleNamespace(quantity=3))
    transfer = SimpleNamespace(id=88, transfer_number="TRF-88")
    service.repo.create_transfer = AsyncMock(return_value=transfer)
    reserve = AsyncMock()
    monkeypatch.setattr(InventoryService, "reserve", reserve)

    asyncio.run(service.create_transfer(StockTransferCreate(
        transfer_number="TRF-88", request_token="transfer-request-token-0088", item_id=77, variant_id=8,
        from_location_id=10, to_location_id=20, quantity=1, requested_by=11,
    )))

    reserve.assert_awaited_once()
    payload = reserve.await_args.args[0]
    assert payload.item_id == 77
    assert payload.quantity == 1
    assert payload.reference_type == "stock_transfer"
    assert item.status == ProductItemStatus.IN_STOCK  # reserve service owns this mutation


def test_complete_serial_transfer_moves_reserved_item_to_destination():
    db = FakeSession()
    transfer = SimpleNamespace(
        id=18, transfer_number="TRF-18", status=StockTransferStatus.PENDING,
        variant_id=9, from_location_id=10, to_location_id=20,
        quantity=1, item_id=77, approved_by=None, completed_at=None,
    )
    reservation = SimpleNamespace(
        status=StockReservationStatus.ACTIVE, variant_id=9,
        location_id=10, quantity=1, item_id=77,
    )
    item = SimpleNamespace(
        id=77, variant_id=9, location_id=10, warehouse_id=1,
        status=ProductItemStatus.RESERVED,
    )
    source = SimpleNamespace(quantity=2, reserved=1)
    destination = SimpleNamespace(quantity=0, reserved=0)
    db.scalar = AsyncMock(return_value=item)
    db.get = AsyncMock(return_value=SimpleNamespace(id=20, warehouse_id=2, is_active=True))
    service = InventoryOperationsService(db)
    service.repo.get_transfer = AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    service._lock_transfer_stock_pair = AsyncMock(return_value=(source, destination))
    service.inv.add_movement = AsyncMock()

    asyncio.run(service.complete_transfer(18, approved_by=12))

    assert item.status == ProductItemStatus.IN_STOCK
    assert item.location_id == 20
    assert item.warehouse_id == 2
    assert source.quantity == 2
    assert source.reserved == 0
    assert destination.quantity == 1
    assert reservation.status == StockReservationStatus.FULFILLED
    assert transfer.status == StockTransferStatus.COMPLETED
