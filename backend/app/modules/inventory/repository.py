from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from app.modules.inventory.model import ProductDefaultLocation, ProductItem, Stock, StockMovement, StockReservation
from app.modules.catalog.model import Product, ProductVariant
from app.modules.warehouse.model import Location, Warehouse

class InventoryRepository:

    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_item(self, id: int):
        return await self.session.get(ProductItem, id)

    async def get_item_by_serial(self, serial: str):
        return await self.session.scalar(select(ProductItem).where(ProductItem.serial_number == serial))

    async def list_items(self, variant_id: int | None=None, offset: int=0, limit: int=100, search: str | None = None):
        q = select(ProductItem)
        if variant_id is not None:
            q = q.where(ProductItem.variant_id == variant_id)
        if search and search.strip():
            q = q.join(ProductVariant, ProductItem.variant_id == ProductVariant.id).join(Product, ProductVariant.product_id == Product.id)
            for term in search.strip().split():
                pattern = f"%{term}%"
                q = q.where(or_(
                    Product.name.ilike(pattern), Product.sku.ilike(pattern), ProductVariant.sku.ilike(pattern),
                    ProductItem.warranty_serial.ilike(pattern), ProductItem.serial_number.ilike(pattern),
                ))
        q = q.order_by(ProductItem.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def create_item(self, **data):
        o = ProductItem(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def get_stock(self, variant_id: int, location_id: int, *, for_update=False):
        q = select(Stock).where(Stock.variant_id == variant_id, Stock.location_id == location_id)
        if for_update:
            q = q.with_for_update()
        return await self.session.scalar(q)

    async def list_stock(self, variant_id: int | None=None):
        q = select(Stock).order_by(Stock.variant_id, Stock.location_id)
        if variant_id is not None:
            q = q.where(Stock.variant_id == variant_id)
        return list((await self.session.scalars(q)).all())

    async def list_product_stock_by_warehouse(self, product_id: int):
        """Aggregate every product variant into warehouse totals; never expose shelf/location detail."""
        stock_by_warehouse = (
            select(
                Location.warehouse_id.label("warehouse_id"),
                func.coalesce(func.sum(Stock.quantity), 0).label("quantity"),
                func.coalesce(func.sum(Stock.reserved), 0).label("reserved"),
            )
            .select_from(Stock)
            .join(Location, Location.id == Stock.location_id)
            .join(ProductVariant, ProductVariant.id == Stock.variant_id)
            .where(ProductVariant.product_id == product_id)
            .group_by(Location.warehouse_id)
            .subquery()
        )
        statement = (
            select(
                Warehouse.id,
                Warehouse.code,
                Warehouse.name,
                Warehouse.is_active,
                func.coalesce(stock_by_warehouse.c.quantity, 0),
                func.coalesce(stock_by_warehouse.c.reserved, 0),
            )
            .outerjoin(stock_by_warehouse, stock_by_warehouse.c.warehouse_id == Warehouse.id)
            .where(
                or_(
                    Warehouse.is_active.is_(True),
                    stock_by_warehouse.c.quantity > 0,
                    stock_by_warehouse.c.reserved > 0,
                )
            )
            .order_by(Warehouse.is_active.desc(), Warehouse.name, Warehouse.id)
        )
        rows = (await self.session.execute(statement)).all()
        result = []
        for warehouse_id, code, name, is_active, quantity, reserved in rows:
            quantity = int(quantity or 0)
            reserved = int(reserved or 0)
            result.append({
                "warehouse_id": int(warehouse_id),
                "warehouse_code": code,
                "warehouse_name": name,
                "is_active": bool(is_active),
                "quantity": quantity,
                "reserved": reserved,
                "available_quantity": max(0, quantity - reserved),
            })
        return result

    async def create_stock(self, variant_id: int, location_id: int):
        o = Stock(variant_id=variant_id, location_id=location_id, quantity=0, reserved=0)
        self.session.add(o)
        await self.session.flush()
        return o

    async def add_movement(self, **data):
        o = StockMovement(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def create_reservation(self, **data):
        o = StockReservation(**data)
        self.session.add(o)
        await self.session.flush()
        return o

    async def get_reservation(self, id: int, *, for_update=False):
        q = select(StockReservation).where(StockReservation.id == id)
        if for_update:
            q = q.with_for_update()
        return await self.session.scalar(q)

    async def list_reservations(self, *, variant_id: int | None = None, offset: int = 0, limit: int = 500):
        q = select(StockReservation).order_by(StockReservation.id.desc())
        if variant_id is not None:
            q = q.where(StockReservation.variant_id == variant_id)
        q = q.offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def list_default_locations(self, *, variant_id: int | None = None, offset: int = 0, limit: int = 1000):
        q = select(ProductDefaultLocation).order_by(ProductDefaultLocation.variant_id, ProductDefaultLocation.priority, ProductDefaultLocation.id)
        if variant_id is not None:
            q = q.where(ProductDefaultLocation.variant_id == variant_id)
        q = q.offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())


    async def list_movements(self, *, movement_type=None, variant_id: int | None = None, offset: int = 0, limit: int = 500, search: str | None = None):
        q = select(StockMovement)
        if movement_type is not None:
            q = q.where(StockMovement.type == movement_type)
        if variant_id is not None:
            q = q.where(StockMovement.variant_id == variant_id)
        if search and search.strip():
            q = (q.join(ProductVariant, StockMovement.variant_id == ProductVariant.id)
                  .join(Product, ProductVariant.product_id == Product.id)
                  .outerjoin(ProductItem, StockMovement.item_id == ProductItem.id))
            for term in search.strip().split():
                pattern = f"%{term}%"
                q = q.where(or_(
                    Product.name.ilike(pattern), Product.sku.ilike(pattern), ProductVariant.sku.ilike(pattern),
                    ProductItem.warranty_serial.ilike(pattern), ProductItem.serial_number.ilike(pattern),
                    StockMovement.external_reference.ilike(pattern),
                ))
        q = q.order_by(StockMovement.created_at.desc(), StockMovement.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(q)).all())

    async def clear_primary_default_location(self, variant_id: int) -> None:
        await self.session.execute(
            update(ProductDefaultLocation)
            .where(ProductDefaultLocation.variant_id == variant_id, ProductDefaultLocation.is_primary.is_(True))
            .values(is_primary=False)
        )

    async def create_default_location(self, **data):
        o = ProductDefaultLocation(**data)
        self.session.add(o)
        await self.session.flush()
        return o
