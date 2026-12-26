from datetime import datetime, timezone

from app.modules.inventory.model import StockMovement
from app.modules.inventory.schemas import (
    StockMovementCreate,
    StockMovementRead,
    StockOutboundBatchCreate,
    StockOutboundCreate,
)
from app.modules.inventory.constants import OutboundDisposition, StockMovementType
from app.modules.quality.schemas import QCRecordCreate, QCBatchCreate
from app.modules.quality.constants import QCRecordResult


def test_stock_movement_create_accepts_backdated_effective_datetime():
    event_at = datetime(2026, 11, 5, 9, 15, tzinfo=timezone.utc)
    payload = StockMovementCreate(
        variant_id=10,
        location_id=2,
        type=StockMovementType.IN,
        quantity=4,
        event_at=event_at,
    )
    assert payload.event_at == event_at


def test_stock_outbound_single_and_batch_accept_effective_datetime():
    event_at = datetime(2026, 11, 4, 16, 30, tzinfo=timezone.utc)
    single = StockOutboundCreate(
        variant_id=10,
        location_id=2,
        quantity=1,
        disposition=OutboundDisposition.DAMAGE,
        event_at=event_at,
    )
    batch = StockOutboundBatchCreate(
        variant_id=10,
        location_id=2,
        identifiers=["SERIAL-001", "SERIAL-002"],
        disposition=OutboundDisposition.DAMAGE,
        event_at=event_at,
    )
    assert single.event_at == event_at
    assert batch.event_at == event_at


def test_qc_entry_single_and_batch_accept_effective_datetime():
    event_at = datetime(2026, 11, 3, 8, 0, tzinfo=timezone.utc)
    single = QCRecordCreate(item_id=1, result=QCRecordResult.PASSED, event_at=event_at)
    batch = QCBatchCreate(variant_id=10, quantity=3, event_at=event_at)
    assert single.event_at == event_at
    assert batch.event_at == event_at


def test_stock_movement_model_keeps_effective_and_audit_timestamps_separate():
    assert "event_at" in StockMovement.__table__.columns
    assert "created_at" in StockMovement.__table__.columns
    assert StockMovement.__table__.c.event_at.nullable is False
