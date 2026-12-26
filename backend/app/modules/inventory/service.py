from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import uuid4

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.accounting.service import AccountingService
from app.modules.inventory.constants import (
    OutboundDisposition,
    ProductItemStatus,
    QCStatus,
    StockMovementType,
    StockReservationStatus,
)
from app.modules.inventory.repository import InventoryRepository
from app.modules.inventory.model import ProductItem, StockReservation
from app.modules.catalog.constants import ProductStatus
from app.core.money import quantize_money
from app.modules.catalog.model import Product, ProductVariant
from app.modules.catalog.costing import normalize_cost_items, resolve_catalog_cost_snapshot
from app.modules.channels.model import ProductChannelPrice, SalesChannel
from app.modules.warehouse.model import Location
from app.modules.warranty.model import WarrantyRecord
from app.modules.warranty.serials import generate_warranty_serial
from app.modules.warranty.service import WarrantyService

from app.modules.inventory.schemas import (
    ProductDefaultLocationCreate,
    ProductItemCreate,
    ProductItemBatchCreate,
    ProductIdentityCorrectionCreate,
    StockMovementCreate,
    StockOutboundBatchCreate,
    StockOutboundCreate,
    StockReservationCreate,
)


class InventoryNotFoundError(LookupError):
    pass


class InventoryConflictError(ValueError):
    pass


def warranty_allows_product_identity_correction(warranty: WarrantyRecord) -> bool:
    """Return whether a physically in-stock unit may be reclassified safely.

    The caller has already verified that the ProductItem is in stock, QC-passed,
    has a valid warehouse location, has no outbound/sold timestamp, and has no
    active reservation.  A returned warranty is therefore safe to carry with the
    same physical item: its original outbound/activation dates and customer
    history must remain untouched.  Units without warranty are also safe only
    when they have never been marked outbound.
    """
    status = str(warranty.status or "").strip().lower()
    if status == "returned":
        return True
    if status in {"inactive", "not_applicable"}:
        return warranty.outbound_at is None and warranty.activated_at is None
    return False


def warranty_correction_block_message(warranty: WarrantyRecord) -> str:
    status_labels = {
        "grace": "در مهلت انتظار پس از خروج",
        "active": "فعال",
        "expired": "منقضی‌شده",
        "void": "باطل‌شده",
        "not_applicable": "بدون گارانتی اما دارای سابقه خروج",
        "inactive": "غیرفعال اما دارای سابقه خروج/فعال‌سازی",
        "returned": "برگشتی",
    }
    status = str(warranty.status or "نامشخص").strip().lower()
    label = status_labels.get(status, status or "نامشخص")
    history = []
    if warranty.outbound_at is not None:
        history.append(f"تاریخ خروج: {warranty.outbound_at}")
    if warranty.activated_at is not None:
        history.append(f"تاریخ فعال‌سازی: {warranty.activated_at}")
    history_text = f" ({'؛ '.join(history)})" if history else ""
    return (
        f"گارانتی {warranty.serial} در وضعیت «{label}» است{history_text}. "
        "اصلاح فقط برای گارانتی استفاده‌نشده، کالای بدون گارانتیِ هرگز خارج‌نشده، "
        "یا کالای برگشتیِ موجود در انبار مجاز است. سابقه گارانتی را دستی پاک یا بازنشانی نکنید."
    )


class InventoryService:
    def __init__(self, session: AsyncSession):
        self.session = session
        self.repo = InventoryRepository(session)

    async def correct_product_identity(self, payload: ProductIdentityCorrectionCreate, *, user_id: int):
        """Correct mistakenly assigned in-stock serialized units without rewriting history.

        QC records, warranty serials and the unit-cost snapshot stay attached to the same
        physical item. Current stock is moved from the source variant to the target
        variant with append-only ADJUST movements. The physical unit's warranty snapshot
        (type, provider and duration) remains attached and is never overwritten by catalog defaults.
        """
        try:
            source_variant = await self.session.get(ProductVariant, payload.source_variant_id)
            target_variant = await self.session.get(ProductVariant, payload.target_variant_id)
            if source_variant is None or target_variant is None:
                raise InventoryNotFoundError("تنوع مبدأ یا مقصد پیدا نشد")
            if source_variant.id == target_variant.id:
                raise InventoryConflictError("تنوع مبدأ و مقصد نمی‌تواند یکسان باشد")

            source_product = await self.session.get(Product, source_variant.product_id)
            target_product = await self.session.get(Product, target_variant.product_id)
            if source_product is None or target_product is None:
                raise InventoryNotFoundError("محصول مبدأ یا مقصد پیدا نشد")
            if target_product.deleted_at is not None or target_product.status == ProductStatus.ARCHIVED:
                raise InventoryConflictError("محصول مقصد بایگانی یا حذف شده است")
            if not target_variant.is_active:
                raise InventoryConflictError("تنوع مقصد غیرفعال است")

            item_ids = list(payload.item_ids)
            items = list((await self.session.scalars(
                select(ProductItem)
                .where(ProductItem.id.in_(item_ids))
                .order_by(ProductItem.id.asc())
                .with_for_update()
            )).all())
            if len(items) != len(item_ids):
                raise InventoryNotFoundError("یک یا چند واحد انتخاب‌شده پیدا نشد")

            invalid_items: list[str] = []
            for item in items:
                serial = item.warranty_serial or item.serial_number or f"#{item.id}"
                if item.variant_id != source_variant.id:
                    invalid_items.append(f"{serial}: متعلق به محصول مبدأ نیست")
                    continue
                if item.status != ProductItemStatus.IN_STOCK:
                    invalid_items.append(f"{serial}: وضعیت کالا موجود در انبار نیست")
                    continue
                if item.qc_status != QCStatus.PASSED:
                    invalid_items.append(f"{serial}: QC تأیید نشده است")
                    continue
                if item.location_id is None or item.warehouse_id is None:
                    invalid_items.append(f"{serial}: محل انبار معتبر ندارد")
                    continue
                if item.moved_out_at is not None or item.sold_at is not None:
                    invalid_items.append(f"{serial}: سابقه خروج/فروش دارد")
            if invalid_items:
                sample = "؛ ".join(invalid_items[:5])
                more = f" و {len(invalid_items)-5} مورد دیگر" if len(invalid_items) > 5 else ""
                raise InventoryConflictError(f"این واحدها قابل اصلاح نیستند: {sample}{more}")

            active_reservations = list((await self.session.scalars(
                select(StockReservation)
                .where(
                    StockReservation.item_id.in_(item_ids),
                    StockReservation.status == StockReservationStatus.ACTIVE,
                )
                .with_for_update()
            )).all())
            if active_reservations:
                reserved_ids = ", ".join(str(r.item_id) for r in active_reservations[:10])
                raise InventoryConflictError(
                    f"یک یا چند واحد رزرو فعال دارند. ابتدا رزرو را آزاد کنید. item_id: {reserved_ids}"
                )

            warranties = list((await self.session.scalars(
                select(WarrantyRecord)
                .where(WarrantyRecord.item_id.in_(item_ids))
                .with_for_update()
            )).all())
            warranty_by_item = {w.item_id: w for w in warranties}
            for item in items:
                warranty = warranty_by_item.get(item.id)
                if warranty is None:
                    raise InventoryConflictError(
                        f"رکورد گارانتی واحد {item.warranty_serial or item.id} پیدا نشد؛ ابتدا ناسازگاری گارانتی را برطرف کنید"
                    )
                if not warranty_allows_product_identity_correction(warranty):
                    raise InventoryConflictError(warranty_correction_block_message(warranty))

            location_counts: dict[int, int] = {}
            for item in items:
                location_id = int(item.location_id)
                location_counts[location_id] = location_counts.get(location_id, 0) + 1

            stock_rows: dict[tuple[int, int], object] = {}
            lock_keys = sorted({
                (variant_id, location_id)
                for location_id in location_counts
                for variant_id in (source_variant.id, target_variant.id)
            })
            for variant_id, location_id in lock_keys:
                stock = await self.repo.get_stock(variant_id, location_id, for_update=True)
                if stock is None:
                    if variant_id == source_variant.id:
                        raise InventoryConflictError(
                            f"ردیف موجودی مبدأ برای مکان {location_id} پیدا نشد"
                        )
                    stock = await self.repo.create_stock(variant_id, location_id)
                    await self.session.flush()
                stock_rows[(variant_id, location_id)] = stock

            for location_id, count in location_counts.items():
                source_stock = stock_rows[(source_variant.id, location_id)]
                if source_stock.quantity < count:
                    raise InventoryConflictError(
                        f"موجودی قابل مصرف مبدأ در مکان {location_id} کمتر از {count} واحد انتخاب‌شده است"
                    )

            now = datetime.now(timezone.utc)
            correction_ref = f"PIC-{now.strftime('%Y%m%d%H%M%S')}-{uuid4().hex[:8].upper()}"
            movement_reason = f"اصلاح هویت محصول: {payload.reason}"

            for item in sorted(items, key=lambda row: (int(row.location_id), row.id)):
                location_id = int(item.location_id)
                source_stock = stock_rows[(source_variant.id, location_id)]
                target_stock = stock_rows[(target_variant.id, location_id)]

                source_before = source_stock.quantity
                source_stock.quantity -= 1
                await self.repo.add_movement(
                    item_id=item.id,
                    variant_id=source_variant.id,
                    location_id=location_id,
                    type=StockMovementType.ADJUST,
                    quantity=-1,
                    qty_before=source_before,
                    qty_after=source_stock.quantity,
                    reference_type="product_identity_correction",
                    reference_id=None,
                    reason=movement_reason,
                    external_reference=correction_ref,
                    unit_cost_snapshot=item.unit_cost_snapshot,
                    created_by=user_id,
                )

                target_before = target_stock.quantity
                target_stock.quantity += 1
                await self.repo.add_movement(
                    item_id=item.id,
                    variant_id=target_variant.id,
                    location_id=location_id,
                    type=StockMovementType.ADJUST,
                    quantity=1,
                    qty_before=target_before,
                    qty_after=target_stock.quantity,
                    reference_type="product_identity_correction",
                    reference_id=None,
                    reason=movement_reason,
                    external_reference=correction_ref,
                    unit_cost_snapshot=item.unit_cost_snapshot,
                    created_by=user_id,
                )

                item.variant_id = target_variant.id
                # Warranty is a per-physical-unit snapshot. Catalog defaults only apply
                # when a new unit is created, never during a product identity correction.

            await AccountingService(self.session).log_audit(
                user_id=user_id,
                action="inventory.product_identity.correct",
                entity_type="product_identity_correction",
                entity_id=correction_ref,
                source_ref=correction_ref,
                before_data={
                    "source_product_id": source_product.id,
                    "source_product_name": source_product.name,
                    "source_variant_id": source_variant.id,
                    "item_ids": item_ids,
                    "item_count": len(item_ids),
                },
                after_data={
                    "target_product_id": target_product.id,
                    "target_product_name": target_product.name,
                    "target_variant_id": target_variant.id,
                    "reason": payload.reason,
                    "locations": location_counts,
                    "warranty_snapshot_preserved": True,
                },
            )

            await self.session.commit()
            return {
                "correction_ref": correction_ref,
                "source_product_id": source_product.id,
                "source_product_name": source_product.name,
                "source_variant_id": source_variant.id,
                "target_product_id": target_product.id,
                "target_product_name": target_product.name,
                "target_variant_id": target_variant.id,
                "item_count": len(item_ids),
                "item_ids": item_ids,
                "reason": payload.reason,
                "created_at": now,
            }
        except IntegrityError as exc:
            await self.session.rollback()
            raise InventoryConflictError(
                "موجودی هم‌زمان تغییر کرده است؛ صفحه را تازه کنید و دوباره تلاش کنید"
            ) from exc
        except Exception:
            await self.session.rollback()
            raise

    async def create_item(self, payload: ProductItemCreate):
        # A physical item starts in pending QC. When a location is supplied,
        # warehouse_id must also be supplied so the record is not ambiguous.
        if (payload.location_id is None) != (payload.warehouse_id is None):
            raise InventoryConflictError(
                "location_id and warehouse_id must be provided together"
            )
        if payload.location_id is not None:
            location = await self.session.get(Location, payload.location_id)
            if location is None:
                raise InventoryNotFoundError("Location not found")
            if location.warehouse_id != payload.warehouse_id:
                raise InventoryConflictError("Location does not belong to warehouse_id")
            if not location.is_active:
                raise InventoryConflictError("Location is inactive")
        try:
            data = payload.model_dump(exclude={"warranty_type", "warranty_provider", "warranty_months", "unit_cost_breakdown"})
            data["serial_number"] = (data.get("serial_number") or "").strip() or None
            try:
                if payload.unit_cost_breakdown is not None:
                    cost_items, unit_cost = normalize_cost_items(payload.unit_cost_breakdown)
                else:
                    cost_items, unit_cost = await resolve_catalog_cost_snapshot(self.session, payload.variant_id)
            except ValueError as exc:
                raise InventoryConflictError(str(exc)) from exc
            data["unit_cost_snapshot"] = unit_cost
            data["unit_cost_breakdown"] = cost_items
            data["warranty_serial"] = await generate_warranty_serial(self.session)
            obj = await self.repo.create_item(**data)
            await WarrantyService(self.session).ensure_for_item(
                obj,
                warranty_type=payload.warranty_type,
                warranty_provider=payload.warranty_provider,
                warranty_months=payload.warranty_months,
            )
            await self.session.commit()
            await self.session.refresh(obj)
            return obj
        except IntegrityError as exc:
            await self.session.rollback()
            raise InventoryConflictError(
                "Serial number already exists, warranty generation failed, or referenced data is invalid"
            ) from exc
        except InventoryConflictError:
            await self.session.rollback()
            raise

    async def create_items_batch(self, payload: ProductItemBatchCreate):
        if (payload.location_id is None) != (payload.warehouse_id is None):
            raise InventoryConflictError("location_id and warehouse_id must be provided together")
        if payload.location_id is not None:
            location = await self.session.get(Location, payload.location_id)
            if location is None:
                raise InventoryNotFoundError("Location not found")
            if location.warehouse_id != payload.warehouse_id:
                raise InventoryConflictError("Location does not belong to warehouse_id")
            if not location.is_active:
                raise InventoryConflictError("Location is inactive")
        created = []
        try:
            try:
                if payload.unit_cost_breakdown is not None:
                    cost_items, unit_cost = normalize_cost_items(payload.unit_cost_breakdown)
                else:
                    cost_items, unit_cost = await resolve_catalog_cost_snapshot(self.session, payload.variant_id)
            except ValueError as exc:
                raise InventoryConflictError(str(exc)) from exc
            for _ in range(payload.count):
                obj = await self.repo.create_item(
                    variant_id=payload.variant_id,
                    serial_number=None,
                    warranty_serial=await generate_warranty_serial(self.session),
                    location_id=payload.location_id,
                    warehouse_id=payload.warehouse_id,
                    received_at=payload.received_at,
                    unit_cost_snapshot=unit_cost,
                    unit_cost_breakdown=[dict(row) for row in cost_items],
                )
                await WarrantyService(self.session).ensure_for_item(
                    obj,
                    warranty_type=payload.warranty_type,
                    warranty_provider=payload.warranty_provider,
                    warranty_months=payload.warranty_months,
                )
                created.append(obj)
            await self.session.commit()
            for obj in created:
                await self.session.refresh(obj)
            return created
        except IntegrityError as exc:
            await self.session.rollback()
            raise InventoryConflictError("Batch item creation failed because a serial/reference conflicted") from exc
        except InventoryConflictError:
            await self.session.rollback()
            raise

    async def apply_stock_movement(self, payload: StockMovementCreate):
        # Manual movements are intentionally narrow. Workflow-specific movement
        # types must only be produced by their dedicated services.
        if payload.type not in {
            StockMovementType.IN,
            StockMovementType.OUT,
            StockMovementType.ADJUST,
        }:
            raise InventoryConflictError(
                "This movement type must be created by its dedicated workflow"
            )
        if payload.item_id is not None:
            raise InventoryConflictError(
                "Serialized items must use dedicated outbound/QC/transfer workflows"
            )
        if payload.location_id is None:
            raise InventoryConflictError(
                "location_id is required for a stock-affecting movement"
            )
        if payload.quantity == 0:
            raise InventoryConflictError("Movement quantity cannot be zero")
        if payload.type == StockMovementType.IN and payload.quantity < 0:
            raise InventoryConflictError("IN movement quantity must be positive")
        if payload.type == StockMovementType.OUT and payload.quantity > 0:
            raise InventoryConflictError("OUT movement quantity must be negative")

        stock = await self.repo.get_stock(
            payload.variant_id, payload.location_id, for_update=True
        )
        if stock is None:
            if payload.quantity < 0:
                raise InventoryConflictError("Insufficient stock")
            stock = await self.repo.create_stock(
                payload.variant_id, payload.location_id
            )
        before = stock.quantity
        after = before + payload.quantity
        if after < 0:
            raise InventoryConflictError("Insufficient stock")
        stock.quantity = after
        movement_data = payload.model_dump()
        movement_data['event_at'] = payload.event_at or datetime.now(timezone.utc)
        movement = await self.repo.add_movement(
            **movement_data, qty_before=before, qty_after=after
        )
        await self.session.commit()
        await self.session.refresh(movement)
        return movement

    async def reserve(self, payload: StockReservationCreate, *, commit: bool = True):
        stock = await self.repo.get_stock(
            payload.variant_id, payload.location_id, for_update=True
        )
        if not stock:
            raise InventoryNotFoundError("Stock row not found")
        if stock.quantity < payload.quantity:
            raise InventoryConflictError("Insufficient available stock")

        item = None
        if payload.item_id is not None:
            if payload.quantity != 1:
                raise InventoryConflictError(
                    "Serialized item reservation quantity must be 1"
                )
            item = await self.repo.get_item(payload.item_id)
            if not item:
                raise InventoryNotFoundError("Product item not found")
            if (
                item.variant_id != payload.variant_id
                or item.location_id != payload.location_id
            ):
                raise InventoryConflictError(
                    "Reserved item does not match variant/location"
                )
            if item.status != ProductItemStatus.IN_STOCK:
                raise InventoryConflictError("Product item is not available")

        before = stock.quantity
        stock.quantity -= payload.quantity
        stock.reserved += payload.quantity
        if item is not None:
            item.status = ProductItemStatus.RESERVED

        reservation = await self.repo.create_reservation(**payload.model_dump())
        await self.repo.add_movement(
            item_id=payload.item_id,
            variant_id=payload.variant_id,
            location_id=payload.location_id,
            type=StockMovementType.RESERVE,
            quantity=-payload.quantity,
            qty_before=before,
            qty_after=stock.quantity,
            reference_type=payload.reference_type,
            reference_id=payload.reference_id,
            external_reference=payload.reference_code,
            reason=f"reserved:{payload.quantity}",
            created_by=payload.created_by,
        )
        if commit:
            await self.session.commit()
            await self.session.refresh(reservation)
        else:
            await self.session.flush()
        return reservation

    async def release_reservation(
        self, reservation_id: int, created_by: int | None = None, *, commit: bool = True
    ):
        reservation = await self.repo.get_reservation(
            reservation_id, for_update=True
        )
        if not reservation:
            raise InventoryNotFoundError("Reservation not found")
        if reservation.status != StockReservationStatus.ACTIVE:
            raise InventoryConflictError("Reservation is not active")
        stock = await self.repo.get_stock(
            reservation.variant_id, reservation.location_id, for_update=True
        )
        if not stock or stock.reserved < reservation.quantity:
            raise InventoryConflictError(
                "Stock reservation counters are inconsistent"
            )

        before = stock.quantity
        stock.quantity += reservation.quantity
        stock.reserved -= reservation.quantity
        reservation.status = StockReservationStatus.RELEASED
        if reservation.item_id is not None:
            item = await self.repo.get_item(reservation.item_id)
            if item is not None and item.status == ProductItemStatus.RESERVED:
                item.status = ProductItemStatus.IN_STOCK

        await self.repo.add_movement(
            item_id=reservation.item_id,
            variant_id=reservation.variant_id,
            location_id=reservation.location_id,
            type=StockMovementType.RELEASE,
            quantity=reservation.quantity,
            qty_before=before,
            qty_after=stock.quantity,
            reference_type=reservation.reference_type,
            reference_id=reservation.reference_id,
            external_reference=reservation.reference_code,
            reason=f"released:{reservation.quantity}",
            created_by=created_by,
        )
        if commit:
            await self.session.commit()
            await self.session.refresh(reservation)
        else:
            await self.session.flush()
        return reservation

    async def _resolve_sale_price(self, variant_id: int, channel_id: int, now: datetime):
        channel = await self.session.get(SalesChannel, channel_id)
        if channel is None or not channel.is_active:
            raise InventoryConflictError("پلتفرم فروش معتبر یا فعال نیست")
        row = await self.session.scalar(
            select(ProductChannelPrice).where(
                ProductChannelPrice.variant_id == variant_id,
                ProductChannelPrice.channel_id == channel_id,
            )
        )
        if row is not None:
            list_price = Decimal(row.list_price)
            active = row.is_active and (row.starts_at is None or now >= row.starts_at) and (row.ends_at is None or now < row.ends_at)
            sale_price = list_price
            if active:
                discount = Decimal(row.discount_value or 0)
                if row.discount_type == "percent":
                    sale_price = list_price - (list_price * discount / Decimal("100"))
                elif row.discount_type == "fixed":
                    sale_price = list_price - discount
            return quantize_money(list_price), quantize_money(max(sale_price, Decimal("0")))
        variant = await self.session.get(ProductVariant, variant_id)
        if variant is None:
            raise InventoryNotFoundError("Product variant not found")
        base = Decimal(variant.sale_price or 0)
        return quantize_money(base), quantize_money(base)

    async def outbound(self, payload: StockOutboundCreate, *, commit: bool = True, unit_list_price_override: Decimal | None = None, unit_sale_price_override: Decimal | None = None, skip_sale_accounting: bool = False):
        stock = await self.repo.get_stock(
            payload.variant_id, payload.location_id, for_update=True
        )
        if stock is None:
            raise InventoryNotFoundError("Stock row not found")

        event_at = payload.event_at or datetime.now(timezone.utc)
        item = None
        reservation = None
        if payload.item_id is None:
            serialized_item_id = await self.session.scalar(
                select(ProductItem.id).where(
                    ProductItem.variant_id == payload.variant_id,
                    ProductItem.location_id == payload.location_id,
                    ProductItem.status.in_([ProductItemStatus.IN_STOCK, ProductItemStatus.RESERVED]),
                ).limit(1)
            )
            if serialized_item_id is not None:
                raise InventoryConflictError(
                    "برای این کالا واحد سریال‌دار در این قفس وجود دارد؛ برای جلوگیری از ناسازگاری موجودی، شماره گارانتی همان واحد را انتخاب کنید"
                )
        if payload.item_id is not None:
            item = await self.repo.get_item(payload.item_id)
            if item is None:
                raise InventoryNotFoundError("Product item not found")
            if (
                item.variant_id != payload.variant_id
                or item.location_id != payload.location_id
            ):
                raise InventoryConflictError(
                    "Product item does not match variant/location"
                )

        # Fulfilled reservation: release it into available quantity first, then
        # perform a normal OUT. This preserves the existing stock semantics and
        # produces a complete append-only audit trail.
        if payload.reservation_id is not None:
            reservation = await self.repo.get_reservation(
                payload.reservation_id, for_update=True
            )
            if reservation is None:
                raise InventoryNotFoundError("Reservation not found")
            if reservation.status != StockReservationStatus.ACTIVE:
                raise InventoryConflictError("Reservation is not active")
            if (
                reservation.variant_id != payload.variant_id
                or reservation.location_id != payload.location_id
                or reservation.quantity != payload.quantity
                or reservation.item_id != payload.item_id
            ):
                raise InventoryConflictError(
                    "Outbound data does not match the reservation"
                )
            if stock.reserved < reservation.quantity:
                raise InventoryConflictError(
                    "Stock reservation counters are inconsistent"
                )
            before_release = stock.quantity
            stock.quantity += reservation.quantity
            stock.reserved -= reservation.quantity
            reservation.status = StockReservationStatus.FULFILLED
            await self.repo.add_movement(
                item_id=reservation.item_id,
                variant_id=reservation.variant_id,
                location_id=reservation.location_id,
                type=StockMovementType.RELEASE,
                quantity=reservation.quantity,
                qty_before=before_release,
                qty_after=stock.quantity,
                reference_type=reservation.reference_type,
                reference_id=reservation.reference_id,
                external_reference=reservation.reference_code,
                reason="reservation_fulfilled",
                event_at=event_at,
                created_by=payload.created_by,
            )
        elif item is not None and item.status == ProductItemStatus.RESERVED:
            raise InventoryConflictError(
                "Reserved serialized item requires reservation_id"
            )

        if item is not None and item.status not in {
            ProductItemStatus.IN_STOCK,
            ProductItemStatus.RESERVED,
        }:
            raise InventoryConflictError("Product item is not available for outbound")

        if stock.quantity < payload.quantity:
            raise InventoryConflictError("Insufficient available stock")

        before = stock.quantity
        stock.quantity -= payload.quantity
        now = event_at

        if item is not None:
            if payload.disposition == OutboundDisposition.SALE:
                item.status = ProductItemStatus.SOLD
                item.sold_at = now
                await WarrantyService(self.session).mark_outbound_sale(item, now)
            elif payload.disposition == OutboundDisposition.DAMAGE:
                item.status = ProductItemStatus.DAMAGED
            elif payload.disposition == OutboundDisposition.LOSS:
                item.status = ProductItemStatus.LOST
            elif payload.disposition == OutboundDisposition.RETURN:
                item.status = ProductItemStatus.RETURNED
            else:
                raise InventoryConflictError(
                    "Serialized item requires sale/damage/loss/return disposition"
                )
            item.moved_out_at = now
            item.location_id = None
            item.warehouse_id = None

        unit_list_price = None
        unit_sale_price = None
        discount_total = None
        line_total = None
        if payload.disposition == OutboundDisposition.SALE:
            if payload.channel_id is None:
                raise InventoryConflictError("برای فروش، انتخاب پلتفرم/کانال فروش الزامی است")
            if unit_sale_price_override is None:
                default_list_price, default_sale_price = await self._resolve_sale_price(payload.variant_id, payload.channel_id, now)
                if payload.unit_sale_price is None:
                    unit_list_price, unit_sale_price = default_list_price, default_sale_price
                else:
                    # Manual actual sale price: keep the configured list price as the
                    # audit/reference snapshot, while revenue/accounting use the exact
                    # amount actually collected. A price above list is not recorded as a
                    # negative discount.
                    unit_sale_price = max(Decimal(payload.unit_sale_price), Decimal("0"))
                    unit_list_price = default_list_price
            else:
                channel = await self.session.get(SalesChannel, payload.channel_id)
                if channel is None or not channel.is_active:
                    raise InventoryConflictError("پلتفرم فروش معتبر یا فعال نیست")
                unit_sale_price = max(Decimal(unit_sale_price_override), Decimal("0"))
                unit_list_price = Decimal(unit_list_price_override if unit_list_price_override is not None else unit_sale_price)
            qty = Decimal(payload.quantity)
            discount_total = max((unit_list_price - unit_sale_price) * qty, Decimal("0"))
            line_total = unit_sale_price * qty

        unit_cost_snapshot = Decimal(item.unit_cost_snapshot) if item is not None and item.unit_cost_snapshot is not None else None
        # Legacy units created before per-unit snapshots are frozen on first outbound.
        if unit_cost_snapshot is None:
            cost_items, catalog_cost = await resolve_catalog_cost_snapshot(self.session, payload.variant_id)
            unit_cost_snapshot = catalog_cost
            if item is not None:
                item.unit_cost_snapshot = unit_cost_snapshot
                item.unit_cost_breakdown = cost_items
        movement = await self.repo.add_movement(
            item_id=payload.item_id,
            variant_id=payload.variant_id,
            location_id=payload.location_id,
            type=StockMovementType.OUT,
            quantity=-payload.quantity,
            qty_before=before,
            qty_after=stock.quantity,
            reference_type=payload.reference_type,
            reference_id=payload.reference_id,
            reason=(
                f"{payload.disposition.value}: {payload.reason}"
                if payload.reason
                else payload.disposition.value
            ),
            channel_id=payload.channel_id,
            external_reference=payload.external_reference,
            unit_list_price=unit_list_price,
            unit_sale_price=unit_sale_price,
            discount_total=discount_total,
            line_total=line_total,
            unit_cost_snapshot=unit_cost_snapshot,
            event_at=now,
            created_by=payload.created_by,
        )

        # Sales create two accounting effects in the same DB transaction:
        # revenue recognition and COGS recognition using the frozen unit cost.
        if payload.disposition == OutboundDisposition.SALE and payload.created_by is not None and not skip_sale_accounting:
            accounting = AccountingService(self.session)
            if line_total is not None:
                await accounting.auto_post(
                    user_id=payload.created_by,
                    description=f"فروش خروج انبار {payload.external_reference or movement.id}",
                    source_type="stock_sale",
                    source_id=movement.id,
                    source_ref=payload.external_reference,
                    debit_code="1200",
                    credit_code="4100",
                    amount=Decimal(line_total),
                    cost_center_code="SALES",
                    entry_date=now.date(),
                    commit=False,
                )
            if unit_cost_snapshot is not None:
                await accounting.auto_post(
                    user_id=payload.created_by,
                    description=f"بهای تمام‌شده فروش {payload.external_reference or movement.id}",
                    source_type="stock_cogs",
                    source_id=movement.id,
                    source_ref=payload.external_reference,
                    debit_code="5100",
                    credit_code="1320",
                    amount=unit_cost_snapshot * Decimal(payload.quantity),
                    cost_center_code="FG",
                    entry_date=now.date(),
                    commit=False,
                )
        if commit:
            await self.session.commit()
            await self.session.refresh(movement)
        else:
            await self.session.flush()
        return movement

    async def outbound_batch(self, payload: StockOutboundBatchCreate):
        """Atomically outbound multiple serialized items from one variant/location.

        Every identifier is resolved and validated before the transaction is
        committed. If any unit is missing, duplicated, reserved inconsistently,
        or belongs to another location, the whole batch is rolled back by the
        request transaction.
        """
        # Acquire the stock-row lock before resolving item states. This keeps a
        # large batch serialized with the existing single-item outbound workflow
        # and prevents stale preloaded item state under concurrent requests.
        stock = await self.repo.get_stock(payload.variant_id, payload.location_id, for_update=True)
        if stock is None:
            raise InventoryNotFoundError("Stock row not found")
        event_at = payload.event_at or datetime.now(timezone.utc)

        identifiers = list(payload.identifiers)
        rows = list((await self.session.scalars(
            select(ProductItem).where(
                or_(
                    ProductItem.warranty_serial.in_(identifiers),
                    ProductItem.serial_number.in_(identifiers),
                )
            )
        )).all())

        candidates: dict[str, list[ProductItem]] = {value: [] for value in identifiers}
        for item in rows:
            if item.warranty_serial in candidates:
                candidates[item.warranty_serial].append(item)
            if item.serial_number in candidates and item not in candidates[item.serial_number]:
                candidates[item.serial_number].append(item)

        ambiguous = [value for value, matches in candidates.items() if len(matches) > 1]
        if ambiguous:
            preview = ", ".join(ambiguous[:5])
            suffix = " ..." if len(ambiguous) > 5 else ""
            raise InventoryConflictError(f"شناسه سریال/گارانتی مبهم است: {preview}{suffix}")

        by_identifier = {value: matches[0] for value, matches in candidates.items() if matches}
        missing = [value for value in identifiers if value not in by_identifier]
        if missing:
            preview = ", ".join(missing[:5])
            suffix = " ..." if len(missing) > 5 else ""
            raise InventoryNotFoundError(f"سریال/گارانتی پیدا نشد: {preview}{suffix}")

        ordered_items = [by_identifier[value] for value in identifiers]
        if len({item.id for item in ordered_items}) != len(ordered_items):
            raise InventoryConflictError(
                "یک واحد کالا بیش از یک بار با سریال داخلی/گارانتی وارد شده است"
            )

        wrong_location = [
            value for value, item in zip(identifiers, ordered_items)
            if item.variant_id != payload.variant_id or item.location_id != payload.location_id
        ]
        if wrong_location:
            preview = ", ".join(wrong_location[:5])
            suffix = " ..." if len(wrong_location) > 5 else ""
            raise InventoryConflictError(
                f"این سریال‌ها متعلق به تنوع/قفس انتخاب‌شده نیستند: {preview}{suffix}"
            )

        unavailable = [
            value for value, item in zip(identifiers, ordered_items)
            if item.status not in {ProductItemStatus.IN_STOCK, ProductItemStatus.RESERVED}
        ]
        if unavailable:
            preview = ", ".join(unavailable[:5])
            suffix = " ..." if len(unavailable) > 5 else ""
            raise InventoryConflictError(f"این واحدها قابل خروج نیستند: {preview}{suffix}")

        in_stock_count = sum(1 for item in ordered_items if item.status == ProductItemStatus.IN_STOCK)
        reserved_ids = [item.id for item in ordered_items if item.status == ProductItemStatus.RESERVED]
        if stock.quantity < in_stock_count:
            raise InventoryConflictError("موجودی قابل خروج قفس برای این سریال‌ها کافی نیست")
        if stock.reserved < len(reserved_ids):
            raise InventoryConflictError("شمارنده رزرو قفس با واحدهای سریال‌دار همخوانی ندارد")

        reservation_by_item: dict[int, int] = {}
        if reserved_ids:
            reservations = list((await self.session.scalars(
                select(StockReservation).where(
                    StockReservation.item_id.in_(reserved_ids),
                    StockReservation.status == StockReservationStatus.ACTIVE,
                )
            )).all())
            duplicates: set[int] = set()
            for reservation in reservations:
                if reservation.item_id in reservation_by_item:
                    duplicates.add(int(reservation.item_id))
                elif reservation.item_id is not None:
                    reservation_by_item[int(reservation.item_id)] = int(reservation.id)
            if duplicates:
                raise InventoryConflictError(
                    "برای بعضی واحدهای رزروشده بیش از یک رزرو فعال وجود دارد؛ ابتدا رزروها را اصلاح کنید"
                )
            missing_reservation = [item.id for item in ordered_items if item.status == ProductItemStatus.RESERVED and item.id not in reservation_by_item]
            if missing_reservation:
                raise InventoryConflictError(
                    "یک واحد با وضعیت رزرو پیدا شد اما رزرو فعال متناظر ندارد؛ ابتدا مغایرت رزرو را اصلاح کنید"
                )

        unit_list_price = None
        unit_sale_price = None
        if payload.disposition == OutboundDisposition.SALE:
            if payload.channel_id is None:
                raise InventoryConflictError("برای فروش، انتخاب پلتفرم/کانال فروش الزامی است")
            default_list_price, default_sale_price = await self._resolve_sale_price(
                payload.variant_id, payload.channel_id, event_at
            )
            if payload.unit_sale_price is None:
                unit_list_price, unit_sale_price = default_list_price, default_sale_price
            else:
                unit_sale_price = max(Decimal(payload.unit_sale_price), Decimal("0"))
                unit_list_price = default_list_price

        common = payload.model_dump(exclude={"identifiers", "created_by", "unit_sale_price"})
        common["event_at"] = event_at
        movements = []
        for item in ordered_items:
            movement = await self.outbound(
                StockOutboundCreate(
                    **common,
                    quantity=1,
                    item_id=item.id,
                    reservation_id=reservation_by_item.get(item.id),
                    created_by=payload.created_by,
                ),
                commit=False,
                unit_list_price_override=unit_list_price,
                unit_sale_price_override=unit_sale_price,
            )
            movements.append(movement)

        await self.session.commit()
        return movements

    async def create_default_location(self, payload: ProductDefaultLocationCreate):
        try:
            if payload.is_primary:
                await self.repo.clear_primary_default_location(payload.variant_id)
            obj = await self.repo.create_default_location(**payload.model_dump())
            await self.session.commit()
            await self.session.refresh(obj)
            return obj
        except IntegrityError as exc:
            await self.session.rollback()
            raise InventoryConflictError(
                "Default location already exists, priority is duplicated, or reference is invalid"
            ) from exc
