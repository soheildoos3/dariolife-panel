import json
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import HTMLResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.media_storage import MediaStorageError, save_qc_image
from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.warranty.model import WarrantySetting
from app.modules.catalog.model import Product, ProductVariant
from app.modules.warranty.urls import qr_resolver_url
from app.modules.warranty.activation import activation_code
from sqlalchemy import String, cast, func, or_, select
from app.modules.inventory.repository import InventoryRepository
from app.modules.inventory.model import ProductItem
from app.modules.inventory.schemas import ProductItemRead
from app.modules.quality.repository import QualityRepository
from app.modules.quality.schemas import (
    LabelBatchCreate, LabelBatchRead, LabelCreate, LabelRead, LabelSelectedBatchCreate,
    QCBatchCreate, QCBatchRead, QCPendingGroupRead, QCRecordCreate, QCRecordRead,
)
from app.modules.quality.printing import PrintLayout, batch_label_page, single_label_page
from app.modules.quality.service import QualityConflictError, QualityNotFoundError, QualityService

router = APIRouter(prefix="/quality", tags=["quality"], dependencies=[Depends(get_current_user), Depends(require_permission("quality.view"))])


def svc(db: AsyncSession = Depends(get_db)):
    return QualityService(db)


def h(exc: Exception):
    if isinstance(exc, QualityNotFoundError):
        raise HTTPException(404, str(exc))
    if isinstance(exc, MediaStorageError):
        raise HTTPException(400, str(exc))
    if isinstance(exc, QualityConflictError):
        raise HTTPException(409, str(exc))
    raise exc


@router.post("/items/{item_id}/photos", response_model=dict[str, str], status_code=201, dependencies=[Depends(require_permission("quality.manage"))])
async def upload_qc_photo(
    item_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    try:
        item = await InventoryRepository(db).get_item(item_id)
        if item is None:
            raise QualityNotFoundError("Product item not found")
        url = await save_qc_image(file, item_id)
        return {"url": url}
    except Exception as exc:
        h(exc)


@router.get("/scan/{identifier}", response_model=ProductItemRead)
async def scan_item(identifier: str, db: AsyncSession = Depends(get_db)):
    value = identifier.strip()
    item = await db.scalar(
        select(ProductItem).where(
            or_(ProductItem.warranty_serial == value, ProductItem.serial_number == value)
        )
    )
    if item is None:
        raise HTTPException(404, "واحد کالا با این شناسه پیدا نشد")
    return item


@router.get("/qc-records", response_model=list[QCRecordRead])
async def all_qc_records(
    item_id: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await QualityRepository(db).list_qc_records(item_id, offset=offset, limit=limit)


@router.get("/qc-records/page")
async def qc_records_page(
    q: str = Query("", max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    return await QualityRepository(db).list_qc_records_page(q=q, offset=offset, limit=limit)


@router.get("/pending-items/page")
async def pending_items_page(
    q: str = Query("", max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    return await QualityRepository(db).list_pending_items_page(q=q, offset=offset, limit=limit)


@router.get("/labels/page")
async def labels_page(
    q: str = Query("", max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    return await QualityRepository(db).list_labels_page(q=q, offset=offset, limit=limit)


@router.get("/printable-items/page", dependencies=[Depends(require_permission("quality.print"))])
async def printable_items_page(
    q: str = Query("", max_length=150),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    fields = [Product.name, Product.sku, ProductVariant.sku, cast(ProductVariant.attributes, String), ProductItem.serial_number, ProductItem.warranty_serial]
    terms = [term for term in q.strip().split() if term]
    base = (
        select(ProductItem.id)
        .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .where(or_(ProductItem.warranty_serial.is_not(None), ProductItem.serial_number.is_not(None)))
    )
    for term in terms:
        pattern = f"%{term}%"
        base = base.where(or_(*(field.ilike(pattern) for field in fields)))
    total = await db.scalar(select(func.count()).select_from(base.subquery())) or 0

    query = (
        select(ProductItem, ProductVariant, Product)
        .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .where(or_(ProductItem.warranty_serial.is_not(None), ProductItem.serial_number.is_not(None)))
    )
    for term in terms:
        pattern = f"%{term}%"
        query = query.where(or_(*(field.ilike(pattern) for field in fields)))
    rows = (await db.execute(query.order_by(ProductItem.id.desc()).offset(offset).limit(limit))).all()
    items = []
    for item, variant, product in rows:
        values = [str(value).strip() for value in (variant.attributes or {}).values() if value not in (None, "")]
        payload = ProductItemRead.model_validate(item).model_dump()
        payload.update({
            "item_serial": item.warranty_serial or item.serial_number,
            "product_name": product.name,
            "product_sku": product.sku,
            "variant_sku": variant.sku,
            "variant_name": " / ".join(values) or variant.sku or "تنوع پایه",
        })
        items.append(payload)
    return {"items": items, "total": int(total), "offset": offset, "limit": limit}


@router.post("/qc-records", response_model=QCRecordRead, status_code=201, dependencies=[Depends(require_permission("quality.manage"))])
async def qc(p: QCRecordCreate, user=Depends(get_current_user), s: QualityService = Depends(svc)):
    try:
        return await s.record_qc(p.model_copy(update={"checked_by": user.id}))
    except Exception as exc:
        h(exc)


@router.get("/pending-groups", response_model=list[QCPendingGroupRead])
async def pending_groups(s: QualityService = Depends(svc)):
    return await s.pending_qc_groups()


@router.post(
    "/qc-records/batch",
    response_model=QCBatchRead,
    status_code=201,
    dependencies=[Depends(require_permission("quality.manage"))],
)
async def qc_batch(p: QCBatchCreate, user=Depends(get_current_user), s: QualityService = Depends(svc)):
    try:
        return await s.record_qc_batch(p.model_copy(update={"checked_by": user.id}))
    except Exception as exc:
        h(exc)


@router.get("/items/{item_id}/qc-records", response_model=list[QCRecordRead])
async def qc_history(item_id: int, db: AsyncSession = Depends(get_db)):
    return await QualityRepository(db).list_qc_records(item_id)


@router.get("/labels", response_model=list[LabelRead])
async def all_labels(
    item_id: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await QualityRepository(db).list_labels(item_id, offset=offset, limit=limit)


@router.post("/labels", response_model=LabelRead, status_code=201, dependencies=[Depends(require_permission("quality.print"))])
async def label(p: LabelCreate, user=Depends(get_current_user), s: QualityService = Depends(svc)):
    try:
        return await s.log_label(p.model_copy(update={"printed_by": user.id}))
    except Exception as exc:
        h(exc)


@router.post("/labels/batch", response_model=LabelBatchRead, status_code=201, dependencies=[Depends(require_permission("quality.print"))])
async def batch_labels(p: LabelBatchCreate, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    flag = ProductItem.warranty_label_printed if p.label_type.value == "warranty" else ProductItem.qc_label_printed
    rows = list((await db.execute(
        select(ProductItem)
        .where(
            ProductItem.variant_id == p.variant_id,
            ProductItem.moved_out_at.is_(None),
            flag.is_(False),
        )
        .order_by(ProductItem.id.desc())
        .limit(p.limit)
        .with_for_update(skip_locked=True)
    )).scalars().all())
    if not rows:
        raise HTTPException(404, "لیبل چاپ‌نشده‌ای برای این تنوع پیدا نشد")
    service = QualityService(db)
    ids: list[int] = []
    for item in rows:
        await service.repo.create_label(item_id=item.id, label_type=p.label_type, printed_by=user.id)
        if p.label_type.value == "warranty":
            item.warranty_label_printed = True
        else:
            item.qc_label_printed = True
        ids.append(item.id)
    await db.commit()
    return {"item_ids": ids, "count": len(ids)}


@router.post("/labels/batch-selected", response_model=LabelBatchRead, status_code=201, dependencies=[Depends(require_permission("quality.print"))])
async def batch_selected_labels(
    payload: LabelSelectedBatchCreate,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ids = list(dict.fromkeys(payload.item_ids))
    if len(ids) != len(payload.item_ids):
        raise HTTPException(422, "شناسه تکراری در فهرست چاپ وجود دارد")
    rows = list((await db.execute(
        select(ProductItem).where(ProductItem.id.in_(ids)).with_for_update()
    )).scalars().all())
    by_id = {item.id: item for item in rows}
    if len(by_id) != len(ids):
        raise HTTPException(404, "یک یا چند واحد کالا پیدا نشد")
    if any(not (item.warranty_serial or item.serial_number) for item in rows):
        raise HTTPException(409, "یک یا چند واحد شناسه قابل چاپ ندارد")

    service = QualityService(db)
    for item_id in ids:
        item = by_id[item_id]
        await service.repo.create_label(item_id=item.id, label_type=payload.label_type, printed_by=user.id)
        if payload.label_type.value == "warranty":
            item.warranty_label_printed = True
        else:
            item.qc_label_printed = True
    await db.commit()
    return {"item_ids": ids, "count": len(ids)}


@router.get("/items/{item_id}/labels", response_model=list[LabelRead])
async def labels(item_id: int, db: AsyncSession = Depends(get_db)):
    return await QualityRepository(db).list_labels(item_id)


@router.get("/print-batch", response_class=HTMLResponse, dependencies=[Depends(require_permission("quality.print"))])
async def print_batch(
    item_ids: str,
    request: Request,
    label_type: str = "warranty",
    label_width_mm: float = Query(45, ge=10, le=300),
    label_height_mm: float = Query(50, ge=10, le=300),
    qr_size_mm: float = Query(27, ge=8, le=280),
    columns: int = Query(4, ge=1, le=10),
    gap_x_mm: float = Query(2, ge=0, le=20),
    gap_y_mm: float = Query(2, ge=0, le=20),
    margin_mm: float = Query(8, ge=0, le=30),
    page_size: str = Query("A4", pattern="^(A3|A4|A5|Letter|Legal|Custom|a3|a4|a5|letter|legal|custom)$"),
    custom_page_width_mm: float = Query(210, ge=50, le=1000),
    custom_page_height_mm: float = Query(297, ge=50, le=1000),
    landscape: bool = False,
    show_title: bool = True,
    title_text: str = Query("DARIO PRODUCT", max_length=100),
    subtitle_text: str = Query("", max_length=150),
    custom_text: str = Query("", max_length=500),
    show_product_name: bool = True,
    show_variant: bool = True,
    show_sku: bool = True,
    show_serial: bool = True,
    show_activation_code: bool = True,
    show_border: bool = True,
    qr_position: str = Query("top", pattern="^(left|right|top|bottom|center)$"),
    text_align: str = Query("center", pattern="^(left|center|right)$"),
    font_size_pt: float = Query(7.5, ge=4, le=48),
    layout_mode: str = Query("flow", pattern="^(flow|absolute)$"),
    qr_x_mm: float = Query(2, ge=0, le=300),
    qr_y_mm: float = Query(2, ge=0, le=300),
    content_x_mm: float = Query(2, ge=0, le=300),
    content_y_mm: float = Query(2, ge=0, le=300),
    content_width_mm: float = Query(0, ge=0, le=300),
    content_height_mm: float = Query(0, ge=0, le=300),
    padding_mm: float = Query(2, ge=0, le=20),
    gap_mm: float = Query(1.5, ge=0, le=20),
    border_width_mm: float = Query(0.15, ge=0, le=3),
    border_radius_mm: float = Query(0, ge=0, le=20),
    line_height: float = Query(1.3, ge=1, le=2.5),
    custom_elements_json: str = Query("[]", max_length=8000),
    single_label: bool = False,
    db: AsyncSession = Depends(get_db),
):
    if label_type not in {"qc", "warranty"}:
        raise HTTPException(400, "Unsupported label type")
    try:
        ids = [int(value) for value in item_ids.split(",") if value.strip()]
    except ValueError as exc:
        raise HTTPException(400, "Invalid item_ids") from exc
    ids = list(dict.fromkeys(ids))
    if not ids or len(ids) > 200:
        raise HTTPException(400, "Batch must contain between 1 and 200 items")

    result = await db.execute(
        select(ProductItem, ProductVariant, Product)
        .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .where(ProductItem.id.in_(ids))
    )
    rows_by_id = {item.id: (item, variant, product) for item, variant, product in result.all()}
    if len(rows_by_id) != len(ids):
        raise HTTPException(404, "One or more items were not found")

    setting = (await db.execute(
        select(WarrantySetting)
        .where(WarrantySetting.is_default.is_(True))
        .order_by(WarrantySetting.id.desc())
    )).scalars().first()
    rows: list[dict[str, str | None]] = []
    for item_id in ids:
        item, variant, product = rows_by_id[item_id]
        serial = item.warranty_serial or item.serial_number
        if not serial:
            continue
        values = [str(value).strip() for value in (variant.attributes or {}).values() if value not in (None, "")]
        rows.append({
            "serial": serial,
            "url": qr_resolver_url(serial, setting.qr_base_url if setting else None, str(request.base_url)),
            "activation_code": activation_code(serial) if label_type == "warranty" else None,
            "product_name": product.name,
            "variant_name": " / ".join(values) or variant.sku or "تنوع پایه",
            "sku": variant.sku or product.sku or "",
        })
    if not rows:
        raise HTTPException(409, "هیچ شناسه قابل چاپی در این گروه وجود ندارد")

    try:
        custom_elements = json.loads(custom_elements_json)
        if not isinstance(custom_elements, list):
            raise ValueError("custom_elements_json must be an array")
    except (json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(400, "اجزای سفارشی چاپ ساختار معتبری ندارند") from exc

    layout = PrintLayout(
        label_width_mm=label_width_mm,
        label_height_mm=label_height_mm,
        qr_size_mm=qr_size_mm,
        columns=columns,
        gap_x_mm=gap_x_mm,
        gap_y_mm=gap_y_mm,
        margin_mm=margin_mm,
        page_size=page_size.upper(),
        landscape=landscape,
        show_title=show_title,
        show_serial=show_serial,
        qr_position=qr_position,
        text_align=text_align,
        font_size_pt=font_size_pt,
        title_text=title_text,
        subtitle_text=subtitle_text,
        custom_text=custom_text,
        show_product_name=show_product_name,
        show_variant=show_variant,
        show_sku=show_sku,
        show_activation_code=show_activation_code,
        show_border=show_border,
        page_width_mm=custom_page_width_mm,
        page_height_mm=custom_page_height_mm,
        layout_mode=layout_mode,
        qr_x_mm=qr_x_mm,
        qr_y_mm=qr_y_mm,
        content_x_mm=content_x_mm,
        content_y_mm=content_y_mm,
        content_width_mm=content_width_mm,
        content_height_mm=content_height_mm,
        padding_mm=padding_mm,
        gap_mm=gap_mm,
        border_width_mm=border_width_mm,
        border_radius_mm=border_radius_mm,
        line_height=line_height,
        custom_elements=custom_elements,
    )
    try:
        if single_label:
            if len(rows) != 1:
                raise HTTPException(400, "چاپ تکی فقط برای یک واحد کالا قابل استفاده است")
            row = rows[0]
            page = single_label_page(
                str(row["serial"]),
                str(row["url"]),
                label_width_mm=layout.label_width_mm,
                label_height_mm=layout.label_height_mm,
                qr_size_mm=layout.qr_size_mm,
                show_title=layout.show_title,
                show_serial=layout.show_serial,
                activation_code=row.get("activation_code"),
                layout=layout,
                product_name=str(row.get("product_name") or ""),
                variant_name=str(row.get("variant_name") or ""),
                sku=str(row.get("sku") or ""),
            )
        else:
            page = batch_label_page(rows, layout)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return HTMLResponse(page)


@router.get("/items/{item_id}/print", response_class=HTMLResponse, dependencies=[Depends(require_permission("quality.print"))])
async def print_label(
    item_id: int,
    request: Request,
    label_type: str = "qc",
    label_width_mm: float = Query(45, ge=10, le=300),
    label_height_mm: float = Query(50, ge=10, le=300),
    qr_size_mm: float = Query(27, ge=8, le=280),
    show_title: bool = True,
    show_serial: bool = True,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    item = await InventoryRepository(db).get_item(item_id)
    if item is None:
        raise HTTPException(404, "Product item not found")
    if label_type not in {"qc", "warranty"}:
        raise HTTPException(400, "Unsupported label type")
    serial = item.warranty_serial or item.serial_number
    if not serial:
        raise HTTPException(409, "This legacy item has no printable identifier")
    setting = (await db.execute(select(WarrantySetting).where(WarrantySetting.is_default.is_(True)).order_by(WarrantySetting.id.desc()))).scalars().first()
    url = qr_resolver_url(serial, setting.qr_base_url if setting else None, str(request.base_url))
    try:
        page = single_label_page(
            serial,
            url,
            label_width_mm=label_width_mm,
            label_height_mm=label_height_mm,
            qr_size_mm=qr_size_mm,
            show_title=show_title,
            show_serial=show_serial,
            activation_code=activation_code(serial) if label_type=="warranty" else None,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return HTMLResponse(page)

