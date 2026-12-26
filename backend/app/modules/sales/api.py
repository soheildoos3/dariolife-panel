from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, permission_codes, require_permission
from app.modules.sales.model import SalesInvoice, SalesInvoiceLine, SalesReturn, SalesReturnLine
from app.modules.catalog.model import Product, ProductVariant
from app.modules.channels.model import SalesChannel
from app.modules.warehouse.model import Location, Warehouse
from app.modules.sales.schemas import (
    CatalogFeedRow,
    InvoiceAppendLineCreate,
    InvoiceCreate,
    InvoicePriceQuote,
    InvoiceRead,
    SalesReturnCreate,
    SalesReturnRead,
    SalesReturnPage,
    ShippedInvoiceMetadataCorrection,
    CancelledInvoiceReopen,
)
from app.modules.sales.service import SalesError, SalesService
from app.modules.sales.reporting import (
    add_metrics, empty_metrics, jalali_month_key, serialize_metrics,
    tehran_business_date, tehran_range_utc,
)
from app.modules.sales.list_filters import (
    INVOICE_STATUSES, SalesFilters, history_order, invoice_conditions, return_conditions,
)

router=APIRouter(prefix="/sales",tags=["sales"],dependencies=[Depends(get_current_user),Depends(require_permission("sales.view"))])

def fail(exc:Exception):
    if isinstance(exc,SalesError): raise HTTPException(409,str(exc))
    raise exc



def sales_list_filters(
    q: str = Query("", max_length=150),
    channel_id: int | None = Query(None, ge=1),
    status: str | None = Query(None, max_length=30),
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    product_id: int | None = Query(None, ge=1),
    warehouse_id: int | None = Query(None, ge=1),
    amount_min: Decimal | None = Query(None, ge=0, le=Decimal("9999999999999999.99")),
    amount_max: Decimal | None = Query(None, ge=0, le=Decimal("9999999999999999.99")),
    sort: Literal["newest", "oldest", "amount_desc", "amount_asc"] = Query("newest"),
) -> SalesFilters:
    if status not in (None, "", "all") and status not in INVOICE_STATUSES:
        raise HTTPException(422, "وضعیت فاکتور معتبر نیست")
    if any(value is not None and not 2 <= value.year <= 9998 for value in (date_from, date_to)):
        raise HTTPException(422, "سال تاریخ خارج از محدوده معتبر است")
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "تاریخ شروع نباید بعد از تاریخ پایان باشد")
    if amount_min is not None and amount_max is not None and amount_min > amount_max:
        raise HTTPException(422, "حداقل مبلغ نباید از حداکثر مبلغ بیشتر باشد")
    return SalesFilters(q=q, channel_id=channel_id, status=status, date_from=date_from,
                        date_to=date_to, product_id=product_id, warehouse_id=warehouse_id,
                        amount_min=amount_min, amount_max=amount_max, sort=sort)


@router.get("/filter-options")
async def sales_filter_options(db: AsyncSession = Depends(get_db)):
    """Include inactive and historical reference data, not just the visible page."""
    channels = (await db.execute(select(SalesChannel.id, SalesChannel.name, SalesChannel.is_active)
                                 .order_by(SalesChannel.name, SalesChannel.id))).all()
    products = (await db.execute(
        select(Product.id, Product.name, Product.sku)
        .join(ProductVariant, ProductVariant.product_id == Product.id)
        .join(SalesInvoiceLine, SalesInvoiceLine.variant_id == ProductVariant.id)
        .distinct().order_by(Product.name, Product.id)
    )).all()
    warehouses = (await db.execute(
        select(Warehouse.id, Warehouse.name, Warehouse.is_active).order_by(Warehouse.name, Warehouse.id)
    )).all()
    return {
        "channels": [{"id": row.id, "name": row.name, "is_active": row.is_active} for row in channels],
        "products": [{"id": row.id, "name": row.name, "sku": row.sku} for row in products],
        "warehouses": [{"id": row.id, "name": row.name, "is_active": row.is_active} for row in warehouses],
    }


@router.get("/invoices/page")
async def invoices_page(
    offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=100),
    filters: SalesFilters = Depends(sales_list_filters),
    db: AsyncSession = Depends(get_db),
):
    conditions = invoice_conditions(filters)
    # Count and all totals are computed over the same filtered population,
    # before sorting and pagination. No line join can duplicate invoices.
    total, amount, open_count, shipped_count = (await db.execute(
        select(
            func.count(SalesInvoice.id),
            func.coalesce(func.sum(SalesInvoice.total_amount), 0),
            func.coalesce(func.sum(case((SalesInvoice.status.in_(["draft", "confirmed"]), 1), else_=0)), 0),
            func.coalesce(func.sum(case((SalesInvoice.status.in_(["shipped", "partially_returned", "returned"]), 1), else_=0)), 0),
        ).where(*conditions)
    )).one()
    rows = (await db.execute(
        select(SalesInvoice).where(*conditions)
        .order_by(*history_order(filters, SalesInvoice.id, SalesInvoice.total_amount))
        .offset(offset).limit(limit)
    )).scalars().unique().all()
    return {
        "items": [InvoiceRead.model_validate(row) for row in rows],
        "total": int(total or 0), "offset": offset, "limit": limit,
        "summary": {"total_amount": str(amount or 0), "open_count": int(open_count or 0),
                    "shipped_count": int(shipped_count or 0)},
    }


@router.get("/invoices",response_model=list[InvoiceRead])
async def invoices(offset:int=Query(0,ge=0),limit:int=Query(200,ge=1,le=1000),db:AsyncSession=Depends(get_db)):
    return list((await db.execute(select(SalesInvoice).order_by(SalesInvoice.id.desc()).offset(offset).limit(limit))).scalars().unique().all())



@router.get("/reports/analytics")
async def sales_analytics(
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    channel_id: int | None = Query(None, ge=1),
    location_id: int | None = Query(None, ge=1),
    product_id: int | None = Query(None, ge=1),
    db: AsyncSession = Depends(get_db),
):
    """Auditable sales activity report.

    Sales are recognized only for shipped invoices and grouped by the entered
    business date (invoice_date). Returns are separate events and are grouped
    by their actual registration timestamp in Tehran local time. This avoids
    rewriting a prior month's sales when a return is registered in a later month.
    """
    from collections import defaultdict

    try:
        start = date.fromisoformat(date_from) if date_from else None
        end = date.fromisoformat(date_to) if date_to else None
    except ValueError:
        raise HTTPException(422, "تاریخ باید به شکل YYYY-MM-DD باشد")
    if any(value is not None and not 2 <= value.year <= 9998 for value in (start, end)):
        raise HTTPException(422, "سال تاریخ خارج از محدوده معتبر است")
    if start and end and start > end:
        raise HTTPException(422, "تاریخ شروع نباید بعد از تاریخ پایان باشد")

    return_start_utc, return_end_utc = tehran_range_utc(start, end)
    shipped_statuses = ["shipped", "partially_returned", "returned"]

    # 1) Shipped sales: the operator-entered business date is a SQL DATE,
    # so compare it directly. Do not apply timezone conversion to this field.
    sales_stmt = (
        select(SalesInvoiceLine, SalesInvoice, ProductVariant, Product, SalesChannel, Location, Warehouse)
        .join(SalesInvoice, SalesInvoice.id == SalesInvoiceLine.invoice_id)
        .join(ProductVariant, ProductVariant.id == SalesInvoiceLine.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .join(SalesChannel, SalesChannel.id == SalesInvoice.channel_id)
        .join(Location, Location.id == SalesInvoiceLine.location_id)
        .join(Warehouse, Warehouse.id == Location.warehouse_id)
        .where(SalesInvoice.status.in_(shipped_statuses))
    )
    if start:
        sales_stmt = sales_stmt.where(SalesInvoice.invoice_date >= start)
    if end:
        sales_stmt = sales_stmt.where(SalesInvoice.invoice_date <= end)
    if channel_id:
        sales_stmt = sales_stmt.where(SalesInvoice.channel_id == channel_id)
    if location_id:
        sales_stmt = sales_stmt.where(SalesInvoiceLine.location_id == location_id)
    if product_id:
        sales_stmt = sales_stmt.where(Product.id == product_id)
    sales_rows = (await db.execute(sales_stmt)).all()

    # 2) Returns: filter on the actual return event timestamp, interpreted as
    # Tehran local dates. Attribute the returned item to its original sale
    # channel/product/variant/origin location, not the destination shelf.
    returns_stmt = (
        select(
            SalesReturnLine, SalesReturn, SalesInvoiceLine, SalesInvoice,
            ProductVariant, Product, SalesChannel, Location, Warehouse,
        )
        .join(SalesReturn, SalesReturn.id == SalesReturnLine.return_id)
        .join(SalesInvoiceLine, SalesInvoiceLine.id == SalesReturnLine.invoice_line_id)
        .join(SalesInvoice, SalesInvoice.id == SalesInvoiceLine.invoice_id)
        .join(ProductVariant, ProductVariant.id == SalesInvoiceLine.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .join(SalesChannel, SalesChannel.id == SalesInvoice.channel_id)
        .join(Location, Location.id == SalesInvoiceLine.location_id)
        .join(Warehouse, Warehouse.id == Location.warehouse_id)
        .where(SalesInvoice.status.in_(shipped_statuses))
    )
    if return_start_utc:
        returns_stmt = returns_stmt.where(SalesReturn.created_at >= return_start_utc)
    if return_end_utc:
        returns_stmt = returns_stmt.where(SalesReturn.created_at < return_end_utc)
    if channel_id:
        returns_stmt = returns_stmt.where(SalesInvoice.channel_id == channel_id)
    if location_id:
        returns_stmt = returns_stmt.where(SalesInvoiceLine.location_id == location_id)
    if product_id:
        returns_stmt = returns_stmt.where(Product.id == product_id)
    return_rows = (await db.execute(returns_stmt)).all()

    months = defaultdict(empty_metrics)
    month_channels = defaultdict(empty_metrics)
    channels = defaultdict(empty_metrics)
    products = defaultdict(empty_metrics)
    variants = defaultdict(empty_metrics)
    locations = defaultdict(empty_metrics)
    summary = empty_metrics()


    def apply_event(*, month, variant, product, channel, location, warehouse,
                    quantity=0, returned_quantity=0, gross=Decimal("0"), returns=Decimal("0"),
                    order_id=None, return_id=None):
        add_metrics(
            summary, quantity=quantity, returned_quantity=returned_quantity,
            gross=gross, returns=returns, order_id=order_id, return_id=return_id,
        )
        add_metrics(
            months[month], quantity=quantity, returned_quantity=returned_quantity,
            gross=gross, returns=returns, order_id=order_id, return_id=return_id,
        )
        monthly_channel = month_channels[(month, channel.id)]
        monthly_channel["name"] = channel.name
        channel_bucket = channels[channel.id]
        channel_bucket["name"] = channel.name
        product_bucket = products[product.id]
        product_bucket["name"] = product.name
        product_bucket["sku"] = product.sku
        variant_bucket = variants[variant.id]
        attrs = variant.attributes or {}
        attr_text = "، ".join(f"{key}: {value}" for key, value in attrs.items()) if isinstance(attrs, dict) else str(attrs)
        variant_bucket["name"] = attr_text or ("تنوع پیش‌فرض" if variant.is_default else f"تنوع #{variant.id}")
        variant_bucket["product_name"] = product.name
        variant_bucket["sku"] = variant.sku
        variant_bucket["attributes"] = attr_text
        location_bucket = locations[location.id]
        location_bucket["name"] = location.name or location.path or location.code
        location_bucket["warehouse"] = warehouse.name

        for bucket in (monthly_channel, channel_bucket, product_bucket, variant_bucket, location_bucket):
            add_metrics(
                bucket, quantity=quantity, returned_quantity=returned_quantity,
                gross=gross, returns=returns, order_id=order_id, return_id=return_id,
            )

    for line, invoice, variant, product, channel, location, warehouse in sales_rows:
        apply_event(
            month=jalali_month_key(invoice.invoice_date),
            variant=variant, product=product, channel=channel, location=location,
            warehouse=warehouse, quantity=int(line.quantity or 0),
            gross=Decimal(line.line_total or 0), order_id=invoice.id,
        )

    for return_line, sales_return, line, invoice, variant, product, channel, location, warehouse in return_rows:
        if sales_return.created_at is None:
            continue
        return_date = tehran_business_date(sales_return.created_at)
        apply_event(
            month=jalali_month_key(return_date),
            variant=variant, product=product, channel=channel, location=location,
            warehouse=warehouse, returned_quantity=1,
            returns=Decimal(return_line.refund_amount or 0), return_id=sales_return.id,
        )

    def pack(values, key_name):
        packed = []
        for key, bucket in values.items():
            row = serialize_metrics(bucket)
            row[key_name] = key
            packed.append(row)
        return packed

    monthly = pack(months, "month")
    # Newest month first. With the RTL dashboard this places the current month
    # at the right edge, preventing users from reading the trend backwards.
    monthly.sort(key=lambda row: row["month"], reverse=True)
    channel_data = sorted(pack(channels, "channel_id"), key=lambda row: Decimal(row["net"]), reverse=True)
    monthly_channels = []
    for (month, channel_key), bucket in month_channels.items():
        row = serialize_metrics(bucket)
        row["month"] = month
        row["channel_id"] = channel_key
        monthly_channels.append(row)
    monthly_channels.sort(key=lambda row: (row["month"], Decimal(row["net"])), reverse=True)
    product_data = sorted(pack(products, "product_id"), key=lambda row: Decimal(row["net"]), reverse=True)
    variant_data = sorted(pack(variants, "variant_id"), key=lambda row: Decimal(row["net"]), reverse=True)
    location_data = sorted(pack(locations, "location_id"), key=lambda row: Decimal(row["net"]), reverse=True)

    # Historical filters must include inactive channels/locations and products
    # that have already been archived, as long as they have shipped sales.
    filter_channels = (await db.execute(
        select(SalesChannel.id, SalesChannel.name)
        .join(SalesInvoice, SalesInvoice.channel_id == SalesChannel.id)
        .where(SalesInvoice.status.in_(shipped_statuses))
        .distinct().order_by(SalesChannel.name, SalesChannel.id)
    )).all()
    filter_products = (await db.execute(
        select(Product.id, Product.name, Product.sku)
        .join(ProductVariant, ProductVariant.product_id == Product.id)
        .join(SalesInvoiceLine, SalesInvoiceLine.variant_id == ProductVariant.id)
        .join(SalesInvoice, SalesInvoice.id == SalesInvoiceLine.invoice_id)
        .where(SalesInvoice.status.in_(shipped_statuses))
        .distinct().order_by(Product.name, Product.id)
    )).all()
    filter_locations = (await db.execute(
        select(Location.id, Location.name, Location.path, Warehouse.name)
        .join(Warehouse, Warehouse.id == Location.warehouse_id)
        .join(SalesInvoiceLine, SalesInvoiceLine.location_id == Location.id)
        .join(SalesInvoice, SalesInvoice.id == SalesInvoiceLine.invoice_id)
        .where(SalesInvoice.status.in_(shipped_statuses))
        .distinct().order_by(Warehouse.name, Location.path, Location.id)
    )).all()

    # Reconcile invoice headers against their line totals for the selected
    # business-date range. This check intentionally ignores product/location
    # filters because it validates the whole invoice, not a filtered subset.
    reconcile_stmt = (
        select(
            SalesInvoice.id.label("invoice_id"),
            SalesInvoice.number.label("invoice_number"),
            SalesInvoice.total_amount.label("header_total"),
            func.coalesce(func.sum(SalesInvoiceLine.line_total), 0).label("lines_total"),
        )
        .join(SalesInvoiceLine, SalesInvoiceLine.invoice_id == SalesInvoice.id)
        .where(SalesInvoice.status.in_(shipped_statuses))
    )
    if start:
        reconcile_stmt = reconcile_stmt.where(SalesInvoice.invoice_date >= start)
    if end:
        reconcile_stmt = reconcile_stmt.where(SalesInvoice.invoice_date <= end)
    if channel_id:
        reconcile_stmt = reconcile_stmt.where(SalesInvoice.channel_id == channel_id)
    reconcile_subquery = (
        reconcile_stmt.group_by(SalesInvoice.id, SalesInvoice.number, SalesInvoice.total_amount)
        .having(func.abs(SalesInvoice.total_amount - func.coalesce(func.sum(SalesInvoiceLine.line_total), 0)) > Decimal("0.01"))
        .subquery()
    )
    mismatch_count = int(await db.scalar(select(func.count()).select_from(reconcile_subquery)) or 0)
    mismatch_examples = []
    if mismatch_count:
        mismatch_rows = (await db.execute(
            select(
                reconcile_subquery.c.invoice_id,
                reconcile_subquery.c.invoice_number,
                reconcile_subquery.c.header_total,
                reconcile_subquery.c.lines_total,
            )
            .order_by(reconcile_subquery.c.invoice_id.desc())
            .limit(10)
        )).all()
        mismatch_examples = [
            {
                "invoice_number": row.invoice_number,
                "header_total": str(row.header_total),
                "lines_total": str(row.lines_total),
                "difference": str(Decimal(row.header_total or 0) - Decimal(row.lines_total or 0)),
            }
            for row in mismatch_rows
        ]

    # A return amount must not exceed the original sold line amount. Keep the
    # actual recorded refund in the report (never silently cap it) and surface
    # suspicious records for explicit financial review.
    over_refund_stmt = (
        select(
            SalesReturn.id.label("return_id"),
            SalesReturn.number.label("return_number"),
            SalesInvoice.number.label("invoice_number"),
            SalesReturnLine.refund_amount.label("refund_amount"),
            SalesInvoiceLine.line_total.label("line_total"),
        )
        .join(SalesReturnLine, SalesReturnLine.return_id == SalesReturn.id)
        .join(SalesInvoiceLine, SalesInvoiceLine.id == SalesReturnLine.invoice_line_id)
        .join(SalesInvoice, SalesInvoice.id == SalesInvoiceLine.invoice_id)
        .where(SalesReturnLine.refund_amount > SalesInvoiceLine.line_total + Decimal("0.01"))
        .where(SalesInvoice.status.in_(shipped_statuses))
    )
    if return_start_utc:
        over_refund_stmt = over_refund_stmt.where(SalesReturn.created_at >= return_start_utc)
    if return_end_utc:
        over_refund_stmt = over_refund_stmt.where(SalesReturn.created_at < return_end_utc)
    if channel_id:
        over_refund_stmt = over_refund_stmt.where(SalesInvoice.channel_id == channel_id)
    if location_id:
        over_refund_stmt = over_refund_stmt.where(SalesInvoiceLine.location_id == location_id)
    if product_id:
        over_refund_stmt = over_refund_stmt.join(ProductVariant, ProductVariant.id == SalesInvoiceLine.variant_id).where(ProductVariant.product_id == product_id)
    over_refund_subquery = over_refund_stmt.subquery()
    over_refund_count = int(await db.scalar(select(func.count()).select_from(over_refund_subquery)) or 0)
    over_refund_examples = []
    if over_refund_count:
        over_refund_rows = (await db.execute(
            select(
                over_refund_subquery.c.return_number,
                over_refund_subquery.c.invoice_number,
                over_refund_subquery.c.refund_amount,
                over_refund_subquery.c.line_total,
            )
            .order_by(over_refund_subquery.c.return_id.desc())
            .limit(10)
        )).all()
        over_refund_examples = [
            {
                "return_number": row.return_number,
                "invoice_number": row.invoice_number,
                "refund_amount": str(row.refund_amount),
                "line_total": str(row.line_total),
            }
            for row in over_refund_rows
        ]

    return {
        "summary": {
            "order_count": len(summary["orders"]),
            "quantity": summary["quantity"],
            "returned_quantity": summary["returned_quantity"],
            "net_quantity": summary["quantity"] - summary["returned_quantity"],
            "return_count": len(summary["return_docs"]),
            "gross_amount": str(summary["gross"]),
            "return_amount": str(summary["returns"]),
            "net_amount": str(summary["gross"] - summary["returns"]),
            "average_order_value": str((summary["gross"] - summary["returns"]) / len(summary["orders"]) if summary["orders"] else 0),
        },
        "monthly": monthly,
        "monthly_channels": monthly_channels,
        "channels": channel_data,
        "products": product_data,
        "variants": variant_data,
        "locations": location_data,
        "data_quality": {
            "invoice_total_mismatch_count": mismatch_count,
            "invoice_total_mismatch_examples": mismatch_examples,
            "over_refund_count": over_refund_count,
            "over_refund_examples": over_refund_examples,
        },
        "filters": {
            "channels": [{"id": row[0], "name": row[1]} for row in filter_channels],
            "products": [{"id": row[0], "name": row[1], "sku": row[2]} for row in filter_products],
            "locations": [{"id": row[0], "name": row[1] or row[2], "warehouse": row[3]} for row in filter_locations],
        },
    }


@router.get("/price-quote/{channel_id}/{item_id}", response_model=InvoicePriceQuote)
async def price_quote(channel_id: int, item_id: int, db: AsyncSession = Depends(get_db)):
    try:
        return await SalesService(db).price_quote(channel_id, item_id)
    except Exception as exc:
        fail(exc)

@router.put("/invoices/{invoice_id}", response_model=InvoiceRead, dependencies=[Depends(require_permission("sales.manage"))])
async def update_invoice(invoice_id: int, p: InvoiceCreate, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    try:
        return await SalesService(db).update_draft(invoice_id, p, user.id)
    except Exception as exc:
        fail(exc)

@router.patch("/invoices/{invoice_id}/metadata", response_model=InvoiceRead, dependencies=[Depends(require_permission("sales.manage"))])
async def correct_shipped_invoice_metadata(
    invoice_id: int,
    p: ShippedInvoiceMetadataCorrection,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await SalesService(db).correct_shipped_metadata(invoice_id, p, user.id)
    except Exception as exc:
        fail(exc)


@router.post("/invoices/{invoice_id}/reopen", response_model=InvoiceRead, dependencies=[Depends(require_permission("sales.manage"))])
async def reopen_cancelled_invoice(
    invoice_id: int,
    payload: CancelledInvoiceReopen,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        return await SalesService(db).reopen_cancelled(invoice_id, payload.reason, user.id)
    except Exception as exc:
        fail(exc)


@router.post("/invoices",response_model=InvoiceRead,status_code=201,dependencies=[Depends(require_permission("sales.manage"))])
async def create_invoice(p:InvoiceCreate,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:return await SalesService(db).create_invoice(p,user.id)
    except Exception as exc:fail(exc)

@router.post("/invoices/{invoice_id}/confirm",response_model=InvoiceRead,dependencies=[Depends(require_permission("sales.manage"))])
async def confirm(invoice_id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:
        user_permissions = permission_codes(user)
        # Superusers and the system admin role have the full permission set.
        # Explicit per-user override remains available to selected non-admin users.
        allow_override = (
            user.is_superuser
            or "*" in user_permissions
            or (user.role is not None and user.role.code == "admin")
            or "sales.workflow.override_separation" in user_permissions
        )
        return await SalesService(db).confirm(invoice_id, user.id, allow_separation_override=allow_override)
    except Exception as exc:fail(exc)

@router.post("/invoices/{invoice_id}/ship",response_model=InvoiceRead,dependencies=[Depends(require_permission("sales.ship"))])
async def ship(invoice_id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:
        user_permissions = permission_codes(user)
        # Apply the same full-access/admin and explicit-user rule at dispatch.
        allow_override = (
            user.is_superuser
            or "*" in user_permissions
            or (user.role is not None and user.role.code == "admin")
            or "sales.workflow.override_separation" in user_permissions
        )
        return await SalesService(db).ship(invoice_id, user.id, allow_separation_override=allow_override)
    except Exception as exc:fail(exc)

@router.post("/invoices/{invoice_id}/append-item", response_model=InvoiceRead, dependencies=[Depends(require_permission("sales.ship"))])
async def append_item(invoice_id: int, p: InvoiceAppendLineCreate, user=Depends(get_current_user), db: AsyncSession=Depends(get_db)):
    try:
        return await SalesService(db).append_shipped_line(invoice_id, p, user.id)
    except Exception as exc:
        fail(exc)

@router.post("/invoices/{invoice_id}/cancel",response_model=InvoiceRead,dependencies=[Depends(require_permission("sales.manage"))])
async def cancel(invoice_id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:return await SalesService(db).cancel(invoice_id,user.id)
    except Exception as exc:fail(exc)

@router.post("/invoices/{invoice_id}/returns",response_model=SalesReturnRead,status_code=201,dependencies=[Depends(require_permission("sales.return"))])
async def create_return(invoice_id:int,p:SalesReturnCreate,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    try:return await SalesService(db).create_return(invoice_id,p,user.id)
    except Exception as exc:fail(exc)

@router.get("/returns/page", response_model=SalesReturnPage)
async def returns_page(
    offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=100),
    filters: SalesFilters = Depends(sales_list_filters),
    db: AsyncSession = Depends(get_db),
):
    conditions = return_conditions(filters)
    total, amount = (await db.execute(
        select(func.count(SalesReturn.id), func.coalesce(func.sum(SalesReturn.total_refund), 0))
        .select_from(SalesReturn).join(SalesInvoice, SalesInvoice.id == SalesReturn.invoice_id)
        .where(*conditions)
    )).one()
    rows = (await db.execute(
        select(SalesReturn, SalesInvoice).join(SalesInvoice, SalesInvoice.id == SalesReturn.invoice_id)
        .where(*conditions)
        .order_by(*history_order(filters, SalesReturn.id, SalesReturn.total_refund))
        .offset(offset).limit(limit)
    )).unique().all()
    items = []
    for sales_return, invoice in rows:
        item = SalesReturnRead.model_validate(sales_return).model_dump()
        item.update({
            "invoice_number": invoice.number,
            "invoice_status": invoice.status,
            "channel_id": invoice.channel_id,
            "customer_name": invoice.customer_name,
            "customer_phone": invoice.customer_phone,
            "external_reference": invoice.external_reference,
        })
        items.append(item)
    return {"items": items, "total": int(total or 0), "offset": offset, "limit": limit,
            "summary": {"total_refund": str(amount or 0)}}


@router.get("/returns/summary")
async def returns_summary(
    filters: SalesFilters = Depends(sales_list_filters),
    db: AsyncSession = Depends(get_db),
):
    # Backward-compatible total endpoint; optional filters now supported too.
    total, amount = (await db.execute(
        select(func.count(SalesReturn.id), func.coalesce(func.sum(SalesReturn.total_refund), 0))
        .select_from(SalesReturn).join(SalesInvoice, SalesInvoice.id == SalesReturn.invoice_id)
        .where(*return_conditions(filters))
    )).one()
    return {"total": int(total or 0), "total_refund": amount or 0}


@router.get("/returns",response_model=list[SalesReturnRead])
async def returns(offset:int=Query(0,ge=0),limit:int=Query(200,ge=1,le=1000),db:AsyncSession=Depends(get_db)):
    # Backward-compatible endpoint for existing integrations; new UI uses /returns/page.
    return list((await db.execute(select(SalesReturn).order_by(SalesReturn.id.desc()).offset(offset).limit(limit))).scalars().unique().all())

@router.get("/catalog-feed/{channel_id}",response_model=list[CatalogFeedRow])
async def catalog_feed(channel_id:int,db:AsyncSession=Depends(get_db)):
    try:return await SalesService(db).catalog_feed(channel_id)
    except Exception as exc:fail(exc)
