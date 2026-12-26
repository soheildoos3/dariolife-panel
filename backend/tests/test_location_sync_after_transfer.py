"""Regression tests for physical-unit location / stock aggregate reconciliation."""
import asyncio
from dataclasses import dataclass
from unittest.mock import AsyncMock
import pytest

from app.modules.inventory.constants import ProductItemStatus
from app.modules.inventory_operations.service import InventoryOperationsService, OperationConflictError
from app.modules.warehouse.model import Location


@dataclass
class MockUnit:
    id: int = 42
    variant_id: int = 100
    location_id: int = 10
    warehouse_id: int = 1
    status: object = ProductItemStatus.IN_STOCK


@dataclass
class MockStock:
    location_id: int
    quantity: int


class Result:
    def __init__(self, rows):
        self.rows=rows
    def all(self):
        return self.rows


class MockSession:
    def __init__(self, *, transferred=True, source_count=2, source_stock=1, target_count=0, target_stock=1):
        self.unit=MockUnit()
        self.source_count=source_count
        self.target_count=target_count
        self.source_stock=source_stock
        self.target_stock=target_stock
        self.transferred=transferred
        self.saved=[]
        self.committed=False
        self.scalar_calls=0
        self.get=AsyncMock(return_value=type('Location', (), {'id':20,'warehouse_id':2,'is_active':True})())

    async def scalar(self, statement):
        self.scalar_calls+=1
        return self.unit if self.scalar_calls == 1 else (18 if self.transferred else None)

    async def scalars(self, statement):
        return Result([MockStock(10,self.source_stock),MockStock(20,self.target_stock)])

    async def execute(self, statement):
        return Result([(10,self.source_count),(20,self.target_count)])

    def add(self, object):
        self.saved.append(object)

    async def commit(self):
        self.committed=True

    async def rollback(self):
        self.rolled_back=True


def test_reconcile_legacy_transfer_only_corrects_item_location_not_stock():
    db=MockSession()
    old=(db.source_stock,db.target_stock)
    result=asyncio.run(InventoryOperationsService(db).reconcile_item_location(
        item_id=42,target_location_id=20,reason='Checked physical serial 42',user_id=5))
    assert result=={'item_id':42,'location_id':20,'warehouse_id':2}
    assert db.committed
    assert db.unit.location_id==20
    assert (db.source_stock,db.target_stock)==old
    assert len(db.saved)==1 and db.saved[0].before_data['location_id']==10
    assert db.saved[0].after_data['location_id']==20


@pytest.mark.parametrize('kwargs',[{'transferred':False},{'source_count':1},{'target_count':1}])
def test_reconcile_refuses_unsupported_or_balanced_correction(kwargs):
    db=MockSession(**kwargs)
    with pytest.raises(OperationConflictError):
        asyncio.run(InventoryOperationsService(db).reconcile_item_location(
            item_id=42,target_location_id=20,reason='Checked physical serial 42',user_id=5))
    assert db.unit.location_id==10
    assert not db.committed


def test_partial_bulk_transfer_with_serialized_units_is_rejected_before_record_creation():
    from types import SimpleNamespace
    from app.modules.inventory_operations.schemas import StockTransferCreate
    db=MockSession()
    db.scalar=AsyncMock(side_effect=[None, None, 2])
    db.get=AsyncMock(return_value=SimpleNamespace(is_active=True))
    service=InventoryOperationsService(db)
    service.inv.get_stock=AsyncMock(return_value=SimpleNamespace(quantity=3))
    service.repo.create_transfer=AsyncMock()
    with pytest.raises(OperationConflictError,match='سریال'):
        asyncio.run(service.create_transfer(StockTransferCreate(
            transfer_number='TRF-TEST', request_token='transfer-request-token-test', variant_id=100, from_location_id=10,
            to_location_id=20, quantity=1, requested_by=5,
        )))
    service.repo.create_transfer.assert_not_awaited()


def test_full_stock_transfer_updates_every_tracked_serial_location():
    from types import SimpleNamespace
    from app.modules.inventory_operations.constants import StockTransferStatus
    db=MockSession()
    db.commit=AsyncMock()
    db.refresh=AsyncMock()
    db.get=AsyncMock(return_value=SimpleNamespace(warehouse_id=2,is_active=True))
    units=[MockUnit(id=41),MockUnit(id=42)]
    db.scalars=AsyncMock(return_value=Result(units))
    src=SimpleNamespace(quantity=2,reserved=0)
    dest=SimpleNamespace(quantity=0,reserved=0)
    transfer=SimpleNamespace(id=8,transfer_number="TRF-8",variant_id=100,from_location_id=10,
        to_location_id=20,item_id=None,quantity=2,status=StockTransferStatus.PENDING,
        approved_by=None,completed_at=None)
    service=InventoryOperationsService(db)
    service.repo.get_transfer=AsyncMock(return_value=transfer)
    service.repo.get_transfer_reservation=AsyncMock(return_value=None)  # legacy pre-reservation request
    service._lock_transfer_stock_pair=AsyncMock(return_value=(src,dest))
    service.inv.add_movement=AsyncMock()
    asyncio.run(service.complete_transfer(8,approved_by=5))
    assert (src.quantity,dest.quantity)==(0,2)
    assert all((u.location_id,u.warehouse_id)==(20,2) for u in units)
    assert service.inv.add_movement.await_count==2
    db.commit.assert_awaited_once()
