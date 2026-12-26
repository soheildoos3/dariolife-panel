"""Regression tests for per-unit warranty classification."""
import asyncio
from types import SimpleNamespace

import pytest

from app.modules.inventory.schemas import ProductItemBatchCreate, ProductItemCreate
from app.modules.warranty.service import WarrantyConflictError, WarrantyService


def test_item_creation_accepts_store_default_and_company_warranty():
    store = ProductItemCreate(variant_id=1)
    company = ProductItemCreate(
        variant_id=1,
        warranty_type="company",
        warranty_provider="شرکت گارانتی نمونه",
        warranty_months=18,
    )
    assert store.warranty_type is None
    assert company.warranty_provider == "شرکت گارانتی نمونه"
    assert company.warranty_months == 18


def test_company_warranty_requires_provider():
    with pytest.raises(ValueError):
        ProductItemCreate(variant_id=1, warranty_type="company")


def test_no_warranty_rejects_duration_and_batch_keeps_qr_item_count():
    with pytest.raises(ValueError):
        ProductItemCreate(variant_id=1, warranty_type="none", warranty_months=12)
    payload = ProductItemBatchCreate(variant_id=3, count=4, warranty_type="none")
    assert payload.count == 4
    assert payload.warranty_type == "none"


def test_no_warranty_record_stays_not_applicable_and_cannot_be_activated():
    service = WarrantyService(None)
    record = SimpleNamespace(
        status="inactive",
        warranty_type="none",
        auto_activate_at=None,
        activated_at=None,
        expires_at=None,
    )
    asyncio.run(service.refresh_record(record))
    assert record.status == "not_applicable"
    assert record.activated_at is None
    assert record.expires_at is None

    with pytest.raises(WarrantyConflictError, match="گارانتی فروشگاهی"):
        asyncio.run(service.activate(record, source="customer"))


def test_catalog_default_warranty_policy_normalizes_none_without_warranty_fields():
    from app.modules.catalog.service import CatalogService

    data = CatalogService._normalize_product_warranty_defaults({
        "default_warranty_type": "none",
        "warranty_months": 12,
        "default_warranty_provider": "should be cleared",
    })
    assert data["default_warranty_type"] == "none"
    assert data["default_warranty_provider"] is None
    assert data["warranty_months"] == 0


def test_catalog_company_default_requires_provider():
    from app.modules.catalog.service import CatalogConflictError, CatalogService

    with pytest.raises(CatalogConflictError, match="نام شرکت"):
        CatalogService._normalize_product_warranty_defaults({
            "default_warranty_type": "company",
            "warranty_months": 18,
            "default_warranty_provider": None,
        })


def test_catalog_store_default_clears_external_provider():
    from app.modules.catalog.service import CatalogService

    data = CatalogService._normalize_product_warranty_defaults({
        "default_warranty_type": "store",
        "warranty_months": 12,
        "default_warranty_provider": "not-applicable",
    })
    assert data["default_warranty_provider"] is None
    assert data["warranty_months"] == 12


class _FakeWarrantySession:
    def __init__(self, defaults):
        self.defaults = defaults
        self.record = None

    async def execute(self, _statement):
        return SimpleNamespace(one_or_none=lambda: self.defaults)

    def add(self, record):
        self.record = record

    async def flush(self):
        return None


class _WarrantyServiceWithoutExistingRecord(WarrantyService):
    async def get_by_item(self, item_id, *, for_update=False):
        return None


def test_unit_warranty_inherits_catalog_company_default():
    # Register the User mapper referenced by TailorWork before SQLAlchemy configures all mappers.
    from app.modules.user.model import User  # noqa: F401

    session = _FakeWarrantySession(("company", "شرکت ضمانت نمونه", 18))
    service = _WarrantyServiceWithoutExistingRecord(session)
    item = SimpleNamespace(id=41, variant_id=7, warranty_serial="QR-UNIT-41")

    record = asyncio.run(service.ensure_for_item(item))

    assert record.warranty_type == "company"
    assert record.warranty_provider == "شرکت ضمانت نمونه"
    assert record.warranty_months == 18
    assert record.status == "inactive"


def test_unit_warranty_inherits_catalog_no_warranty_default():
    from app.modules.user.model import User  # noqa: F401

    session = _FakeWarrantySession(("none", None, 0))
    service = _WarrantyServiceWithoutExistingRecord(session)
    item = SimpleNamespace(id=42, variant_id=8, warranty_serial="QR-UNIT-42")

    record = asyncio.run(service.ensure_for_item(item))

    assert record.warranty_type == "none"
    assert record.warranty_months == 0
    assert record.status == "not_applicable"
