"""Atomic group orchestration tests. Run together with test_stock_transfer_safety.py."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from pydantic import ValidationError

from app.modules.inventory_operations.constants import StockTransferStatus
from app.modules.inventory_operations.schemas import StockTransferBulkCreate, StockTransferBulkComplete, StockTransferBulkLookup
from app.modules.inventory_operations.service import InventoryOperationsService, OperationConflictError
from app.modules.inventory_operations.model import StockTransfer


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows


def payload(*, complete=False, lines=None):
    return StockTransferBulkCreate(
        request_token="transfer-bulk-test-token-123456",
        complete_now=complete,
        lines=lines if lines is not None else [
            dict(item_id=11, variant_id=1, from_location_id=10, to_location_id=20, quantity=1),
            dict(item_id=12, variant_id=2, from_location_id=10, to_location_id=30, quantity=1),
            dict(variant_id=3, from_location_id=20, to_location_id=10, quantity=4),
        ],
    )


def fake_service(existing=()):
    db = SimpleNamespace(
        execute=AsyncMock(), scalars=AsyncMock(return_value=Rows(existing)),
        get=AsyncMock(return_value=SimpleNamespace(is_active=True)),
        commit=AsyncMock(), rollback=AsyncMock(), scalar=AsyncMock(), flush=AsyncMock(), add=Mock(),
    )
    s = InventoryOperationsService(db)
    s._lock_bulk_stock = AsyncMock()
    s._lock_bulk_items = AsyncMock()
    created = []

    async def create(line, *, _commit):
        assert _commit is False
        row = SimpleNamespace(**line.model_dump(), id=len(created)+1, status=StockTransferStatus.PENDING)
        created.append(row)
        return row

    async def complete(id, actor_id, *, _commit):
        assert _commit is False
        row = next(r for r in created if r.id == id)
        row.status = StockTransferStatus.COMPLETED
        return row

    s.create_transfer = AsyncMock(side_effect=create)
    s.complete_transfer = AsyncMock(side_effect=complete)
    return s, db, created


def test_multiple_products_and_routes_commit_once():
    s, db, created = fake_service()
    result = asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    assert len(result) == 3
    assert result == created
    assert [row.variant_id for row in result] == [1, 2, 3]
    assert [row.quantity for row in result] == [1, 1, 4]
    assert all(row.requested_by == 9 for row in result)
    assert len({row.request_token for row in result}) == 3
    assert all(len(row.request_token) <= 64 for row in result)
    assert all(row.status == StockTransferStatus.PENDING for row in result)
    db.commit.assert_awaited_once()
    db.rollback.assert_not_awaited()
    s.complete_transfer.assert_not_awaited()


def test_direct_group_completion_creates_and_moves_all_in_one_transaction():
    s, db, created = fake_service()
    result = asyncio.run(s.create_transfers_bulk(payload(complete=True), actor_id=9))
    assert len(result) == 3
    assert all(row.status == StockTransferStatus.COMPLETED for row in result)
    assert s.complete_transfer.await_count == 3
    assert s._lock_bulk_stock.call_args.kwargs["include_destinations"] is True
    db.commit.assert_awaited_once()
    db.rollback.assert_not_awaited()


def test_failure_in_second_create_rolls_back_without_commit():
    s, db, _ = fake_service()
    s.create_transfer.side_effect = [SimpleNamespace(id=1), OperationConflictError("insufficient stock")]
    with pytest.raises(OperationConflictError, match="ردیف 2"):
        asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


def test_failure_in_second_completion_rolls_back_create_and_completion():
    s, db, _ = fake_service()
    s.complete_transfer.side_effect = [SimpleNamespace(id=1), OperationConflictError("reservation mismatch")]
    with pytest.raises(OperationConflictError, match="ردیف 2"):
        asyncio.run(s.create_transfers_bulk(payload(complete=True), actor_id=9))
    assert s.create_transfer.await_count == 3
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


def test_duplicate_serial_rejected_before_mutations():
    p = payload()
    p.lines[1].item_id = p.lines[0].item_id
    s, db, _ = fake_service()
    with pytest.raises(OperationConflictError, match="واحد سریال"):
        asyncio.run(s.create_transfers_bulk(p, actor_id=9))
    s.create_transfer.assert_not_awaited()
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


@pytest.mark.parametrize("change", ["quantity", "actor", "mode", "count", "reorder"])
def test_reused_token_rejects_a_different_batch(change):
    s, _, _ = fake_service()
    existing = asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    p = payload()
    actor = 9
    if change == "quantity":
        p.lines[2].quantity += 1
    elif change == "actor":
        actor = 10
    elif change == "mode":
        p.complete_now = True
    elif change == "count":
        p.lines.pop()
    else:
        p.lines.reverse()
    s, db, _ = fake_service(existing)
    with pytest.raises(OperationConflictError, match="شناسه این گروه"):
        asyncio.run(s.create_transfers_bulk(p, actor_id=actor))
    s.create_transfer.assert_not_awaited()
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


def test_lost_response_retry_does_not_reserve_or_complete_again():
    s, _, _ = fake_service()
    existing = asyncio.run(s.create_transfers_bulk(payload(complete=True), actor_id=9))
    s, db, _ = fake_service(existing)
    result = asyncio.run(s.create_transfers_bulk(payload(complete=True), actor_id=9))
    assert result == existing
    s.create_transfer.assert_not_awaited()
    s.complete_transfer.assert_not_awaited()
    s._lock_bulk_stock.assert_not_awaited()
    db.commit.assert_awaited_once()


def test_bulk_approval_is_idempotent_and_keeps_request_order():
    s, db, created = fake_service()
    rows = asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    db.commit.reset_mock()
    rows[0].status = StockTransferStatus.COMPLETED
    s.repo.get_transfer = AsyncMock(side_effect=lambda id, **kw: created[id-1])
    s.repo.get_transfer_reservation = AsyncMock()
    result = asyncio.run(s.complete_transfers_bulk([3, 1, 2], 9))
    assert [r.id for r in result] == [3, 1, 2]
    assert all(r.status == StockTransferStatus.COMPLETED for r in result)
    assert [call.args[0] for call in s.complete_transfer.await_args_list] == [2, 3]
    db.commit.assert_awaited_once()
    db.rollback.assert_not_awaited()


def test_cancelled_member_prevents_any_bulk_approval():
    s, db, created = fake_service()
    rows = asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    db.commit.reset_mock()
    rows[1].status = StockTransferStatus.CANCELLED
    s.repo.get_transfer = AsyncMock(side_effect=lambda id, **kw: created[id-1])
    with pytest.raises(OperationConflictError):
        asyncio.run(s.complete_transfers_bulk([1, 2], 9))
    s.complete_transfer.assert_not_awaited()
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


def test_bulk_approval_failure_rolls_back_remaining_documents():
    s, db, created = fake_service()
    asyncio.run(s.create_transfers_bulk(payload(), actor_id=9))
    db.commit.reset_mock()
    s.repo.get_transfer = AsyncMock(side_effect=lambda id, **kw: created[id-1])
    s.repo.get_transfer_reservation = AsyncMock()
    s.complete_transfer.side_effect = [created[0], OperationConflictError("reservation mismatch")]
    with pytest.raises(OperationConflictError):
        asyncio.run(s.complete_transfers_bulk([1, 2, 3], 9))
    db.commit.assert_not_awaited()
    db.rollback.assert_awaited_once()


def test_input_validation():
    for ids in [[], [1,1], [0], list(range(1,202))]:
        with pytest.raises(ValidationError):
            StockTransferBulkComplete(transfer_ids=ids)
    with pytest.raises(ValidationError):
        payload(lines=[])
    with pytest.raises(ValidationError):
        payload(lines=[dict(variant_id=1,from_location_id=1,to_location_id=2,quantity=0)])
    with pytest.raises(ValidationError):
        StockTransferBulkCreate(request_token=" "*16, lines=payload().lines)
    lookup = StockTransferBulkLookup(from_location_id=10, identifiers=["  QR-1 ", "QR-1", "QR-2"])
    assert lookup.identifiers == ["QR-1", "QR-2"]


def test_single_create_core_leaves_commit_to_bulk_transaction():
    from unittest.mock import patch
    from app.modules.inventory_operations.schemas import StockTransferCreate
    from app.modules.inventory.service import InventoryService
    s, db, _ = fake_service()
    # Bind the real single-transfer method (not the mock orchestration layer).
    s.create_transfer = InventoryOperationsService.create_transfer.__get__(s)
    db.scalar.return_value = None
    s.inv.get_stock = AsyncMock(return_value=SimpleNamespace(quantity=8))
    row = SimpleNamespace(id=91, transfer_number="TRF-91")
    s.repo.create_transfer = AsyncMock(return_value=row)
    with patch.object(InventoryService, "reserve", AsyncMock(), create=True) as reserve:
        result = asyncio.run(s.create_transfer(StockTransferCreate(
            transfer_number="TRF-91",request_token="bulk:example-test-token-000",
            variant_id=1,from_location_id=10,to_location_id=20,quantity=4,requested_by=9,
        ), _commit=False))
        assert result is row
        assert reserve.await_args.kwargs == {"commit": False}
    db.commit.assert_not_awaited()
    db.flush.assert_awaited_once()


def test_single_completion_core_moves_reserved_stock_without_intermediate_commit():
    from app.modules.inventory.constants import StockReservationStatus
    s, db, _ = fake_service()
    s.complete_transfer = InventoryOperationsService.complete_transfer.__get__(s)
    row = SimpleNamespace(id=91,transfer_number="TRF-91",status=StockTransferStatus.PENDING,
        variant_id=1,from_location_id=10,to_location_id=20,quantity=4,item_id=None,
        request_token="bulk:example-test-token-000")
    reservation = SimpleNamespace(status=StockReservationStatus.ACTIVE,variant_id=1,location_id=10,quantity=4,item_id=None)
    source = SimpleNamespace(quantity=6,reserved=4)
    destination = SimpleNamespace(quantity=3,reserved=0)
    db.scalar.return_value = None
    s.repo.get_transfer = AsyncMock(return_value=row)
    s.repo.get_transfer_reservation = AsyncMock(return_value=reservation)
    s._lock_transfer_stock_pair = AsyncMock(return_value=(source,destination))
    s.inv.add_movement = AsyncMock()
    result = asyncio.run(s.complete_transfer(91,9,_commit=False))
    assert result.status == StockTransferStatus.COMPLETED
    assert source.quantity == 6 and source.reserved == 0
    assert destination.quantity == 7
    assert reservation.status == StockReservationStatus.FULFILLED
    assert s.inv.add_movement.await_count == 2
    db.commit.assert_not_awaited()
    db.flush.assert_awaited_once()
