from __future__ import annotations
from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field, field_validator
from app.modules.inventory_operations.constants import CycleCountLineStatus, CycleCountStatus, StockAdjustmentReason, StockAdjustmentType, StockTransferStatus

class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

class StockTransferCreate(BaseModel):
    transfer_number: str | None = Field(default=None, min_length=1, max_length=30)
    # Mandatory idempotency key: retries of the same HTTP request must never
    # create a second transfer document or reserve the same stock twice.
    request_token: str = Field(min_length=16, max_length=64)
    item_id: int | None = None
    variant_id: int
    from_location_id: int
    to_location_id: int
    quantity: int = Field(default=1, gt=0)
    requested_by: int | None = None
    notes: str | None = None

    @field_validator("request_token")
    @classmethod
    def validate_request_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 16:
            raise ValueError("شناسه یکتای درخواست انتقال معتبر نیست")
        return cleaned

class StockTransferBulkLine(BaseModel):
    item_id: int | None = Field(default=None, gt=0)
    variant_id: int = Field(gt=0)
    from_location_id: int = Field(gt=0)
    to_location_id: int = Field(gt=0)
    quantity: int = Field(default=1, gt=0, le=2147483647)
    notes: str | None = Field(default=None, max_length=2000)


class StockTransferBulkCreate(BaseModel):
    request_token: str = Field(min_length=16, max_length=64)
    lines: list[StockTransferBulkLine] = Field(min_length=1, max_length=200)
    complete_now: bool = False

    @field_validator("request_token")
    @classmethod
    def validate_request_token(cls, value: str) -> str:
        return StockTransferCreate.validate_request_token(value)


class StockTransferBulkLookup(BaseModel):
    from_location_id: int = Field(gt=0)
    identifiers: list[str] = Field(min_length=1, max_length=200)

    @field_validator("identifiers")
    @classmethod
    def validate_identifiers(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not v or len(v) > 100 for v in cleaned):
            raise ValueError("QR/سریال باید بین یک تا صد نویسه باشد")
        return list(dict.fromkeys(cleaned))


class StockTransferBulkComplete(BaseModel):
    transfer_ids: list[int] = Field(min_length=1, max_length=200)

    @field_validator("transfer_ids")
    @classmethod
    def validate_ids(cls, ids: list[int]) -> list[int]:
        if any(i <= 0 for i in ids) or len(set(ids)) != len(ids):
            raise ValueError("شناسه‌های انتقال باید مثبت و غیرتکراری باشند")
        return ids


class ProductItemLocationReconcile(BaseModel):
    item_id: int = Field(gt=0)
    target_location_id: int = Field(gt=0)
    reason: str = Field(min_length=5, max_length=300)


class StockTransferCancel(BaseModel):
    reason: str = Field(min_length=5, max_length=500)

class StockTransferRead(ORMModel):
    id: int
    transfer_number: str
    request_token: str | None = None
    item_id: int | None
    variant_id: int
    from_location_id: int
    to_location_id: int
    quantity: int
    status: StockTransferStatus
    requested_by: int | None = None
    approved_by: int | None
    completed_at: datetime | None
    cancelled_at: datetime | None = None
    cancelled_by: int | None = None
    cancellation_reason: str | None = None
    item_serial: str | None = None
    notes: str | None
    created_at: datetime

class StockAdjustmentCreate(BaseModel):
    adjustment_number: str | None = Field(default=None, min_length=1, max_length=30)
    item_id: int | None = None
    variant_id: int
    location_id: int
    type: StockAdjustmentType
    quantity: int = Field(gt=0)
    reason: StockAdjustmentReason
    reference_type: str | None = Field(default=None, max_length=50)
    reference_id: int | None = None
    approved_by: int | None = None
    created_by: int | None = None

class StockAdjustmentRead(ORMModel):
    status: str
    approved_at: datetime | None
    id: int
    adjustment_number: str
    item_id: int | None
    variant_id: int
    location_id: int
    type: StockAdjustmentType
    quantity: int
    reason: StockAdjustmentReason
    reference_type: str | None
    reference_id: int | None
    approved_by: int | None
    created_by: int | None = None
    created_at: datetime

class CycleCountCreate(BaseModel):
    count_number: str | None = Field(default=None, min_length=1, max_length=30)
    warehouse_id: int
    location_id: int | None = None
    created_by: int | None = None
    notes: str | None = None

class CycleCountRead(ORMModel):
    id: int
    count_number: str
    warehouse_id: int
    location_id: int | None
    status: CycleCountStatus
    started_at: datetime | None
    completed_at: datetime | None
    created_by: int | None = None
    notes: str | None

class CycleCountLineCreate(BaseModel):
    cycle_count_id: int
    item_id: int
    variant_id: int
    location_id: int
    system_qty: int = Field(ge=0)
    counted_qty: int = Field(ge=0, le=1)
    notes: str | None = None

class CycleCountLineRead(ORMModel):
    id: int
    cycle_count_id: int
    item_id: int
    variant_id: int
    location_id: int
    system_qty: int
    counted_qty: int
    difference: int
    status: CycleCountLineStatus
    notes: str | None

class StockOpeningCreate(BaseModel):
    variant_id: int
    location_id: int
    quantity: int = Field(ge=0)
    recorded_by: int | None = None

class StockOpeningRead(ORMModel):
    id: int
    variant_id: int
    location_id: int
    quantity: int
    recorded_at: datetime
    recorded_by: int | None = None
