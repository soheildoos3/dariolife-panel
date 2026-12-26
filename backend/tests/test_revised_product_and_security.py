"""Pure tests for base-product contracts, money and physical-label activation."""
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import ValidationError

from app.modules.catalog.model import Product
from app.modules.catalog.schemas import ProductCreate, ProductUpdate, ProductVariantCreate, ProductVariantUpdate
from app.modules.catalog.service import CatalogService
from app.core.money import quantize_money
from app.modules.quality.printing import PrintLayout, batch_label_page
from app.modules.warranty.activation import activation_code, validate_activation_code


def test_new_products_are_simple_without_user_variants():
    p = ProductCreate(name="A basic catalog item", sku="BASE-1", base_sale_price="123.45")
    assert p.product_type == "simple"
    assert p.base_sale_price == Decimal("123.45")


def test_variable_product_can_be_created_without_a_fixed_base_price():
    p = ProductCreate(name="A variable item", product_type="variable")
    assert p.product_type == "variable"
    with pytest.raises(ValidationError):
        ProductCreate(name="Invalid", product_type="other")


def test_product_and_variant_costs_use_base_plus_optional_override():
    product = ProductCreate(name="Costed product", production_cost="125.50")
    assert product.production_cost == Decimal("125.50")

    inherited = ProductVariantCreate(product_id=7)
    assert inherited.production_cost is None

    override = ProductVariantUpdate(production_cost="87.25")
    assert override.production_cost == Decimal("87.25")

    clear_override = ProductVariantUpdate.model_validate({"production_cost": None})
    assert "production_cost" in clear_override.model_dump(exclude_unset=True)
    assert clear_override.production_cost is None

    with pytest.raises(ValidationError):
        ProductUpdate(production_cost=Decimal("-0.01"))


def test_price_validation_and_money_rounding():
    with pytest.raises(ValidationError):
        ProductUpdate(base_sale_price=Decimal("-1.00"))
    assert quantize_money(Decimal("19.995")) == Decimal("20.00")
    assert quantize_money(Decimal("0.004")) == Decimal("0.00")


def test_activation_proof_is_stable_and_serial_specific():
    first = activation_code("20261107-000001")
    assert len(first) == 16
    assert first == activation_code("20261107-000001")
    assert first != activation_code("20261107-000002")
    assert validate_activation_code("20261107-000001", first.lower())
    assert not validate_activation_code("20261107-000002", first)


def test_label_can_include_physical_activation_proof():
    html = batch_label_page(
        [("S-001", "https://example.org/warranty/S-001", "ACTIVATE1234567")],
        PrintLayout(columns=1),
    )
    assert "ACTIVATE1234567" in html
    assert "S-001" in html


@pytest.mark.asyncio
async def test_variant_cost_can_be_set_or_cleared_to_inherit_product_base():
    variant = type("Variant", (), {"id": 9, "is_default": False})()
    session = MagicMock()
    session.commit = AsyncMock()
    service = CatalogService(session)
    service.repo.get_variant = AsyncMock(return_value=variant)
    service.repo.update = AsyncMock(return_value=variant)

    await service.update_variant(9, ProductVariantUpdate(production_cost=Decimal("87.25")))
    update_kwargs = service.repo.update.await_args.kwargs
    assert update_kwargs["production_cost"] == Decimal("87.25")
    assert update_kwargs["production_cost_items"][0]["name"] == "هزینه تولید ثبت‌شده"
    assert Decimal(update_kwargs["production_cost_items"][0]["total"]) == Decimal("87.25")

    service.repo.update.reset_mock()
    await service.update_variant(9, ProductVariantUpdate.model_validate({"production_cost": None}))
    update_kwargs = service.repo.update.await_args.kwargs
    assert update_kwargs["production_cost"] is None
    assert update_kwargs["production_cost_items"] is None
    assert session.commit.await_count == 2


@pytest.mark.asyncio
async def test_simple_product_creates_one_internal_variant():
    session = MagicMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()
    service = CatalogService(session)
    service.repo.create_product = AsyncMock(return_value=Product(
        id=12, name="Simple product", product_type="simple", sku="S-1", base_sale_price=Decimal("25.00")
    ))
    service.repo.create_variant = AsyncMock()
    await service.create_product(ProductCreate(name="Simple product", sku="S-1", base_sale_price=Decimal("25.00")))
    service.repo.create_variant.assert_awaited_once()
    kwargs = service.repo.create_variant.await_args.kwargs
    assert kwargs["product_id"] == 12
    assert kwargs["is_default"] is True
    assert kwargs["sale_price"] == Decimal("25.00")


@pytest.mark.asyncio
async def test_variable_product_does_not_create_phantom_default_variant():
    session = MagicMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()
    service = CatalogService(session)
    service.repo.create_product = AsyncMock(return_value=Product(id=13, name="Variable product", product_type="variable"))
    service.repo.create_variant = AsyncMock()
    await service.create_product(ProductCreate(name="Variable product", product_type="variable"))
    service.repo.create_variant.assert_not_awaited()
