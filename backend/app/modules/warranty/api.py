from datetime import datetime, timezone, timedelta
import html

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.inventory.model import ProductItem
from app.modules.quality.constants import LabelType
from app.modules.quality.schemas import LabelCreate
from app.modules.quality.printing import single_label_page
from app.modules.quality.service import QualityConflictError, QualityNotFoundError, QualityService
from app.modules.warranty.model import WarrantyRecord, WarrantySetting
from app.modules.warranty.schemas import (
    PublicWarrantyActivate,
    PublicWarrantyRead,
    SettingCreate,
    SettingRead,
    SettingUpdate,
    WarrantyCreate,
    WarrantyRead,
    WarrantyUpdate,
)
from app.modules.warranty.service import WarrantyConflictError, WarrantyService, add_months
from app.modules.warranty.activation import activation_code, validate_activation_code
from app.modules.warranty.urls import dynamic_qr_destination, qr_resolver_url, resolve_warranty_base


router = APIRouter(
    prefix="/warranty",
    tags=["warranty"],
    dependencies=[Depends(get_current_user)],
)
public_router = APIRouter(tags=["warranty-public"])


async def _clear_default(db: AsyncSession, excluding_id: int | None = None) -> None:
    stmt = update(WarrantySetting).values(is_default=False)
    if excluding_id is not None:
        stmt = stmt.where(WarrantySetting.id != excluding_id)
    await db.execute(stmt)


@router.get("/settings", response_model=list[SettingRead], dependencies=[Depends(require_permission("warranty.view"))])
async def list_settings(db: AsyncSession = Depends(get_db)):
    return list((await db.execute(select(WarrantySetting).order_by(WarrantySetting.id.desc()))).scalars().all())


@router.post("/settings", response_model=SettingRead, status_code=201, dependencies=[Depends(require_permission("warranty.manage"))])
async def create_setting(payload: SettingCreate, db: AsyncSession = Depends(get_db)):
    if payload.is_default:
        await _clear_default(db)
    obj = WarrantySetting(**payload.model_dump())
    db.add(obj)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.patch("/settings/{setting_id}", response_model=SettingRead, dependencies=[Depends(require_permission("warranty.manage"))])
async def update_setting(setting_id: int, payload: SettingUpdate, db: AsyncSession = Depends(get_db)):
    obj = await db.get(WarrantySetting, setting_id)
    if obj is None:
        raise HTTPException(404, "Warranty setting not found")
    values = payload.model_dump(exclude_unset=True)
    if values.get("is_default") is True:
        await _clear_default(db, excluding_id=obj.id)
    for key, value in values.items():
        setattr(obj, key, value)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.get("/summary", dependencies=[Depends(require_permission("warranty.view"))])
async def warranty_summary(db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    expiring_end = now + timedelta(days=30)
    count_rows = (await db.execute(
        select(WarrantyRecord.status, func.count(WarrantyRecord.id)).group_by(WarrantyRecord.status)
    )).all()
    counts = {str(status): int(count) for status, count in count_rows}
    total = sum(counts.values())
    expiring_soon = await db.scalar(
        select(func.count(WarrantyRecord.id)).where(
            WarrantyRecord.status == "active",
            WarrantyRecord.expires_at.is_not(None),
            WarrantyRecord.expires_at >= now,
            WarrantyRecord.expires_at <= expiring_end,
        )
    ) or 0
    return {"total": total, "counts": counts, "expiring_soon": int(expiring_soon)}


@router.get("/page", dependencies=[Depends(require_permission("warranty.view"))])
async def list_warranties_page(
    q: str = Query("", max_length=150),
    status: str | None = Query(None, max_length=24),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    query = select(WarrantyRecord)
    if status and status != "all":
        query = query.where(WarrantyRecord.status == status)
    for term in (part for part in q.strip().split() if part):
        pattern = f"%{term}%"
        query = query.where(or_(
            WarrantyRecord.serial.ilike(pattern),
            WarrantyRecord.customer_name.ilike(pattern),
            WarrantyRecord.customer_phone.ilike(pattern),
            WarrantyRecord.warranty_provider.ilike(pattern),
        ))

    page_query = query.order_by(WarrantyRecord.id.desc()).offset(offset).limit(limit)
    rows = list((await db.execute(page_query)).scalars().all())

    # Refresh only the visible page. The former endpoint loaded and mutated every
    # warranty row on every page visit, which becomes expensive at 50k+ records.
    service = WarrantyService(db)
    before = [(row.status, row.activated_at, row.expires_at) for row in rows]
    for row in rows:
        await service.refresh_record(row)
    after = [(row.status, row.activated_at, row.expires_at) for row in rows]
    if before != after:
        await db.commit()
        # Re-run the page if a status filter changed during refresh so the row
        # set and total still match the selected filter.
        rows = list((await db.execute(page_query)).scalars().all())

    total = await db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0
    count_rows = (await db.execute(
        select(WarrantyRecord.status, func.count(WarrantyRecord.id)).group_by(WarrantyRecord.status)
    )).all()
    counts = {str(key): int(value) for key, value in count_rows}
    return {
        "items": [WarrantyRead.model_validate(row) for row in rows],
        "total": int(total),
        "offset": offset,
        "limit": limit,
        "counts": counts,
    }


@router.get("", response_model=list[WarrantyRead], dependencies=[Depends(require_permission("warranty.view"))])
async def list_warranties(db: AsyncSession = Depends(get_db)):
    rows = list((await db.execute(select(WarrantyRecord).order_by(WarrantyRecord.id.desc()))).scalars().all())
    service = WarrantyService(db)
    changed = False
    before = [(x.status, x.activated_at, x.expires_at) for x in rows]
    for row in rows:
        await service.refresh_record(row)
    after = [(x.status, x.activated_at, x.expires_at) for x in rows]
    changed = before != after
    if changed:
        await db.commit()
    return rows


@router.post("", response_model=WarrantyRead, status_code=201, dependencies=[Depends(require_permission("warranty.manage"))])
async def create_warranty(payload: WarrantyCreate, db: AsyncSession = Depends(get_db)):
    item = await db.get(ProductItem, payload.item_id)
    if item is None:
        raise HTTPException(404, "Product item not found")
    service = WarrantyService(db)
    try:
        obj = await service.ensure_for_item(
            item,
            warranty_type=payload.warranty_type,
            warranty_provider=payload.warranty_provider,
            warranty_months=payload.warranty_months,
        )
        if payload.customer_name is not None:
            obj.customer_name = payload.customer_name.strip() or None
        if payload.customer_phone is not None:
            obj.customer_phone = payload.customer_phone.strip() or None
        if payload.notes is not None:
            obj.notes = payload.notes
        await service.refresh_record(obj)
        await db.commit()
        await db.refresh(obj)
        return obj
    except (IntegrityError, WarrantyConflictError) as exc:
        await db.rollback()
        raise HTTPException(409, str(exc)) from exc


@router.patch("/{warranty_id}", response_model=WarrantyRead, dependencies=[Depends(require_permission("warranty.manage"))])
async def update_warranty(warranty_id: int, payload: WarrantyUpdate, db: AsyncSession = Depends(get_db)):
    obj = await db.get(WarrantyRecord, warranty_id)
    if obj is None:
        raise HTTPException(404, "Warranty not found")
    values = payload.model_dump(exclude_unset=True)
    requested_status = values.pop("status", None)
    requested_type = values.pop("warranty_type", None)
    requested_provider = values.pop("warranty_provider", None)
    warranty_months_value = values.pop("warranty_months", None)
    # The panel sends the current type along with edits. Treat an unchanged value
    # as no classification change so sold units can still have notes/contact edited.
    if requested_type == obj.warranty_type:
        requested_type = None
    explicit_expires_at = "expires_at" in values
    service = WarrantyService(db)
    try:
        if requested_type is not None:
            if obj.outbound_at is not None or obj.activated_at is not None:
                raise WarrantyConflictError("نوع گارانتی پس از خروج/فروش قابل تغییر نیست")
            if requested_type == "company":
                provider = (requested_provider if requested_provider is not None else obj.warranty_provider or "").strip()
                if not provider:
                    raise WarrantyConflictError("برای گارانتی شرکتی، نام شرکت گارانتی‌کننده الزامی است")
                obj.warranty_type = "company"
                obj.warranty_provider = provider
                if warranty_months_value is not None:
                    obj.warranty_months = warranty_months_value
                elif obj.warranty_months < 1:
                    item = await db.get(ProductItem, obj.item_id)
                    obj.warranty_months = await service.product_warranty_months(item) if item else 12
                obj.status = "inactive"
            elif requested_type == "none":
                obj.warranty_type = "none"
                obj.warranty_provider = None
                obj.warranty_months = 0
                obj.status = "not_applicable"
                obj.auto_activate_at = None
                obj.activated_at = None
                obj.expires_at = None
                obj.activation_source = None
            else:
                obj.warranty_type = "store"
                obj.warranty_provider = None
                if warranty_months_value is not None:
                    obj.warranty_months = warranty_months_value
                elif obj.warranty_months < 1:
                    item = await db.get(ProductItem, obj.item_id)
                    obj.warranty_months = await service.product_warranty_months(item) if item else 12
                obj.status = "inactive"
        elif requested_provider is not None:
            if obj.warranty_type != "company":
                raise WarrantyConflictError("نام شرکت فقط برای گارانتی شرکتی قابل ثبت است")
            provider_value = requested_provider.strip() or None
            if not provider_value:
                raise WarrantyConflictError("نام شرکت گارانتی‌کننده الزامی است")
            if obj.outbound_at is not None and provider_value != obj.warranty_provider:
                raise WarrantyConflictError("شرکت گارانتی‌کننده پس از خروج/فروش قابل تغییر نیست")
            obj.warranty_provider = provider_value

        if warranty_months_value is not None and requested_type is None:
            if obj.warranty_type == "none":
                raise WarrantyConflictError("برای کالای بدون گارانتی، مدت گارانتی قابل ثبت نیست")
            obj.warranty_months = warranty_months_value

        if obj.warranty_type == "none":
            if requested_status not in (None, "not_applicable"):
                raise WarrantyConflictError("وضعیت کالای بدون گارانتی قابل فعال‌سازی یا تغییر نیست")
            obj.status = "not_applicable"
        else:
            if requested_status == "active" and obj.activated_at is None:
                await service.activate(obj, source="admin")
            elif requested_status == "void":
                obj.status = "void"
            elif requested_status in {"inactive", "grace"} and obj.activated_at is None:
                obj.status = requested_status
            elif requested_status == "expired":
                obj.status = "expired"

        if warranty_months_value is not None and obj.activated_at and not explicit_expires_at:
            obj.expires_at = add_months(obj.activated_at, obj.warranty_months)
        for key, value in values.items():
            setattr(obj, key, value)
        if obj.activated_at and obj.expires_at and obj.expires_at <= obj.activated_at:
            raise WarrantyConflictError("Warranty expiry must be after activation")
        await service.refresh_record(obj)
        await db.commit()
        await db.refresh(obj)
        return obj
    except WarrantyConflictError as exc:
        await db.rollback()
        raise HTTPException(409, str(exc)) from exc


@router.get("/by-serial/{serial}", response_model=WarrantyRead, dependencies=[Depends(require_permission("warranty.view"))])
async def warranty_by_serial(serial: str, db: AsyncSession = Depends(get_db)):
    obj = await WarrantyService(db).get_by_serial(serial)
    if obj is None:
        raise HTTPException(404, "گارانتی پیدا نشد")
    await WarrantyService(db).refresh_record(obj)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.post("/by-serial/{serial}/activate", response_model=WarrantyRead, dependencies=[Depends(require_permission("warranty.manage"))])
async def activate_warranty_by_serial(serial: str, db: AsyncSession = Depends(get_db)):
    service = WarrantyService(db)
    obj = await service.get_by_serial(serial, for_update=True)
    if obj is None:
        raise HTTPException(404, "گارانتی پیدا نشد")
    try:
        await service.activate(obj, source="admin")
        await db.commit()
        await db.refresh(obj)
        return obj
    except WarrantyConflictError as exc:
        await db.rollback()
        raise HTTPException(409, str(exc)) from exc


@router.post("/{warranty_id}/activate", response_model=WarrantyRead, dependencies=[Depends(require_permission("warranty.manage"))])
async def activate_warranty(warranty_id: int, db: AsyncSession = Depends(get_db)):
    obj = await db.get(WarrantyRecord, warranty_id)
    if obj is None:
        raise HTTPException(404, "Warranty not found")
    try:
        await WarrantyService(db).activate(obj, source="admin")
        await db.commit()
        await db.refresh(obj)
        return obj
    except WarrantyConflictError as exc:
        await db.rollback()
        raise HTTPException(409, str(exc)) from exc


@router.post("/refresh/due", response_model=dict[str, int], dependencies=[Depends(require_permission("warranty.manage"))])
async def refresh_due_warranties(db: AsyncSession = Depends(get_db)):
    return {"activated": await WarrantyService(db).refresh_due()}


@router.post("/{warranty_id}/print-log", status_code=201, dependencies=[Depends(require_permission("warranty.manage"))])
async def log_warranty_print(
    warranty_id: int,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    obj = await db.get(WarrantyRecord, warranty_id)
    if obj is None:
        raise HTTPException(404, "Warranty not found")
    try:
        label = await QualityService(db).log_label(
            LabelCreate(item_id=obj.item_id, label_type=LabelType.WARRANTY, printed_by=user.id)
        )
        return {"id": label.id, "printed_at": label.printed_at}
    except QualityNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except QualityConflictError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.get("/{warranty_id}/print", response_class=HTMLResponse, dependencies=[Depends(require_permission("warranty.view"))])
async def print_warranty(
    warranty_id: int,
    request: Request,
    label_width_mm: float = Query(45, ge=20, le=120),
    label_height_mm: float = Query(50, ge=20, le=150),
    qr_size_mm: float = Query(27, ge=12, le=100),
    show_title: bool = True,
    show_serial: bool = True,
    db: AsyncSession = Depends(get_db),
):
    obj = await db.get(WarrantyRecord, warranty_id)
    if obj is None:
        raise HTTPException(404, "Warranty not found")
    setting = (await db.execute(select(WarrantySetting).where(WarrantySetting.is_default.is_(True)).order_by(WarrantySetting.id.desc()))).scalars().first()
    qr_url = qr_resolver_url(obj.serial, setting.qr_base_url if setting else None, str(request.base_url))
    try:
        page = single_label_page(
            obj.serial,
            qr_url,
            label_width_mm=label_width_mm,
            label_height_mm=label_height_mm,
            qr_size_mm=qr_size_mm,
            show_title=show_title,
            show_serial=show_serial,
            activation_code=activation_code(obj.serial) if obj.warranty_type == "store" else None,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return HTMLResponse(page)


@public_router.get("/q/{serial}", include_in_schema=False)
async def dynamic_qr_resolver(serial: str, request: Request, db: AsyncSession = Depends(get_db)):
    service = WarrantyService(db)
    obj = await service.get_by_serial(serial)
    if obj is None:
        return HTMLResponse(
            "<html dir='rtl'><meta charset='utf-8'><body style='font-family:sans-serif;padding:40px'>"
            "<h2>شناسه پیدا نشد</h2><p>این سریال در سیستم Dario ثبت نشده است.</p></body></html>",
            status_code=404,
        )
    if obj.qr_redirect_url:
        destination = obj.qr_redirect_url
    else:
        setting = (await db.execute(select(WarrantySetting).where(WarrantySetting.is_default.is_(True)).order_by(WarrantySetting.id.desc()))).scalars().first()
        if setting is None:
            destination = f"{str(request.base_url).rstrip('/')}/warranty/{serial}"
        else:
            destination = dynamic_qr_destination(serial, setting.base_url, setting.qr_destination_template, str(request.base_url))
    return RedirectResponse(destination, status_code=307)


@public_router.get("/api/public/warranty/{serial}", response_model=PublicWarrantyRead)
async def public_warranty_json(serial: str, db: AsyncSession = Depends(get_db)):
    service = WarrantyService(db)
    obj = await service.get_by_serial(serial)
    if obj is None:
        raise HTTPException(404, "این شماره گارانتی در سیستم ثبت نشده است")
    payload = await service.public_payload(obj)
    await db.commit()
    return payload


@public_router.post("/api/public/warranty/{serial}/activate", response_model=PublicWarrantyRead)
async def public_warranty_activate(serial: str, payload: PublicWarrantyActivate, db: AsyncSession = Depends(get_db)):
    service = WarrantyService(db)
    obj = await service.get_by_serial(serial, for_update=True)
    if obj is None:
        raise HTTPException(404, "این شماره گارانتی در سیستم ثبت نشده است")
    if not validate_activation_code(obj.serial, payload.activation_code):
        raise HTTPException(403, "کد فعال‌سازی درج‌شده روی برچسب معتبر نیست")
    try:
        await service.activate(
            obj,
            source="customer",
            customer_name=payload.customer_name,
            customer_phone=payload.customer_phone,
        )
        result = await service.public_payload(obj)
        await db.commit()
        return result
    except WarrantyConflictError as exc:
        await db.rollback()
        raise HTTPException(409, str(exc)) from exc


@public_router.get("/warranty/{serial}", response_class=HTMLResponse)
async def legacy_public_warranty(serial: str, request: Request, db: AsyncSession = Depends(get_db)):
    """Compatibility page for QR codes printed by older releases."""
    service = WarrantyService(db)
    obj = await service.get_by_serial(serial)
    if obj is None:
        return HTMLResponse(
            "<html dir='rtl'><meta charset='utf-8'><body style='font-family:sans-serif;padding:40px'>"
            "<h2>گارانتی یافت نشد</h2><p>این سریال در سیستم Dario ثبت نشده است.</p></body></html>",
            status_code=404,
        )
    data = await service.public_payload(obj)
    await db.commit()
    status_text = {
        "inactive": "در انبار / غیرفعال",
        "grace": "در مهلت فعال‌سازی",
        "active": "فعال",
        "expired": "منقضی",
        "void": "باطل",
        "returned": "مرجوع‌شده",
        "not_applicable": "بدون گارانتی",
    }.get(data["status"], data["status"])
    configured = await service.base_url()
    react_url = f"{resolve_warranty_base(configured, str(request.base_url))}/{html.escape(serial)}"
    return HTMLResponse(
        f"""<!doctype html><html dir='rtl'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>
        <title>شناسه محصول Dario</title><style>body{{font-family:Tahoma,sans-serif;background:#f8fafc;margin:0;padding:24px;color:#0f172a}}.card{{max-width:520px;margin:40px auto;background:#fff;padding:24px;border-radius:22px;box-shadow:0 12px 35px #0f172a18}}a{{display:block;margin-top:20px;background:#0f172a;color:#fff;padding:12px;border-radius:12px;text-align:center;text-decoration:none}}</style></head>
        <body><div class='card'><h2>شناسنامه محصول Dario</h2><p>شماره: <b dir='ltr'>{html.escape(serial)}</b></p><p>وضعیت: <b>{html.escape(status_text)}</b></p><a href='{react_url}'>باز کردن صفحه جدید گارانتی</a></div></body></html>"""
    )
