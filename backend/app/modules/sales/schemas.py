from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class InvoiceLineCreate(BaseModel):
    item_id: int
    # Optional negotiated/manual unit sale price; null means use channel price.
    unit_sale_price: Decimal | None = Field(default=None, ge=0)


class InvoiceCreate(BaseModel):
    channel_id: int
    customer_id: int | None = None
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=30)
    external_reference: str | None = Field(default=None, max_length=100)
    invoice_date: date | None = None
    notes: str | None = None
    lines: list[InvoiceLineCreate] = Field(min_length=1, max_length=200)


class InvoiceLineRead(ORM):
    id: int
    invoice_id: int
    variant_id: int
    item_id: int
    location_id: int
    warranty_id: int | None
    reservation_id: int | None
    quantity: int
    unit_list_price: Decimal
    unit_sale_price: Decimal
    line_total: Decimal
    unit_cost_snapshot: Decimal | None
    estimated_fee_amount: Decimal | None = None
    fee_rule_id: int | None = None


class InvoiceRead(ORM):
    id: int
    number: str
    channel_id: int
    customer_id: int | None
    customer_name: str | None
    customer_phone: str | None
    external_reference: str | None
    invoice_date: date
    status: str
    total_amount: Decimal
    created_by: int
    confirmed_by: int | None
    shipped_by: int | None
    created_at: datetime
    confirmed_at: datetime | None
    shipped_at: datetime | None
    notes: str | None
    lines: list[InvoiceLineRead]


class SalesReturnLineCreate(BaseModel):
    invoice_line_id: int
    location_id: int


class SalesReturnCreate(BaseModel):
    reason: str | None = Field(default=None, max_length=255)
    lines: list[SalesReturnLineCreate] = Field(min_length=1, max_length=200)


class SalesReturnLineRead(ORM):
    id: int
    return_id: int
    invoice_line_id: int
    item_id: int
    location_id: int
    refund_amount: Decimal
    unit_cost_snapshot: Decimal


class SalesReturnRead(ORM):
    id: int
    number: str
    invoice_id: int
    reason: str | None
    total_refund: Decimal
    created_by: int
    created_at: datetime
    lines: list[SalesReturnLineRead]


class SalesReturnPageItem(SalesReturnRead):
    invoice_number: str
    invoice_status: str | None = None
    channel_id: int
    customer_name: str | None = None
    customer_phone: str | None = None
    external_reference: str | None = None


class SalesReturnSummary(BaseModel):
    total_refund: Decimal


class SalesReturnPage(BaseModel):
    items: list[SalesReturnPageItem]
    total: int
    offset: int
    limit: int
    summary: SalesReturnSummary | None = None


class CatalogFeedRow(BaseModel):
    variant_id: int
    sku: str | None
    available_quantity: int
    list_price: Decimal
    sale_price: Decimal


class InvoiceUpdate(InvoiceCreate):
    """Only draft invoices may be edited; payload is a full replacement of draft lines."""


class InvoicePriceQuote(BaseModel):
    item_id: int
    variant_id: int
    list_price: Decimal
    sale_price: Decimal


class InvoiceAppendLineCreate(BaseModel):
    item_id: int
    unit_sale_price: Decimal | None = Field(default=None, ge=0)
    reason: str | None = Field(default=None, max_length=255)


class CancelledInvoiceReopen(BaseModel):
    reason: str = Field(min_length=8, max_length=500)


class ShippedInvoiceMetadataCorrection(BaseModel):
    """Correct descriptive/order metadata after dispatch without changing stock or money."""
    channel_id: int | None = Field(default=None, ge=1)
    customer_id: int | None = Field(default=None, ge=1)
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=30)
    external_reference: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=5000)
    reason: str = Field(min_length=5, max_length=500)
