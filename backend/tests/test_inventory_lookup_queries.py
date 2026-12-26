"""Regression checks: searches are applied in SQL, not to a truncated client-side list."""
import asyncio
from sqlalchemy.dialects import postgresql
from app.modules.inventory.constants import StockMovementType
from app.modules.inventory.repository import InventoryRepository

class FakeResults:
    def all(self):
        return []

class FakeSession:
    def __init__(self):
        self.statement = None

    async def scalars(self, statement):
        self.statement = statement
        return FakeResults()


def sql(statement):
    return str(statement.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})).lower()


def test_find_physical_units_across_all_records_by_serial_and_product():
    s = FakeSession()
    asyncio.run(InventoryRepository(s).list_items(search='OVR 2026', limit=500))
    query = sql(s.statement)
    assert 'products.name' in query
    assert 'product_variants.sku' in query
    assert 'product_items.warranty_serial' in query
    assert 'product_items.serial_number' in query
    assert '%ovr%' in query and '%2026%' in query
    assert 'limit 500' in query


def test_find_outbound_history_by_order_or_serial():
    s = FakeSession()
    asyncio.run(InventoryRepository(s).list_movements(movement_type=StockMovementType.OUT, search='ORDER-X'))
    query = sql(s.statement)
    assert 'stock_movements.type' in query
    assert 'stock_movements.external_reference' in query
    assert 'product_items.warranty_serial' in query
    assert 'products.name' in query
    assert '%order-x%' in query


class FakeRows:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows


class ProductStockSession:
    def __init__(self, rows):
        self.rows = rows
        self.statement = None

    async def execute(self, statement):
        self.statement = statement
        return FakeRows(self.rows)

    async def scalar(self, statement):
        return 41


def test_product_stock_summary_groups_every_variant_by_warehouse_only():
    from app.modules.inventory.repository import InventoryRepository

    session = ProductStockSession([
        (1, 'MAIN', 'انبار مرکزی', True, 12, 2),
        (2, 'BRANCH', 'انبار شعبه', True, 3, 1),
        (3, 'OLD', 'انبار غیرفعال', False, 2, 0),
    ])
    rows = asyncio.run(InventoryRepository(session).list_product_stock_by_warehouse(41))
    query = sql(session.statement)

    assert len(rows) == 3
    assert rows[0]['quantity'] == 12
    assert rows[0]['reserved'] == 2
    assert rows[0]['available_quantity'] == 10
    assert rows[2]['available_quantity'] == 2
    assert 'product_variants.product_id = 41' in query
    assert 'group by locations.warehouse_id' in query
    assert 'warehouses.name' in query
    assert 'locations.path' not in query
    assert 'locations.name' not in query



def test_product_stock_summary_contract_exposes_warehouse_totals_not_shelves():
    from app.modules.inventory.schemas import ProductStockSummary

    summary = ProductStockSummary.model_validate({
        "product_id": 41,
        "total_quantity": 15,
        "total_reserved": 3,
        "total_available": 12,
        "warehouses": [{
            "warehouse_id": 1,
            "warehouse_code": "MAIN",
            "warehouse_name": "انبار مرکزی",
            "is_active": True,
            "quantity": 15,
            "reserved": 3,
            "available_quantity": 12,
        }],
    })

    assert summary.total_quantity == 15
    assert summary.warehouses[0].available_quantity == 12
    assert "location_id" not in summary.warehouses[0].model_dump()
    assert "shelf" not in summary.warehouses[0].model_dump()
