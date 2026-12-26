from __future__ import annotations
from datetime import datetime
from typing import Literal
from decimal import Decimal
from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.modules.inventory.constants import OutboundDisposition, ProductItemStatus, QCStatus, StockMovementType, StockReservationStatus
from app.modules.catalog.schemas import ProductionCostComponentInput, ProductionCostComponentRead

class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

WarrantyType = Literal["store", "company", "none"]


class _ItemWarrantyInput(BaseModel):
    # None inherits the current catalog breakdown; a list is an explicit per-unit override.
    unit_cost_breakdown: list[ProductionCostComponentInput] | None = None
    # None means "inherit the product's catalog default".
    warranty_type: WarrantyType | None = None
    warranty_months: int | None = Field(default=None, ge=1, le=120)
    warranty_provider: str | None = Field(default=None, max_length=150)

    @model_validator(mode="after")
    def validate_warranty_choice(self):
        provider = (self.warranty_provider or "").strip()
        if self.warranty_type is None:
            if provider or self.warranty_months is not None:
                raise ValueError("برای استفاده از پیش‌فرض کاتالوگ، اطلاعات گارانتی واحد را خالی بگذارید")
            return self
        if self.warranty_type == "company" and not provider:
            raise ValueError("برای گارانتی شرکتی، نام شرکت گارانتی‌کننده الزامی است")
        if self.warranty_type != "company" and provider:
            raise ValueError("نام شرکت فقط برای گارانتی شرکتی قابل ثبت است")
        if self.warranty_type == "none" and self.warranty_months is not None:
            raise ValueError("برای کالای بدون گارانتی، مدت گارانتی وارد نمی‌شود")
        if self.warranty_provider is not None:
            self.warranty_provider = provider or None
        return self


class ProductItemCreate(_ItemWarrantyInput):
    variant_id: int
    serial_number: str | None = Field(default=None, max_length=100)
    location_id: int | None = None
    warehouse_id: int | None = None
    received_at: datetime | None = None


class ProductItemBatchCreate(_ItemWarrantyInput):
    variant_id: int
    count: int = Field(default=1, ge=1, le=500)
    location_id: int | None = None
    warehouse_id: int | None = None
    received_at: datetime | None = None

class ProductItemUpdate(BaseModel):
    # Operational state/location are changed only by QC/transfer/outbound workflows.
    # This endpoint is intentionally limited to the optional human-entered identifier.
    serial_number: str | None = Field(default=None, max_length=100)

class ProductItemRead(ORMModel):
    id: int
    variant_id: int
    serial_number: str | None
    warranty_serial: str | None
    unit_cost_snapshot: Decimal | None
    unit_cost_breakdown: list[ProductionCostComponentRead] | None = None
    qc_status: QCStatus
    qc_checked_by: int | None
    qc_checked_at: datetime | None
    qc_notes: str | None
    qc_label_printed: bool
    warranty_label_printed: bool
    status: ProductItemStatus
    location_id: int | None
    warehouse_id: int | None
    received_at: datetime | None
    moved_out_at: datetime | None
    sold_at: datetime | None
    created_at: datetime
    warehouse_entered_at: datetime | None = None

class StockRead(ORMModel):
    id: int
    variant_id: int
    location_id: int
    quantity: int
    reserved: int
    updated_at: datetime


class WarehouseStockSummary(BaseModel):
    warehouse_id: int
    warehouse_code: str
    warehouse_name: str
    is_active: bool
    quantity: int
    reserved: int
    available_quantity: int


class ProductStockSummary(BaseModel):
    product_id: int
    total_quantity: int
    total_reserved: int
    total_available: int
    warehouses: list[WarehouseStockSummary] = Field(default_factory=list)

class StockMovementCreate(BaseModel):
    item_id: int | None = None
    variant_id: int
    location_id: int | None = None
    type: StockMovementType
    quantity: int
    reference_type: str | None = Field(default=None, max_length=50)
    reference_id: int | None = None
    reason: str | None = Field(default=None, max_length=255)
    channel_id: int | None = None
    external_reference: str | None = Field(default=None, max_length=100)
    event_at: datetime | None = None
    created_by: int | None = None

class StockMovementRead(ORMModel):
    id: int
    item_id: int | None
    variant_id: int
    location_id: int | None
    type: StockMovementType
    quantity: int
    qty_before: int
    qty_after: int
    reference_type: str | None
    reference_id: int | None
    reason: str | None
    channel_id: int | None
    external_reference: str | None
    unit_list_price: Decimal | None
    unit_sale_price: Decimal | None
    discount_total: Decimal | None
    line_total: Decimal | None
    unit_cost_snapshot: Decimal | None
    created_by: int | None
    event_at: datetime
    created_at: datetime
    item_serial: str | None = None

class StockReservationCreate(BaseModel):
    item_id: int | None = None
    variant_id: int
    location_id: int
    reference_type: str = Field(min_length=1, max_length=50)
    reference_id: int | None = None
    reference_code: str | None = Field(default=None, max_length=100)
    quantity: int = Field(default=1, gt=0)
    expires_at: datetime | None = None
    created_by: int | None = None

class StockReservationRead(ORMModel):
    id: int
    item_id: int | None
    variant_id: int
    location_id: int
    reference_type: str
    reference_id: int | None
    reference_code: str | None
    quantity: int
    status: StockReservationStatus
    expires_at: datetime | None
    created_by: int | None
    created_at: datetime

class ProductDefaultLocationCreate(BaseModel):
    variant_id: int
    location_id: int
    priority: int = Field(default=1, gt=0)
    is_primary: bool = False

class ProductDefaultLocationUpdate(BaseModel):
    location_id: int | None = None
    priority: int | None = Field(default=None, gt=0)
    is_primary: bool | None = None

class ProductDefaultLocationRead(ORMModel):
    id: int
    variant_id: int
    location_id: int
    priority: int
    is_primary: bool


class StockOutboundCreate(BaseModel):
    variant_id: int
    location_id: int
    quantity: int = Field(default=1, gt=0)
    item_id: int | None = None
    reservation_id: int | None = None
    disposition: OutboundDisposition = OutboundDisposition.SALE
    reference_type: str = Field(default='outbound', min_length=1, max_length=50)
    reference_id: int | None = None
    reason: str | None = Field(default=None, max_length=255)
    channel_id: int | None = None
    unit_sale_price: Decimal | None = Field(default=None, ge=0)
    external_reference: str | None = Field(default=None, max_length=100)
    event_at: datetime | None = None
    created_by: int | None = None

    @model_validator(mode='after')
    def validate_serialized_outbound(self) -> 'StockOutboundCreate':
        if self.item_id is not None and self.quantity != 1:
            raise ValueError('Serialized item outbound quantity must be 1')
        if self.item_id is not None and self.disposition == OutboundDisposition.OTHER:
            raise ValueError('Serialized item requires a final disposition')
        return self


class StockOutboundBatchCreate(BaseModel):
    variant_id: int
    location_id: int
    identifiers: list[str] = Field(min_length=1, max_length=500)
    disposition: OutboundDisposition = OutboundDisposition.SALE
    reference_type: str = Field(default='outbound', min_length=1, max_length=50)
    reference_id: int | None = None
    reason: str | None = Field(default=None, max_length=255)
    channel_id: int | None = None
    unit_sale_price: Decimal | None = Field(default=None, ge=0)
    external_reference: str | None = Field(default=None, max_length=100)
    event_at: datetime | None = None
    created_by: int | None = None

    @model_validator(mode='after')
    def validate_batch(self) -> 'StockOutboundBatchCreate':
        cleaned = [value.strip() for value in self.identifiers if value.strip()]
        if not cleaned:
            raise ValueError('At least one serial/warranty identifier is required')
        if len(cleaned) != len(self.identifiers):
            raise ValueError('Serial/warranty identifiers cannot be empty')
        if len(set(cleaned)) != len(cleaned):
            raise ValueError('Duplicate serial/warranty identifiers are not allowed')
        if self.disposition == OutboundDisposition.OTHER:
            raise ValueError('Serialized batch requires a final disposition')
        self.identifiers = cleaned
        return self


class ProductIdentityCorrectionCreate(BaseModel):
    source_variant_id: int = Field(gt=0)
    target_variant_id: int = Field(gt=0)
    item_ids: list[int] = Field(min_length=1, max_length=500)
    reason: str = Field(min_length=3, max_length=180)

    @model_validator(mode='after')
    def validate_correction(self) -> 'ProductIdentityCorrectionCreate':
        if self.source_variant_id == self.target_variant_id:
            raise ValueError('Source and target variants must be different')
        if len(set(self.item_ids)) != len(self.item_ids):
            raise ValueError('Duplicate item ids are not allowed')
        self.reason = self.reason.strip()
        if len(self.reason) < 3:
            raise ValueError('Correction reason is required')
        return self


class ProductIdentityCorrectionRead(BaseModel):
    correction_ref: str
    source_product_id: int
    source_product_name: str
    source_variant_id: int
    target_product_id: int
    target_product_name: str
    target_variant_id: int
    item_count: int
    item_ids: list[int]
    reason: str
    created_at: datetime

class SalesChannelSummary(BaseModel):
    channel_id: int | None
    channel_name: str
    quantity: int
    outbound_count: int
    gross_amount: Decimal
    discount_amount: Decimal
    net_amount: Decimal


class SalesSummary(BaseModel):
    quantity: int
    outbound_count: int
    gross_amount: Decimal
    discount_amount: Decimal
    net_amount: Decimal
    channels: list[SalesChannelSummary]
