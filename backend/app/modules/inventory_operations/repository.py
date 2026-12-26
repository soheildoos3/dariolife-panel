from sqlalchemy import func, or_, select
from sqlalchemy.orm import aliased
from sqlalchemy.ext.asyncio import AsyncSession
from app.modules.inventory_operations.model import (
    StockTransfer,
    StockAdjustment,
    CycleCount,
    CycleCountLine,
    StockOpening,
)
from app.modules.inventory.model import ProductItem
from app.modules.catalog.model import Product, ProductVariant
from app.modules.warehouse.model import Location


class InventoryOperationsRepository:

    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_transfer(self, id: int, for_update=False):
        q = select(StockTransfer).where(StockTransfer.id == id)
        if for_update:
            q = q.with_for_update()
        return await self.session.scalar(q)

    async def list_transfers(self, *, offset: int = 0, limit: int = 40):
        return list(
            (
                await self.session.scalars(
                    select(StockTransfer).order_by(StockTransfer.id.desc()).offset(offset).limit(limit)
                )
            ).all()
        )

    async def create_transfer(self, **data):
        o = StockTransfer(**data)
        self.session.add(o)
        await self.session.flush()
        return o


    async def get_transfer_reservation(self, transfer_id: int, *, for_update: bool = False):
        from app.modules.inventory.model import StockReservation

        q = select(StockReservation).where(
            StockReservation.reference_type == "stock_transfer",
            StockReservation.reference_id == transfer_id,
        ).order_by(StockReservation.id.desc())
        if for_update:
            q = q.with_for_update()
        return await self.session.scalar(q)

    async def list_transfers_page(self, *, offset: int = 0, limit: int = 40,
                                  search: str | None = None, status=None):
        source = aliased(Location)
        destination = aliased(Location)
        base = (
            select(StockTransfer.id)
            .outerjoin(ProductVariant, ProductVariant.id == StockTransfer.variant_id)
            .outerjoin(Product, Product.id == ProductVariant.product_id)
            .outerjoin(ProductItem, ProductItem.id == StockTransfer.item_id)
            .join(source, source.id == StockTransfer.from_location_id)
            .join(destination, destination.id == StockTransfer.to_location_id)
        )
        if status is not None:
            base = base.where(StockTransfer.status == status)
        text = (search or "").strip()
        if text:
            for term in text.split():
                pattern = f"%{term}%"
                base = base.where(or_(
                    StockTransfer.transfer_number.ilike(pattern),
                    StockTransfer.request_token.ilike(pattern),
                    StockTransfer.notes.ilike(pattern),
                    Product.name.ilike(pattern),
                    Product.sku.ilike(pattern),
                    ProductVariant.sku.ilike(pattern),
                    ProductItem.serial_number.ilike(pattern),
                    ProductItem.warranty_serial.ilike(pattern),
                    source.name.ilike(pattern), source.code.ilike(pattern), source.path.ilike(pattern),
                    destination.name.ilike(pattern), destination.code.ilike(pattern), destination.path.ilike(pattern),
                ))
        total = int(await self.session.scalar(
            select(func.count()).select_from(base.distinct().subquery())
        ) or 0)

        rows_query = (
            select(StockTransfer, ProductItem.serial_number, ProductItem.warranty_serial)
            .outerjoin(ProductItem, ProductItem.id == StockTransfer.item_id)
            .where(StockTransfer.id.in_(base))
            .order_by(StockTransfer.id.desc())
            .offset(offset).limit(limit)
        )
        rows = (await self.session.execute(rows_query)).all()
        return rows, total

    async def create_adjustment(self, **data):
        o = StockAdjustment(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def list_adjustments(self, *, offset: int = 0, limit: int = 500):
        q = select(StockAdjustment).order_by(StockAdjustment.created_at.desc(), StockAdjustment.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def create_cycle_count(self, **data):
        o = CycleCount(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def list_cycle_counts(self, *, offset: int = 0, limit: int = 500):
        q = select(CycleCount).order_by(CycleCount.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def get_cycle_count(self, id: int, for_update=False):
        q = select(CycleCount).where(CycleCount.id == id)
        if for_update:
            q = q.with_for_update()
        return await self.session.scalar(q)

    async def create_cycle_line(self, **data):
        o = CycleCountLine(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def list_cycle_lines(self, cycle_count_id: int):
        return list(
            (
                await self.session.scalars(
                    select(CycleCountLine)
                    .where(CycleCountLine.cycle_count_id == cycle_count_id)
                    .order_by(CycleCountLine.id)
                )
            ).all()
        )

    async def create_opening(self, **data):
        o = StockOpening(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def list_openings(self, *, offset: int = 0, limit: int = 500):
        q = select(StockOpening).order_by(StockOpening.recorded_at.desc(), StockOpening.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def opening_exists(self, variant_id: int, location_id: int) -> bool:
        q = select(StockOpening.id).where(StockOpening.variant_id == variant_id, StockOpening.location_id == location_id).limit(1)
        return (await self.session.scalar(q)) is not None
