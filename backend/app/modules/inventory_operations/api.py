from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_
from app.modules.inventory_operations.model import StockTransfer, StockAdjustment, CycleCount, StockOpening
from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.inventory_operations.repository import InventoryOperationsRepository
from app.modules.inventory_operations.schemas import *
from app.modules.inventory_operations.service import *
from app.modules.inventory_operations.constants import StockTransferStatus
from app.modules.inventory.constants import ProductItemStatus
from app.modules.inventory.model import ProductItem
from app.modules.inventory.schemas import ProductItemRead
from app.modules.catalog.model import Product, ProductVariant

router = APIRouter(prefix="/inventory-operations", tags=["inventory-operations"], dependencies=[Depends(get_current_user), Depends(require_permission("inventory.view"))])


def svc(db: AsyncSession = Depends(get_db)):
    return InventoryOperationsService(db)


def h(e):
    if isinstance(e, OperationNotFoundError):
        raise HTTPException(404, str(e))
    if isinstance(e, OperationConflictError):
        raise HTTPException(409, str(e))
    raise e


@router.get("/transfers/page")
async def paged_transfers(
    q: str = Query("", max_length=150),
    status: StockTransferStatus | None = Query(None),
    offset: int = Query(0, ge=0),
    limit: int = Query(40, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    rows, total = await InventoryOperationsRepository(db).list_transfers_page(
        offset=offset, limit=limit, search=q, status=status
    )
    items = []
    for transfer, serial_number, warranty_serial in rows:
        data = StockTransferRead.model_validate(transfer).model_dump()
        data["item_serial"] = warranty_serial or serial_number
        items.append(data)
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.get("/transfers", response_model=list[StockTransferRead])
async def transfers(db: AsyncSession = Depends(get_db)):
    return await InventoryOperationsRepository(db).list_transfers()


@router.post("/transfers", response_model=StockTransferRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def create_transfer(
    p: StockTransferCreate, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.create_transfer(p.model_copy(update={"requested_by": user.id}))
    except Exception as e:
        h(e)


@router.post("/transfers/bulk-lookup", dependencies=[Depends(require_permission("inventory.manage"))])
async def lookup_transfer_items(p: StockTransferBulkLookup, db: AsyncSession = Depends(get_db)):
    # Resolve every code in one query. Do not choose an arbitrary row if a
    # warranty serial of one item matches the physical serial of another.
    rows = (await db.execute(
        select(ProductItem, Product.name, ProductVariant.sku, ProductVariant.attributes)
        .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .where(or_(
            ProductItem.warranty_serial.in_(p.identifiers),
            ProductItem.serial_number.in_(p.identifiers),
        ))
    )).all()
    by_code = {code: [] for code in p.identifiers}
    labels = {}
    for item, name, sku, attributes in rows:
        for code in {item.warranty_serial, item.serial_number}:
            if code in by_code:
                by_code[code].append(item)
        detail = " / ".join(str(value) for value in (attributes or {}).values()) or sku or ""
        labels[str(item.variant_id)] = f"{name} · {detail}".strip(" ·")
    accepted = {}
    rejected = []
    for code, matches in by_code.items():
        if len(matches) != 1:
            rejected.append({"identifier": code, "reason": "شناسه مبهم است" if matches else "کالا پیدا نشد"})
            continue
        item = matches[0]
        if item.location_id != p.from_location_id or item.status != ProductItemStatus.IN_STOCK:
            rejected.append({"identifier": code, "reason": "کالا در موجودی آزاد مبدأ نیست"})
            continue
        accepted[item.id] = ProductItemRead.model_validate(item)
    return {"items": list(accepted.values()), "labels": labels, "rejected": rejected}


@router.post("/transfers/bulk", response_model=list[StockTransferRead], status_code=201,
             dependencies=[Depends(require_permission("inventory.manage"))])
async def create_transfers_bulk(
    p: StockTransferBulkCreate, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.create_transfers_bulk(p, user.id)
    except Exception as e:
        h(e)


@router.post("/transfers/bulk-complete", response_model=list[StockTransferRead],
             dependencies=[Depends(require_permission("inventory.manage"))])
async def complete_transfers_bulk(
    p: StockTransferBulkComplete, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.complete_transfers_bulk(p.transfer_ids, user.id)
    except Exception as e:
        h(e)


@router.post("/transfers/{transfer_id}/complete", response_model=StockTransferRead, dependencies=[Depends(require_permission("inventory.manage"))])
async def complete_transfer(
    transfer_id: int, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.complete_transfer(transfer_id, user.id)
    except Exception as e:
        h(e)


@router.post("/transfers/{transfer_id}/cancel", response_model=StockTransferRead, dependencies=[Depends(require_permission("inventory.manage"))])
async def cancel_transfer(
    transfer_id: int,
    payload: StockTransferCancel,
    user=Depends(get_current_user),
    s: InventoryOperationsService = Depends(svc),
):
    try:
        return await s.cancel_transfer(transfer_id, user.id, payload.reason)
    except Exception as e:
        h(e)


@router.post("/item-location-reconcile", dependencies=[Depends(require_permission("inventory.manage"))])
async def reconcile_item_location(
    p: ProductItemLocationReconcile, user=Depends(get_current_user),
    service: InventoryOperationsService = Depends(svc),
):
    try:
        return await service.reconcile_item_location(
            item_id=p.item_id, target_location_id=p.target_location_id,
            reason=p.reason, user_id=user.id,
        )
    except Exception as e:
        h(e)


@router.get("/adjustments/page")
async def paged_adjustments(
    offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100), db: AsyncSession = Depends(get_db)
):
    rows = await InventoryOperationsRepository(db).list_adjustments(offset=offset, limit=limit)
    total = int(await db.scalar(select(func.count()).select_from(StockAdjustment)) or 0)
    return {"items": rows, "total": total, "offset": offset, "limit": limit}


@router.get("/adjustments", response_model=list[StockAdjustmentRead])
async def adjustments(
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryOperationsRepository(db).list_adjustments(offset=offset, limit=limit)


@router.post("/adjustments", response_model=StockAdjustmentRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def adjustment(
    p: StockAdjustmentCreate, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.create_adjustment(p.model_copy(update={"created_by": user.id, "approved_by": None}))
    except Exception as e:
        h(e)


@router.post("/adjustments/{adjustment_id}/approve", response_model=StockAdjustmentRead,
             dependencies=[Depends(require_permission("inventory.manage"))])
async def approve_adjustment(adjustment_id: int, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)):
    try:
        return await s.approve_adjustment(adjustment_id, user.id)
    except Exception as e:
        h(e)


@router.get("/cycle-counts/page")
async def paged_cycle_counts(
    offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100), db: AsyncSession = Depends(get_db)
):
    rows = await InventoryOperationsRepository(db).list_cycle_counts(offset=offset, limit=limit)
    total = int(await db.scalar(select(func.count()).select_from(CycleCount)) or 0)
    return {"items": rows, "total": total, "offset": offset, "limit": limit}


@router.get("/cycle-counts", response_model=list[CycleCountRead])
async def cycle_counts(
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryOperationsRepository(db).list_cycle_counts(offset=offset, limit=limit)


@router.post("/cycle-counts", response_model=CycleCountRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def cycle_count(
    p: CycleCountCreate, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.create_cycle_count(p.model_copy(update={"created_by": user.id}))
    except Exception as e:
        h(e)


@router.post("/cycle-count-lines", response_model=CycleCountLineRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def cycle_line(
    p: CycleCountLineCreate, s: InventoryOperationsService = Depends(svc)
):
    try:
        return await s.add_cycle_line(p)
    except Exception as e:
        h(e)


@router.get("/cycle-counts/{count_id}/lines", response_model=list[CycleCountLineRead])
async def lines(count_id: int, db: AsyncSession = Depends(get_db)):
    return await InventoryOperationsRepository(db).list_cycle_lines(count_id)


@router.get("/openings/page")
async def paged_openings(
    offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100), db: AsyncSession = Depends(get_db)
):
    rows = await InventoryOperationsRepository(db).list_openings(offset=offset, limit=limit)
    total = int(await db.scalar(select(func.count()).select_from(StockOpening)) or 0)
    return {"items": rows, "total": total, "offset": offset, "limit": limit}


@router.get("/openings", response_model=list[StockOpeningRead])
async def openings(
    offset: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
):
    return await InventoryOperationsRepository(db).list_openings(offset=offset, limit=limit)


@router.post("/openings", response_model=StockOpeningRead, status_code=201, dependencies=[Depends(require_permission("inventory.manage"))])
async def opening(p: StockOpeningCreate, user=Depends(get_current_user), s: InventoryOperationsService = Depends(svc)):
    try:
        return await s.create_opening(p.model_copy(update={"recorded_by": user.id}))
    except Exception as e:
        h(e)
