from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.exc import IntegrityError

# Register User before SQLAlchemy configures the complete model registry.
from app.modules.user.model import User  # noqa: F401
from app.modules.catalog.schemas import ProductUpdate
from app.modules.catalog.service import CatalogConflictError, CatalogService


def make_product(**overrides):
    values = dict(
        id=41,
        deleted_at=None,
        product_type="simple",
        sku="SKU-41",
        base_sale_price=Decimal("100.00"),
        default_warranty_type="store",
        default_warranty_provider=None,
        warranty_months=12,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.mark.asyncio
async def test_edit_repairs_simple_product_missing_base_variant():
    product = make_product()
    session = MagicMock()
    session.scalar = AsyncMock(return_value=product)
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()
    service = CatalogService(session)
    service.repo.list_variants = AsyncMock(return_value=[])
    service.repo.create_variant = AsyncMock(return_value=SimpleNamespace())
    service.repo.update = AsyncMock(return_value=product)

    await service.update_product(41, ProductUpdate(name="نام اصلاح‌شده"))

    service.repo.create_variant.assert_awaited_once()
    created = service.repo.create_variant.await_args.kwargs
    assert created["product_id"] == 41
    assert created["is_default"] is True
    assert created["sale_price"] == Decimal("100.00")
    service.repo.update.assert_awaited_once()
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_edit_promotes_single_attribute_free_legacy_variant():
    product = make_product()
    variant = SimpleNamespace(
        id=99,
        is_default=False,
        attributes={},
        attribute_values=[],
        sale_price=Decimal("50.00"),
        sku="OLD-SKU",
    )
    session = MagicMock()
    session.scalar = AsyncMock(return_value=product)
    session.commit = AsyncMock()
    session.refresh = AsyncMock()
    service = CatalogService(session)
    service.repo.list_variants = AsyncMock(return_value=[variant])
    service.repo.create_variant = AsyncMock()
    service.repo.update = AsyncMock(return_value=product)

    await service.update_product(41, ProductUpdate(name="نام اصلاح‌شده"))

    assert variant.is_default is True
    assert variant.sale_price == Decimal("100.00")
    assert variant.sku == "SKU-41"
    service.repo.create_variant.assert_not_called()
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_update_catches_integrity_error_from_variant_creation():
    product = make_product()
    session = MagicMock()
    session.scalar = AsyncMock(return_value=product)
    session.rollback = AsyncMock()
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    service = CatalogService(session)
    service.repo.list_variants = AsyncMock(return_value=[])
    service.repo.create_variant = AsyncMock(side_effect=IntegrityError("insert", {}, Exception("duplicate")))

    with pytest.raises(CatalogConflictError, match="SKU"):
        await service.update_product(41, ProductUpdate(name="نام اصلاح‌شده"))

    session.rollback.assert_awaited_once()
