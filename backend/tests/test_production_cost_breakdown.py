from decimal import Decimal

import pytest

from app.modules.catalog.costing import normalize_cost_items, resolve_catalog_cost_snapshot
from app.modules.catalog.schemas import ProductionCostComponentInput


def test_normalize_cost_items_calculates_per_unit_total_and_preserves_rows():
    rows, total = normalize_cost_items([
        ProductionCostComponentInput(name="پارچه", quantity="0.75", unit="متر", unit_price="120000"),
        ProductionCostComponentInput(name="نخ", quantity="0.02", unit="کیلوگرم", unit_price="300000"),
    ])

    assert total == Decimal("96000.00")
    assert len(rows) == 2
    assert rows[0]["name"] == "پارچه"
    assert Decimal(rows[0]["total"]) == Decimal("90000.00")
    assert Decimal(rows[1]["total"]) == Decimal("6000.00")
    assert rows[0]["id"]


def test_empty_cost_rows_are_a_valid_zero_cost():
    rows, total = normalize_cost_items([])
    assert rows == []
    assert total == Decimal("0.00")


def test_blank_cost_row_is_rejected():
    with pytest.raises(ValueError, match="نام هر ردیف هزینه"):
        normalize_cost_items([{"name": "  ", "quantity": 1, "unit": "عدد", "unit_price": 0}])


class _FakeResult:
    def __init__(self, row):
        self._row = row

    def first(self):
        return self._row


class _FakeSession:
    def __init__(self, row):
        self.row = row

    async def execute(self, _statement):
        return _FakeResult(self.row)


@pytest.mark.asyncio
async def test_variant_cost_override_is_frozen_in_preference_to_product_default():
    session = _FakeSession((
        [{"id": "v1", "name": "پارچه", "quantity": "1", "unit": "متر", "unit_price": "500", "total": "500"}],
        Decimal("500"),
        [{"id": "p1", "name": "پارچه", "quantity": "1", "unit": "متر", "unit_price": "300", "total": "300"}],
        Decimal("300"),
    ))

    rows, total = await resolve_catalog_cost_snapshot(session, 7)
    assert total == Decimal("500.00")
    assert rows[0]["id"] == "v1"


@pytest.mark.asyncio
async def test_variant_without_override_inherits_product_cost():
    session = _FakeSession((
        None,
        None,
        [{"id": "p1", "name": "نخ", "quantity": "0.5", "unit": "کیلو", "unit_price": "200", "total": "100"}],
        Decimal("100"),
    ))

    rows, total = await resolve_catalog_cost_snapshot(session, 9)
    assert total == Decimal("100.00")
    assert rows[0]["name"] == "نخ"

@pytest.mark.asyncio
async def test_new_physical_item_receives_cost_snapshot_at_creation(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    import app.modules.inventory.service as inventory_service_module
    from app.modules.inventory.schemas import ProductItemCreate
    from app.modules.inventory.service import InventoryService

    catalog_rows = ([
        {"id": "c1", "name": "پارچه", "quantity": "2", "unit": "متر", "unit_price": "150", "total": "300"},
    ], Decimal("300"), [], Decimal("0"))
    session = SimpleNamespace(
        execute=AsyncMock(return_value=_FakeResult(catalog_rows)),
        commit=AsyncMock(), rollback=AsyncMock(), refresh=AsyncMock(),
    )
    service = InventoryService(session)
    saved_item = SimpleNamespace(id=12)
    service.repo.create_item = AsyncMock(return_value=saved_item)
    monkeypatch.setattr(inventory_service_module, "generate_warranty_serial", AsyncMock(return_value="DARIO-QR-12"))
    monkeypatch.setattr(inventory_service_module.WarrantyService, "ensure_for_item", AsyncMock())

    await service.create_item(ProductItemCreate(variant_id=5, serial_number="M-12"))

    saved = service.repo.create_item.await_args.kwargs
    assert saved["unit_cost_snapshot"] == Decimal("300.00")
    assert saved["unit_cost_breakdown"][0]["name"] == "پارچه"
    assert saved["unit_cost_breakdown"][0]["total"] == "300.00"


@pytest.mark.asyncio
async def test_physical_item_cost_can_be_overridden_without_changing_catalog(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    import app.modules.inventory.service as inventory_service_module
    from app.modules.inventory.schemas import ProductItemCreate
    from app.modules.inventory.service import InventoryService

    session = SimpleNamespace(execute=AsyncMock(), commit=AsyncMock(), rollback=AsyncMock(), refresh=AsyncMock())
    service = InventoryService(session)
    service.repo.create_item = AsyncMock(return_value=SimpleNamespace(id=13))
    monkeypatch.setattr(inventory_service_module, "generate_warranty_serial", AsyncMock(return_value="DARIO-QR-13"))
    monkeypatch.setattr(inventory_service_module.WarrantyService, "ensure_for_item", AsyncMock())

    await service.create_item(ProductItemCreate(
        variant_id=5,
        unit_cost_breakdown=[
            ProductionCostComponentInput(name="دوخت", quantity="1", unit="عدد", unit_price="725"),
            ProductionCostComponentInput(name="بسته‌بندی", quantity="1", unit="عدد", unit_price="25"),
        ],
    ))

    saved = service.repo.create_item.await_args.kwargs
    assert saved["unit_cost_snapshot"] == Decimal("750.00")
    assert [row["name"] for row in saved["unit_cost_breakdown"]] == ["دوخت", "بسته‌بندی"]
    assert session.execute.await_count == 0  # explicit per-unit override does not read or alter catalog costs

@pytest.mark.asyncio
async def test_catalog_product_saves_breakdown_and_calculated_total():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.modules.catalog.schemas import ProductCreate
    from app.modules.catalog.service import CatalogService

    session = SimpleNamespace(commit=AsyncMock(), refresh=AsyncMock())
    service = CatalogService(session)
    product = SimpleNamespace(id=31, product_type="variable")
    service.repo.create_product = AsyncMock(return_value=product)

    await service.create_product(ProductCreate(
        name="محصول آزمایشی",
        product_type="variable",
        production_cost_items=[
            ProductionCostComponentInput(name="پارچه", quantity="2", unit="متر", unit_price="100"),
            ProductionCostComponentInput(name="نخ", quantity="0.5", unit="متر", unit_price="20"),
        ],
    ))

    saved = service.repo.create_product.await_args.kwargs
    assert saved["production_cost"] == Decimal("210.00")
    assert len(saved["production_cost_items"]) == 2
    assert saved["production_cost_items"][0]["name"] == "پارچه"
