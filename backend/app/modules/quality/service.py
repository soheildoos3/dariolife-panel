from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.accounting.service import AccountingService
from app.modules.inventory.constants import ProductItemStatus, QCStatus, StockMovementType
from app.modules.inventory.model import ProductItem
from app.modules.catalog.model import Product, ProductVariant
from app.modules.catalog.costing import resolve_catalog_cost_snapshot
from app.modules.inventory.repository import InventoryRepository
from app.modules.quality.constants import LabelType, QCRecordResult
from app.modules.quality.repository import QualityRepository
from app.modules.quality.schemas import LabelCreate, QCBatchCreate, QCRecordCreate

MONEY = Decimal("0.01")
UNIT_COST = Decimal("0.0001")


class QualityNotFoundError(LookupError):
    pass


class QualityConflictError(ValueError):
    pass


class QualityService:
    def __init__(self, session: AsyncSession):
        self.session = session
        self.repo = QualityRepository(session)
        self.inv = InventoryRepository(session)
        self.accounting = AccountingService(session)

    async def _post_cost_transfer(
        self,
        *,
        item: ProductItem,
        p: QCRecordCreate,
        record_id: int,
        previous_status: ProductItemStatus,
    ) -> None:
        """Transfer the frozen unit cost between WIP, finished goods and abnormal loss."""
        if p.checked_by is None or item.unit_cost_snapshot is None:
            return
        amount = Decimal(item.unit_cost_snapshot).quantize(MONEY, rounding=ROUND_HALF_UP)
        if amount <= 0:
            return
        source_ref = f"ITEM-{item.id}"

        if p.result == QCRecordResult.PASSED and previous_status != ProductItemStatus.IN_STOCK:
            await self.accounting.auto_post(
                user_id=p.checked_by,
                description=f"تأیید QC و انتقال واحد {item.id} به کالای ساخته‌شده",
                source_type="qc_pass",
                source_id=record_id,
                source_ref=source_ref,
                debit_code="1320",
                credit_code="1310",
                amount=amount,
                cost_center_code="FG",
                commit=False,
            )
            return

        if p.result != QCRecordResult.FAILED:
            return

        if p.failure_action == "rework":
            if previous_status == ProductItemStatus.IN_STOCK:
                await self.accounting.auto_post(
                    user_id=p.checked_by,
                    description=f"برگشت واحد {item.id} از محصول ساخته‌شده به دوباره‌کاری",
                    source_type="qc_rework",
                    source_id=record_id,
                    source_ref=source_ref,
                    debit_code="1310",
                    credit_code="1320",
                    amount=amount,
                    cost_center_code="PROD",
                    commit=False,
                )
            return

        if p.waste_class == "normal":
            # Normal loss must remain in production cost. If the item had already been
            # capitalised as FG, return that cost to WIP so the replacement/good units
            # absorb it. Pending-QC normal scrap needs no journal because it is already WIP.
            if previous_status == ProductItemStatus.IN_STOCK:
                await self.accounting.auto_post(
                    user_id=p.checked_by,
                    description=f"بازگشت بهای ضایعات عادی واحد {item.id} به جریان ساخت",
                    source_type="qc_normal_scrap",
                    source_id=record_id,
                    source_ref=source_ref,
                    debit_code="1310",
                    credit_code="1320",
                    amount=amount,
                    cost_center_code="PROD",
                    commit=False,
                )
            return

        # Abnormal loss is expensed separately instead of being carried as finished-stock cost.
        source_account = "1320" if previous_status == ProductItemStatus.IN_STOCK else "1310"
        await self.accounting.auto_post(
            user_id=p.checked_by,
            description=f"ضایعات غیرعادی واحد {item.id}",
            source_type="qc_abnormal_scrap",
            source_id=record_id,
            source_ref=source_ref,
            debit_code="5200",
            credit_code=source_account,
            amount=amount,
            cost_center_code="PROD",
            commit=False,
        )

    async def record_qc(self, p: QCRecordCreate, *, commit: bool = True):
        # All QC readers/writers lock the physical unit before inspecting its state.
        # Prevents two concurrent requests from each incrementing stock for one unit.
        item = await self.session.scalar(select(ProductItem).where(ProductItem.id == p.item_id).with_for_update())
        if not item:
            raise QualityNotFoundError("Product item not found")
        if item.status not in {ProductItemStatus.PENDING_QC, ProductItemStatus.IN_STOCK}:
            raise QualityConflictError("QC is only allowed for pending-QC or in-stock items")

        now = datetime.now(timezone.utc)
        event_at = p.event_at or item.received_at or now
        previous_status = item.status

        # Compatibility fallback for legacy units imported/created before the
        # receiving-time cost snapshot existed. New units are already frozen at
        # creation, so a later catalog edit cannot alter their valuation.
        if previous_status != ProductItemStatus.IN_STOCK and item.unit_cost_snapshot is None:
            cost_items, catalog_cost = await resolve_catalog_cost_snapshot(self.session, item.variant_id)
            item.unit_cost_snapshot = catalog_cost
            item.unit_cost_breakdown = cost_items

        record = await self.repo.create_qc_record(**p.model_dump(exclude={"event_at"}), checked_at=now)
        item.qc_checked_by = p.checked_by
        item.qc_checked_at = now
        item.qc_notes = p.notes
        delta = 0
        movement_type = StockMovementType.QC_FAIL

        if p.result == QCRecordResult.PASSED:
            item.qc_status = QCStatus.PASSED
            movement_type = StockMovementType.QC_PASS
            if item.location_id is not None and item.warehouse_id is not None:
                if previous_status != ProductItemStatus.IN_STOCK:
                    delta = 1
                item.status = ProductItemStatus.IN_STOCK
                if item.received_at is None:
                    item.received_at = event_at
        else:
            item.qc_status = QCStatus.FAILED
            if previous_status == ProductItemStatus.IN_STOCK:
                delta = -1
            item.status = ProductItemStatus.DAMAGED if p.failure_action == "scrap" else ProductItemStatus.PENDING_QC

        before = after = 0
        if item.location_id is not None and delta != 0:
            stock = await self.inv.get_stock(item.variant_id, item.location_id, for_update=True)
            if stock is None:
                stock = await self.inv.create_stock(item.variant_id, item.location_id)
            before = stock.quantity
            after = before + delta
            if after < 0:
                raise QualityConflictError("QC result would create invalid stock counters")
            stock.quantity = after
        elif item.location_id is not None:
            stock = await self.inv.get_stock(item.variant_id, item.location_id, for_update=True)
            if stock is not None:
                before = after = stock.quantity

        await self.inv.add_movement(
            item_id=item.id,
            variant_id=item.variant_id,
            location_id=item.location_id,
            type=movement_type,
            quantity=delta,
            qty_before=before,
            qty_after=after,
            reference_type="qc",
            reference_id=record.id,
            reason=p.notes,
            unit_cost_snapshot=item.unit_cost_snapshot,
            event_at=event_at,
            created_by=p.checked_by,
        )

        await self._post_cost_transfer(
            item=item,
            p=p,
            record_id=record.id,
            previous_status=previous_status,
        )
        # A reworked or normally scrapped finished unit returns its cost to WIP; the old
        # unit snapshot must not be reused as the next warehouse-entry cost.
        if (
            p.result == QCRecordResult.FAILED
            and previous_status == ProductItemStatus.IN_STOCK
            and (p.failure_action == "rework" or p.waste_class == "normal")
        ):
            item.unit_cost_snapshot = None

        await self.accounting.log_audit(
            user_id=p.checked_by,
            action="qc.record",
            entity_type="product_item",
            entity_id=item.id,
            source_ref=item.warranty_serial,
            after_data={
                "result": p.result.value,
                "failure_action": p.failure_action,
                "waste_class": p.waste_class,
                "unit_cost_snapshot": str(item.unit_cost_snapshot) if item.unit_cost_snapshot is not None else None,
            },
        )
        if commit:
            await self.session.commit()
            await self.session.refresh(record)
        else:
            await self.session.flush()
        return record

    async def pending_qc_groups(self) -> list[dict]:
        count_rows = (await self.session.execute(
            select(ProductItem.variant_id, func.count(ProductItem.id))
            .where(
                ProductItem.status == ProductItemStatus.PENDING_QC,
                ProductItem.qc_status != QCStatus.PASSED,
                ProductItem.moved_out_at.is_(None),
            )
            .group_by(ProductItem.variant_id)
        )).all()
        if not count_rows:
            return []

        counts = {int(variant_id): int(count) for variant_id, count in count_rows}
        rows = (await self.session.execute(
            select(ProductVariant, Product)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(ProductVariant.id.in_(list(counts)))
        )).all()

        result: list[dict] = []
        for variant, product in rows:
            canonical_values = [
                link.attribute_value.value.strip()
                for link in variant.attribute_values
                if link.attribute_value is not None and link.attribute_value.value.strip()
            ]
            attrs = variant.attributes or {}
            cached_values = [str(value).strip() for value in attrs.values() if value not in (None, "")]
            values = canonical_values or cached_values
            variant_name = " / ".join(values) or variant.sku or "تنوع پایه"
            result.append({
                "variant_id": int(variant.id),
                "product_id": int(product.id),
                "product_name": product.name,
                "variant_name": variant_name,
                "sku": variant.sku,
                "pending_count": counts.get(int(variant.id), 0),
            })

        result.sort(key=lambda row: (row["product_name"], row["variant_name"], row["variant_id"]))
        return result

    async def record_qc_batch(self, p: QCBatchCreate) -> dict:
        items = list((await self.session.execute(
            select(ProductItem)
            .where(
                ProductItem.variant_id == p.variant_id,
                ProductItem.status == ProductItemStatus.PENDING_QC,
                ProductItem.qc_status != QCStatus.PASSED,
                ProductItem.moved_out_at.is_(None),
            )
            .order_by(ProductItem.created_at.asc(), ProductItem.id.asc())
            .limit(p.quantity)
            .with_for_update(skip_locked=True)
        )).scalars().all())

        if len(items) != p.quantity:
            raise QualityConflictError(
                f"فقط {len(items)} واحد آماده کنترل کیفیت برای این تنوع وجود دارد؛ تعداد درخواستی {p.quantity} است"
            )

        passed_count = p.quantity - p.failed_quantity
        passed_items = items[:passed_count]
        failed_items = items[passed_count:]

        try:
            for item in passed_items:
                await self.record_qc(
                    QCRecordCreate(
                        item_id=item.id,
                        result=QCRecordResult.PASSED,
                        checked_by=p.checked_by,
                        notes=p.notes,
                        event_at=p.event_at,
                    ),
                    commit=False,
                )

            for item in failed_items:
                await self.record_qc(
                    QCRecordCreate(
                        item_id=item.id,
                        result=QCRecordResult.FAILED,
                        checked_by=p.checked_by,
                        defect_type=p.defect_type,
                        defect_severity=p.defect_severity,
                        failure_action=p.failure_action,
                        waste_class=p.waste_class,
                        notes=p.notes,
                        event_at=p.event_at,
                    ),
                    commit=False,
                )

            await self.session.commit()
        except Exception:
            await self.session.rollback()
            raise

        return {
            "item_ids": [item.id for item in items],
            "passed_item_ids": [item.id for item in passed_items],
            "failed_item_ids": [item.id for item in failed_items],
            "count": len(items),
            "passed_count": len(passed_items),
            "failed_count": len(failed_items),
        }

    async def log_label(self, p: LabelCreate):
        item = await self.inv.get_item(p.item_id)
        if not item:
            raise QualityNotFoundError("Product item not found")
        # QR labels are intentionally printable before QC so they can be attached
        # to newly produced units and scanned by the QC operator.
        label = await self.repo.create_label(**p.model_dump())
        if p.label_type == LabelType.QC:
            item.qc_label_printed = True
        elif p.label_type == LabelType.WARRANTY:
            item.warranty_label_printed = True
        await self.session.commit()
        await self.session.refresh(label)
        return label
