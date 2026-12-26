"""Shared, server-side filters for the sales and returns history lists."""
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.modules.catalog.model import ProductVariant
from app.modules.sales.model import SalesInvoice, SalesInvoiceLine, SalesReturn, SalesReturnLine
from app.modules.sales.search_queries import invoice_search_conditions, return_search_conditions
from app.modules.warehouse.model import Location

INVOICE_STATUSES = {"draft", "confirmed", "shipped", "partially_returned", "returned", "cancelled"}


@dataclass(frozen=True)
class SalesFilters:
    q: str = ""
    channel_id: int | None = None
    status: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    product_id: int | None = None
    warehouse_id: int | None = None
    amount_min: Decimal | None = None
    amount_max: Decimal | None = None
    sort: str = "newest"


def _common_conditions(filters: SalesFilters):
    conditions = []
    if filters.channel_id is not None:
        conditions.append(SalesInvoice.channel_id == filters.channel_id)
    if filters.status not in (None, "", "all"):
        conditions.append(SalesInvoice.status == filters.status)
    return conditions


def _invoice_line_match(filters: SalesFilters):
    # EXISTS keeps the list and aggregate at ONE row per invoice, even if several
    # lines match. Product and warehouse must match the same line.
    line = select(SalesInvoiceLine.id).where(SalesInvoiceLine.invoice_id == SalesInvoice.id)
    if filters.product_id is not None:
        line = line.join(ProductVariant, ProductVariant.id == SalesInvoiceLine.variant_id).where(
            ProductVariant.product_id == filters.product_id
        )
    if filters.warehouse_id is not None:
        line = line.join(Location, Location.id == SalesInvoiceLine.location_id).where(
            Location.warehouse_id == filters.warehouse_id
        )
    return line.correlate(SalesInvoice).exists()


def _return_line_match(filters: SalesFilters):
    # A return can contain a subset of the original invoice's items.
    # Match only the actually returned product and its destination warehouse.
    line = select(SalesReturnLine.id).where(SalesReturnLine.return_id == SalesReturn.id)
    if filters.product_id is not None:
        line = (line.join(SalesInvoiceLine, SalesInvoiceLine.id == SalesReturnLine.invoice_line_id)
                .join(ProductVariant, ProductVariant.id == SalesInvoiceLine.variant_id)
                .where(ProductVariant.product_id == filters.product_id))
    if filters.warehouse_id is not None:
        line = line.join(Location, Location.id == SalesReturnLine.location_id).where(
            Location.warehouse_id == filters.warehouse_id
        )
    return line.correlate(SalesReturn).exists()


def _money_conditions(column, filters: SalesFilters):
    conditions = []
    if filters.amount_min is not None:
        conditions.append(column >= filters.amount_min)
    if filters.amount_max is not None:
        conditions.append(column <= filters.amount_max)
    return conditions


def invoice_conditions(filters: SalesFilters):
    conditions = _common_conditions(filters) + invoice_search_conditions(filters.q)
    if filters.date_from is not None:
        conditions.append(SalesInvoice.invoice_date >= filters.date_from)
    if filters.date_to is not None:
        conditions.append(SalesInvoice.invoice_date <= filters.date_to)
    if filters.product_id is not None or filters.warehouse_id is not None:
        conditions.append(_invoice_line_match(filters))
    return conditions + _money_conditions(SalesInvoice.total_amount, filters)


def return_day_start(day: date) -> datetime:
    """Start of a Tehran business day, converted to UTC (including historical DST)."""
    return datetime.combine(day, time.min, tzinfo=ZoneInfo("Asia/Tehran")).astimezone(timezone.utc)


def return_conditions(filters: SalesFilters):
    conditions = _common_conditions(filters) + return_search_conditions(filters.q)
    if filters.date_from is not None:
        conditions.append(SalesReturn.created_at >= return_day_start(filters.date_from))
    if filters.date_to is not None:
        # Half-open range includes every instant of the selected final day.
        conditions.append(SalesReturn.created_at < return_day_start(filters.date_to + timedelta(days=1)))
    if filters.product_id is not None or filters.warehouse_id is not None:
        conditions.append(_return_line_match(filters))
    return conditions + _money_conditions(SalesReturn.total_refund, filters)


def history_order(filters: SalesFilters, id_column, amount_column):
    if filters.sort == "oldest":
        return (id_column.asc(),)
    if filters.sort == "amount_desc":
        return (amount_column.desc(), id_column.desc())
    if filters.sort == "amount_asc":
        return (amount_column.asc(), id_column.desc())
    return (id_column.desc(),)
