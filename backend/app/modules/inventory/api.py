from sqlalchemy import cast, String
from app.modules.catalog.model import Product, ProductVariant, VariantAttributeValue, AttributeValue
from app.modules.warehouse.model import Location, Warehouse
from app.modules.inventory_operations.model import StockTransfer
from app.modules.inventory_operations.constants import StockTransferStatus
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, require_admin, require_permission
from app.modules.inventory.constants import ProductItemStatus, QCStatus, StockMovementType
from app.modules.inventory.repository import InventoryRepository
from app.modules.inventory.model import ProductItem, StockMovement, Stock
from app.modules.inventory.qr_decoder import QRDecodeError, decode_qr_image_bytes
from app.modules.inventory.schemas import (
    ProductDefaultLocationCreate,
    ProductDefaultLocationRead,
    ProductDefaultLocationUpdate,
    ProductItemUpdate,
    ProductItemCreate,
    ProductItemBatchCreate,
    ProductItemRead,
    ProductIdentityCorrectionCreate,
    ProductIdentityCorrectionRead,
    StockMovementCreate,
    StockMovementRead,
    StockOutboundBatchCreate,
    StockOutboundCreate,
    StockRead,
    ProductStockSummary,
    StockReservationCreate,
    StockReservationRead,
    SalesSummary,
)
from app.modules.inventory.service import (
    InventoryConflictError,
    InventoryNotFoundError,
    InventoryService,
)

router = APIRouter(prefix="/inventory", tags=["inventory"], dependencies=[Depends(get_current_user), Depends(require_permission("inventory.view"))])


def svc(db: AsyncSession = Depends(get_db)):
    return InventoryService(db)


def h(exc: Exception):
    if isinstance(exc, InventoryNotFoundError):
        raise HTTPException(404, str(exc))
    if isinstance(exc, InventoryConflictError):
        raise HTTPException(409, str(exc))
    raise exc


@router.post("/decode-qr-image")
async def decode_qr_image(file: UploadFile = File(...)):
    content_type = (file.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(415, "فایل ارسالی باید تصویر باشد")

    data = await file.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "حجم تصویر QR نباید بیشتر از ۱۰ مگابایت باشد")
    try:
        value = decode_qr_image_bytes(data)
    except QRDecodeError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(503, "ماژول خواندن QR روی سرور نصب نیست؛ requirements را دوباره نصب کنید") from exc

    if not value:
        raise HTTPException(422, "QR در تصویر پیدا نشد؛ دوربین را نزدیک‌تر ببرید و تصویر واضح‌تری بگیرید")
    return {"value": value}


@router.get("/scan/{identifier}", response_model=ProductItemRead)
async def scan_item(identifier: str, db: AsyncSession = Depends(get_db)):
    value = identifier.strip()
    if not value:
        raise HTTPException(400, "شناسه کالا خالی است")
    item = await db.scalar(
        select(ProductItem).where(
            or_(ProductItem.warranty_serial == value, ProductItem.serial_number == value)
        )
    )
    if item is None:
        raise HTTPException(404, "واحد کالا با این QR/سریال پیدا نشد")
    return item


@router.get("/summary")
async def inventory_summary(db: AsyncSession = Depends(get_db)):
    pending_qc = await db.scalar(
        select(func.count(ProductItem.id)).where(ProductItem.qc_status == QCStatus.PENDING)
    ) or 0
    finished_stock_cost = await db.scalar(
        select(func.coalesce(func.sum(ProductItem.unit_cost_snapshot), 0)).where(
            ProductItem.status == ProductItemStatus.IN_STOCK
        )
    ) or 0
    return {"pending_qc": int(pending_qc), "finished_stock_cost": finished_stock_cost}


@router.get("/items/page")
async def items_page(
    q: str = Query("", max_length=150), variant_id: int | None = Query(None, gt=0),
    location_id: int | None = Query(None, gt=0), in_stock_only: bool = False,
    offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    query = select(ProductItem)
    if variant_id is not None:
        query = query.where(ProductItem.variant_id == variant_id)
    if location_id is not None:
        query = query.where(ProductItem.location_id == location_id)
    if in_stock_only:
        query = query.where(ProductItem.status == ProductItemStatus.IN_STOCK)
    if q.strip():
        query = query.join(ProductVariant, ProductVariant.id == ProductItem.variant_id).join(Product, Product.id == ProductVariant.product_id)
        for term in q.strip().split():
            pat = f"%{term}%"
            query = query.where(or_(Product.name.ilike(pat), Product.sku.ilike(pat),
                ProductVariant.sku.ilike(pat), ProductItem.serial_number.ilike(pat),
                ProductItem.warranty_serial.ilike(pat)))
    total = await db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0
    rows = list((await db.scalars(query.order_by(ProductItem.id.desc()).offset(offset).limit(limit))).all())
    ids = [row.id for row in rows]
    dates = dict((await db.execute(select(StockMovement.item_id, func.min(StockMovement.event_at))
        .where(StockMovement.item_id.in_(ids), StockMovement.type == StockMovementType.QC_PASS,
               StockMovement.quantity > 0).group_by(StockMovement.item_id))).all()) if ids else {}
    v_ids = sorted({row.variant_id for row in rows})
    metadata = (await db.execute(select(ProductVariant.id, ProductVariant.sku, ProductVariant.attributes, Product.name)
        .join(Product, Product.id == ProductVariant.product_id).where(ProductVariant.id.in_(v_ids)))).all() if v_ids else []
    labels = {str(id_): f"{name} · {' / '.join(str(v) for v in (attributes or {}).values()) if attributes else (sku or '')}".strip(' ·')
              for id_, sku, attributes, name in metadata}
    return {"items": [ProductItemRead.model_validate(row).model_copy(update={"warehouse_entered_at": dates.get(row.id)}) for row in rows],
            "labels": labels, "total": total, "offset": offset, "limit": limit}


@router.get("/items/by-ids", response_model=list[ProductItemRead])
async def items_by_ids(ids: str = Query(..., max_length=1600), db: AsyncSession = Depends(get_db)):
    try:
        values = sorted(set(int(x) for x in ids.split(",") if x.strip()))
    except ValueError:
        raise HTTPException(422, "شناسه نامعتبر")
    if not values or len(values) > 200 or any(v <= 0 for v in values):
        raise HTTPException(422, "بین یک تا دویست شناسه معتبر ارسال کنید")
    return list((await db.scalars(select(ProductItem).where(ProductItem.id.in_(values)))).all())


@router.get("/invoice-item-search")
async def invoice_item_search(
    q: str = Query("", max_length=150), offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=60), db: AsyncSession = Depends(get_db),
):
    """Search every available physical unit by product/variation/serial; never download all items."""
    text = q.strip()
    if not text:
        return {"items": [], "total": 0, "offset": offset, "limit": limit}
    query = (select(ProductItem, Product.name, ProductVariant.sku, ProductVariant.attributes,
            Warehouse.name, Warehouse.code, Location.name, Location.code, Location.path)
        .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .outerjoin(Location, Location.id == ProductItem.location_id)
        .outerjoin(Warehouse, Warehouse.id == Location.warehouse_id)
        .where(ProductItem.status == ProductItemStatus.IN_STOCK, ProductItem.location_id.is_not(None),
               Product.is_sellable.is_(True), Product.deleted_at.is_(None), ProductVariant.is_active.is_(True)))
    for term in text.split():
        pat = f"%{term}%"
        query = query.where(or_(Product.name.ilike(pat), Product.sku.ilike(pat),
            ProductVariant.sku.ilike(pat), cast(ProductVariant.attributes, String).ilike(pat),
            ProductVariant.id.in_(select(VariantAttributeValue.variant_id).join(AttributeValue,
                AttributeValue.id == VariantAttributeValue.attribute_value_id).where(AttributeValue.value.ilike(pat))),
            ProductItem.serial_number.ilike(pat), ProductItem.warranty_serial.ilike(pat)))
    total = await db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0
    result = (await db.execute(query.order_by(ProductItem.id.desc()).offset(offset).limit(limit))).all()
    variant_ids = sorted({item.variant_id for item, *_ in result})
    attribute_rows = (await db.execute(select(VariantAttributeValue.variant_id, AttributeValue.value)
        .join(AttributeValue, AttributeValue.id == VariantAttributeValue.attribute_value_id)
        .where(VariantAttributeValue.variant_id.in_(variant_ids)))).all() if variant_ids else []
    values_by_variant = {}
    for variant_id, value in attribute_rows:
        values_by_variant.setdefault(variant_id, []).append(value)
    # Aggregate stock counts cannot prove that a particular serial was moved.
    # In particular, an untouched serial must never be marked "mismatched" only
    # because other units of the same variant were transferred in bulk.
    # Candidates below are an *optional manual review aid*, never proof of a
    # particular unit's position and never an automatic invoice-wide block.
    possible_repair_locations = {}
    available_by_location = {}
    if variant_ids:
        stock_rows = (await db.execute(
            select(Stock.variant_id, Stock.location_id, Stock.quantity, Stock.reserved,
                   Location.name, Location.code, Location.path, Warehouse.name, Warehouse.code)
            .join(Location, Location.id == Stock.location_id)
            .join(Warehouse, Warehouse.id == Location.warehouse_id)
            .where(Stock.variant_id.in_(variant_ids), Stock.quantity > 0)
        )).all()
        available_by_location = {
            (variant_id, location_id): max(0, quantity - reserved)
            for variant_id, location_id, quantity, reserved, *_ in stock_rows
        }
        location_stock = {(v, loc): qty for v, loc, qty, *_ in stock_rows}
        count_rows = (await db.execute(
            select(ProductItem.variant_id, ProductItem.location_id, func.count(ProductItem.id))
            .where(ProductItem.variant_id.in_(variant_ids),
                   ProductItem.status.in_([ProductItemStatus.IN_STOCK, ProductItemStatus.RESERVED]))
            .group_by(ProductItem.variant_id, ProductItem.location_id)
        )).all()
        location_units = {(variant_id, location_id): count for variant_id, location_id, count in count_rows}
        source_locations = {
            (item.variant_id, item.location_id)
            for item, *_ in result
            if item.location_id is not None and
               location_units.get((item.variant_id, item.location_id), 0) >
               location_stock.get((item.variant_id, item.location_id), 0)
        }
        if source_locations:
            raw_transfers = (await db.execute(
                select(StockTransfer.variant_id, StockTransfer.from_location_id, StockTransfer.to_location_id)
                .where(StockTransfer.variant_id.in_(variant_ids),
                       StockTransfer.from_location_id.in_({loc for _, loc in source_locations}),
                       StockTransfer.status == StockTransferStatus.COMPLETED,
                       StockTransfer.item_id.is_(None))
                .distinct()
            )).all()
            permitted_routes = set(raw_transfers)
            for v, loc, qty, reserved, loc_name, loc_code, loc_path, wh_name, wh_code in stock_rows:
                if location_units.get((v, loc), 0) >= qty:
                    continue  # No room for a mislocated legacy unit in this destination.
                for source_variant, source_location in source_locations:
                    if (source_variant, source_location, loc) not in permitted_routes:
                        continue
                    possible_repair_locations.setdefault((v, source_location), []).append({
                        "location_id": loc, "location_name": loc_name,
                        "location_code": loc_code, "location_path": loc_path,
                        "warehouse_name": wh_name, "warehouse_code": wh_code,
                    })
    return {"items": [{"item": ProductItemRead.model_validate(item), "product_name": product_name,
                       "variant_sku": variant_sku, "warehouse_name": warehouse_name,
                       "warehouse_code": warehouse_code, "location_name": location_name,
                       "location_code": location_code, "location_path": location_path,
                       # A review option does not imply this exact serial moved.
                       "location_mismatch": False,
                       "stock_available_at_location": available_by_location.get((item.variant_id, item.location_id), 0),
                       "location_repair_options": possible_repair_locations.get((item.variant_id, item.location_id), []),
                       "attributes": {str(i): val for i, val in enumerate(values_by_variant[item.variant_id])}
                       if item.variant_id in values_by_variant else (attrs or {})}
                      for item, product_name, variant_sku, attrs, warehouse_name, warehouse_code,
                          location_name, location_code, location_path in result],
            "total": total, "offset": offset, "limit": limit}


@router.get("/movements/page")
async def movements_page(
    q: str = Query("", max_length=150), outbound_only: bool = False,
    offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(StockMovement)
    if outbound_only:
        stmt = stmt.where(StockMovement.type == StockMovementType.OUT)
    if q.strip():
        stmt = (stmt.join(ProductVariant, ProductVariant.id == StockMovement.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
            .outerjoin(ProductItem, ProductItem.id == StockMovement.item_id))
        for term in q.strip().split():
            pat = f"%{term}%"
            stmt = stmt.where(or_(Product.name.ilike(pat), Product.sku.ilike(pat), ProductVariant.sku.ilike(pat),
                ProductItem.warranty_serial.ilike(pat), ProductItem.serial_number.ilike(pat),
                StockMovement.external_reference.ilike(pat)))
    total = await db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = list((await db.scalars(stmt.order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
        .offset(offset).limit(limit))).all())
    item_ids = [row.item_id for row in rows if row.item_id is not None]
    raw = (await db.execute(select(ProductItem.id, ProductItem.warranty_serial, ProductItem.serial_number)
        .where(ProductItem.id.in_(item_ids)))).all() if item_ids else []
    serials = {id_: (warranty or serial) for id_, warranty, serial in raw}
    v_ids = sorted({row.variant_id for row in rows})
    metadata = (await db.execute(select(ProductVariant.id, ProductVariant.sku, ProductVariant.attributes, Product.name)
        .join(Product, Product.id == ProductVariant.product_id).where(ProductVariant.id.in_(v_ids)))).all() if v_ids else []
    labels = {str(id_): f"{name} · {' / '.join(str(v) for v in (attributes or {}).values()) if attributes else (sku or '')}".strip(' ·')
              for id_, sku, attributes, name in metadata}
    return {"items": [{**StockMovementRead.model_validate(row).model_dump(mode="json"), "item_serial": serials.get(row.item_id)} for row in rows],
            "labels": labels, "total": total, "offset": offset, "limit": limit}


@router.get("/available-items/page")
async def available_items_page(
    variant_id: int = Query(..., gt=0), location_id: int = Query(..., gt=0),
    q: str = Query("", max_length=150), offset: int = Query(0, ge=0),
    limit: int = Query(40, ge=1, le=100), db: AsyncSession = Depends(get_db),
):
    stmt = select(ProductItem).where(ProductItem.variant_id == variant_id,
        ProductItem.location_id == location_id,
        ProductItem.status.in_([ProductItemStatus.IN_STOCK, ProductItemStatus.RESERVED]),
        or_(ProductItem.warranty_serial.is_not(None), ProductItem.serial_number.is_not(None)))
    for word in q.strip().split():
        pat = f"%{word}%"
        stmt = stmt.where(or_(ProductItem.warranty_serial.ilike(pat), ProductItem.serial_number.ilike(pat)))
    total = await db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = (await db.scalars(stmt.order_by(ProductItem.id.desc()).offset(offset).limit(limit))).all()
    return {"items": [ProductItemRead.model_validate(x) for x in rows], "total": total, "offset": offset, "limit": limit}


@router.get("/items", response_model=list[ProductItemRead])
async def items(
    variant_id: int | None = None,
    q: str | None = Query(None, max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    rows = await InventoryRepository(db).list_items(variant_id, offset, limit, search=q)
    if not rows:
        return []
    ids = [item.id for item in rows]
    # Only positive QC passes mark actual first warehouse entry, not creation or a QC retry.
    entered = dict((await db.execute(
        select(StockMovement.item_id, func.min(StockMovement.event_at))
        .where(StockMovement.item_id.in_(ids), StockMovement.type == StockMovementType.QC_PASS,
               StockMovement.quantity > 0)
        .group_by(StockMovement.item_id)
    )).all())
    return [ProductItemRead.model_validate(item).model_copy(
        update={"warehouse_entered_at": entered.get(item.id)}
    ) for item in rows]


@router.get("/items/{item_id}/movements", response_model=list[StockMovementRead])
async def item_movements(
    item_id: int,
    offset: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(ProductItem, item_id)
    if item is None:
        raise HTTPException(404, "واحد کالا پیدا نشد")
    rows = (await db.scalars(
        select(StockMovement).where(StockMovement.item_id == item_id)
        .order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
        .offset(offset).limit(limit)
    )).all()
    return [StockMovementRead.model_validate(row).model_copy(
        update={"item_serial": item.warranty_serial or item.serial_number}
    ) for row in rows]


@router.get("/available-items", response_model=list[ProductItemRead])
async def available_items(
    variant_id: int = Query(..., gt=0),
    location_id: int = Query(..., gt=0),
    limit: int = Query(500, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    """Return selectable serialized units that can currently leave one shelf/location."""
    query = (
        select(ProductItem)
        .where(
            ProductItem.variant_id == variant_id,
            ProductItem.location_id == location_id,
            ProductItem.status.in_([ProductItemStatus.IN_STOCK, ProductItemStatus.RESERVED]),
            or_(ProductItem.warranty_serial.is_not(None), ProductItem.serial_number.is_not(None)),
        )
        .order_by(ProductItem.id.desc())
        .limit(limit)
    )
    return list((await db.scalars(query)).all())


@router.get(
    "/product-identity-correction/eligible-items",
    response_model=list[ProductItemRead],
    dependencies=[Depends(require_admin)],
)
async def product_identity_correction_eligible_items(
    source_variant_id: int = Query(..., gt=0),
    limit: int = Query(500, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    """Units safe to reclassify: QC-passed, currently available and still in warehouse."""
    query = (
        select(ProductItem)
        .where(
            ProductItem.variant_id == source_variant_id,
            ProductItem.status == ProductItemStatus.IN_STOCK,
            ProductItem.qc_status == QCStatus.PASSED,
            ProductItem.location_id.is_not(None),
            ProductItem.warehouse_id.is_not(None),
            ProductItem.moved_out_at.is_(None),
            ProductItem.sold_at.is_(None),
        )
        .order_by(ProductItem.location_id.asc(), ProductItem.id.asc())
        .limit(limit)
    )
    return list((await db.scalars(query)).all())


@router.post(
    "/product-identity-correction",
    response_model=ProductIdentityCorrectionRead,
    dependencies=[Depends(require_admin)],
)
async def correct_product_identity(
    p: ProductIdentityCorrectionCreate,
    admin=Depends(get_current_user),
    s: InventoryService = Depends(svc),
):
    try:
        return await s.correct_product_identity(p, user_id=admin.id)
    except Exception as exc:
        h(exc)


@router.post("/items", response_model=ProductItemRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def create_item(p: ProductItemCreate, s: InventoryService = Depends(svc)):
    try:
        return await s.create_item(p)
    except Exception as exc:
        h(exc)



@router.post("/items/batch", response_model=list[ProductItemRead], status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def create_items_batch(p: ProductItemBatchCreate, s: InventoryService = Depends(svc)):
    try:
        return await s.create_items_batch(p)
    except Exception as exc:
        h(exc)

@router.get(
    "/products/{product_id}/stock-summary",
    response_model=ProductStockSummary,
    dependencies=[Depends(require_permission("warehouse.view"))],
)
async def product_stock_summary(product_id: int, db: AsyncSession = Depends(get_db)):
    product_exists = await db.scalar(
        select(Product.id).where(Product.id == product_id, Product.deleted_at.is_(None))
    )
    if product_exists is None:
        raise HTTPException(404, "Product not found")
    warehouses = await InventoryRepository(db).list_product_stock_by_warehouse(product_id)
    total_quantity = sum(row["quantity"] for row in warehouses)
    total_reserved = sum(row["reserved"] for row in warehouses)
    return {
        "product_id": product_id,
        "total_quantity": total_quantity,
        "total_reserved": total_reserved,
        "total_available": sum(row["available_quantity"] for row in warehouses),
        "warehouses": warehouses,
    }


@router.get("/stock", response_model=list[StockRead])
async def stock(variant_id: int | None = None, db: AsyncSession = Depends(get_db)):
    return await InventoryRepository(db).list_stock(variant_id)


@router.get("/movements", response_model=list[StockMovementRead])
async def movements(
    variant_id: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryRepository(db).list_movements(
        variant_id=variant_id, offset=offset, limit=limit
    )


@router.post("/movements", response_model=StockMovementRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def movement(p: StockMovementCreate, user=Depends(get_current_user), s: InventoryService = Depends(svc)):
    try:
        return await s.apply_stock_movement(p.model_copy(update={"created_by": user.id}))
    except Exception as exc:
        h(exc)


@router.get("/outbound", response_model=list[StockMovementRead])
async def outbound_history(
    variant_id: int | None = None,
    q: str | None = Query(None, max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    rows = await InventoryRepository(db).list_movements(
        movement_type=StockMovementType.OUT,
        variant_id=variant_id,
        offset=offset,
        limit=limit,
        search=q,
    )
    ids = [row.item_id for row in rows if row.item_id is not None]
    serials = {}
    if ids:
        serials = {item.id: item.warranty_serial or item.serial_number
                   for item in (await db.scalars(select(ProductItem).where(ProductItem.id.in_(ids)))).all()}
    return [StockMovementRead.model_validate(row).model_copy(
        update={"item_serial": serials.get(row.item_id)}
    ) for row in rows]


@router.post("/outbound", response_model=StockMovementRead, status_code=201, dependencies=[Depends(require_permission("inventory.outbound"))])
async def outbound(p: StockOutboundCreate, user=Depends(get_current_user), s: InventoryService = Depends(svc)):
    # Sales must pass through the invoice workflow so invoice, reservation,
    # stock movement, warranty lifecycle and accounting are committed atomically.
    from app.modules.inventory.constants import OutboundDisposition
    if p.disposition == OutboundDisposition.SALE:
        raise HTTPException(status_code=409, detail="خروج بابت فروش فقط از طریق فاکتور فروش انجام می‌شود؛ فاکتور را تأیید و سپس ارسال کنید تا خروج انبار بدون ثبت دوباره فروش انجام شود.")
    try:
        return await s.outbound(p.model_copy(update={"created_by": user.id}))
    except Exception as exc:
        h(exc)




@router.post("/outbound/batch", response_model=list[StockMovementRead], status_code=201, dependencies=[Depends(require_permission("inventory.outbound"))])
async def outbound_batch(p: StockOutboundBatchCreate, user=Depends(get_current_user), s: InventoryService = Depends(svc)):
    from app.modules.inventory.constants import OutboundDisposition
    if p.disposition == OutboundDisposition.SALE:
        raise HTTPException(status_code=409, detail="خروج گروهی بابت فروش فقط از طریق فاکتور فروش انجام می‌شود؛ اقلام را در فاکتور ثبت، تأیید و ارسال کنید.")
    try:
        return await s.outbound_batch(p.model_copy(update={"created_by": user.id}))
    except Exception as exc:
        h(exc)


@router.get("/sales-summary", response_model=SalesSummary, dependencies=[Depends(require_permission("sales.view"))])
async def sales_summary(db: AsyncSession = Depends(get_db)):
    from app.modules.inventory.model import StockMovement
    from app.modules.channels.model import SalesChannel

    qty_expr = func.coalesce(func.sum(-StockMovement.quantity), 0)
    gross_expr = func.coalesce(func.sum(StockMovement.unit_list_price * (-StockMovement.quantity)), 0)
    discount_expr = func.coalesce(func.sum(StockMovement.discount_total), 0)
    net_expr = func.coalesce(func.sum(StockMovement.line_total), 0)

    base = [StockMovement.line_total.is_not(None)]
    total = (await db.execute(
        select(qty_expr, func.count(StockMovement.id), gross_expr, discount_expr, net_expr).where(*base)
    )).one()

    rows = (await db.execute(
        select(
            StockMovement.channel_id,
            func.coalesce(SalesChannel.name, "بدون پلتفرم"),
            qty_expr,
            func.count(StockMovement.id),
            gross_expr,
            discount_expr,
            net_expr,
        )
        .outerjoin(SalesChannel, SalesChannel.id == StockMovement.channel_id)
        .where(*base)
        .group_by(StockMovement.channel_id, SalesChannel.name)
        .order_by(net_expr.desc())
    )).all()

    return {
        "quantity": int(total[0] or 0),
        "outbound_count": int(total[1] or 0),
        "gross_amount": total[2] or 0,
        "discount_amount": total[3] or 0,
        "net_amount": total[4] or 0,
        "channels": [
            {
                "channel_id": r[0], "channel_name": r[1], "quantity": int(r[2] or 0),
                "outbound_count": int(r[3] or 0), "gross_amount": r[4] or 0,
                "discount_amount": r[5] or 0, "net_amount": r[6] or 0,
            } for r in rows
        ],
    }

@router.get("/reservations", response_model=list[StockReservationRead])
async def reservations(
    variant_id: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryRepository(db).list_reservations(variant_id=variant_id, offset=offset, limit=limit)


@router.post("/reservations", response_model=StockReservationRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def reserve(p: StockReservationCreate, user=Depends(get_current_user), s: InventoryService = Depends(svc)):
    try:
        return await s.reserve(p.model_copy(update={"created_by": user.id}))
    except Exception as exc:
        h(exc)


@router.post("/reservations/{reservation_id}/release", response_model=StockReservationRead, dependencies=[Depends(require_permission("inventory.manage"))])
async def release(
    reservation_id: int,
    user=Depends(get_current_user),
    s: InventoryService = Depends(svc),
):
    try:
        return await s.release_reservation(reservation_id, user.id)
    except Exception as exc:
        h(exc)


@router.get("/default-locations", response_model=list[ProductDefaultLocationRead])
async def default_locations(
    variant_id: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(1000, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryRepository(db).list_default_locations(variant_id=variant_id, offset=offset, limit=limit)


@router.post("/default-locations", response_model=ProductDefaultLocationRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def default_location(
    p: ProductDefaultLocationCreate, s: InventoryService = Depends(svc)
):
    try:
        return await s.create_default_location(p)
    except Exception as exc:
        h(exc)

@router.patch("/items/{item_id}", response_model=ProductItemRead, dependencies=[Depends(require_permission("inventory.manage"))])
async def update_item(item_id:int, p:ProductItemUpdate, db:AsyncSession=Depends(get_db)):
    obj=await InventoryRepository(db).get_item(item_id)
    if obj is None:
        raise HTTPException(404,"Product item not found")
    values=p.model_dump(exclude_unset=True)
    if "serial_number" in values:
        values["serial_number"]=(values["serial_number"] or "").strip() or None
    for k,v in values.items():
        setattr(obj,k,v)
    try:
        await db.commit(); await db.refresh(obj); return obj
    except Exception as exc:
        await db.rollback()
        from sqlalchemy.exc import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(409,"سریال داخلی قبلاً استفاده شده است") from exc
        raise

@router.patch("/default-locations/{row_id}", response_model=ProductDefaultLocationRead, dependencies=[Depends(require_permission("inventory.manage"))])
async def update_default_location(row_id:int,p:ProductDefaultLocationUpdate,db:AsyncSession=Depends(get_db)):
    from app.modules.inventory.model import ProductDefaultLocation
    obj=await db.get(ProductDefaultLocation,row_id)
    if obj is None: raise HTTPException(404,"Default location not found")
    vals=p.model_dump(exclude_unset=True)
    if vals.get("is_primary") is True: await InventoryRepository(db).clear_primary_default_location(obj.variant_id)
    for k,v in vals.items(): setattr(obj,k,v)
    await db.commit(); await db.refresh(obj); return obj
