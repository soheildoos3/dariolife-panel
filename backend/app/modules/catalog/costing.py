from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Iterable
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.model import Product, ProductVariant

MONEY = Decimal("0.01")
QUANTITY = Decimal("0.0001")


def _value(row: Any, key: str, default: Any = None) -> Any:
    if isinstance(row, dict):
        return row.get(key, default)
    if hasattr(row, "model_dump"):
        return row.model_dump().get(key, default)
    return getattr(row, key, default)


def normalize_cost_items(items: Iterable[Any] | None) -> tuple[list[dict[str, str]], Decimal]:
    """Normalize editable per-unit cost rows and calculate their exact total."""
    normalized: list[dict[str, str]] = []
    total = Decimal("0.00")
    for row in items or []:
        name = str(_value(row, "name", "") or "").strip()
        if not name:
            raise ValueError("نام هر ردیف هزینه الزامی است")
        quantity = Decimal(str(_value(row, "quantity", "1") or "0")).quantize(QUANTITY, rounding=ROUND_HALF_UP)
        unit_price = Decimal(str(_value(row, "unit_price", "0") or "0")).quantize(MONEY, rounding=ROUND_HALF_UP)
        if quantity < 0 or unit_price < 0:
            raise ValueError("مقدار و قیمت هر ردیف هزینه نمی‌تواند منفی باشد")
        line_total = (quantity * unit_price).quantize(MONEY, rounding=ROUND_HALF_UP)
        row_total = line_total
        normalized.append({
            "id": str(_value(row, "id", None) or uuid4().hex),
            "name": name[:100],
            "quantity": format(quantity, "f"),
            "unit": str(_value(row, "unit", "عدد") or "عدد").strip()[:30] or "عدد",
            "unit_price": format(unit_price, "f"),
            "total": format(row_total, "f"),
        })
        total += line_total
    return normalized, total.quantize(MONEY, rounding=ROUND_HALF_UP)


def legacy_cost_items(amount: Decimal | int | float | str | None, *, name: str = "هزینه تولید ثبت‌شده") -> list[dict[str, str]]:
    value = Decimal(str(amount or 0)).quantize(MONEY, rounding=ROUND_HALF_UP)
    if value <= 0:
        return []
    return [{
        "id": f"legacy-{uuid4().hex}",
        "name": name,
        "quantity": "1.0000",
        "unit": "واحد",
        "unit_price": format(value, "f"),
        "total": format(value, "f"),
    }]



async def resolve_catalog_cost_snapshot(session: AsyncSession, variant_id: int) -> tuple[list[dict[str, str]], Decimal]:
    """Read the effective variant/product cost once for a newly created physical unit."""
    row = (await session.execute(
        select(
            ProductVariant.production_cost_items,
            ProductVariant.production_cost,
            Product.production_cost_items,
            Product.production_cost,
        )
        .join(Product, Product.id == ProductVariant.product_id)
        .where(ProductVariant.id == variant_id)
    )).first()
    if row is None:
        raise ValueError("تنوع محصول برای تعیین هزینه تولید پیدا نشد")

    variant_items, variant_total, product_items, product_total = row
    # A non-NULL variant total or breakdown is an explicit override (including zero).
    if variant_items is not None or variant_total is not None:
        if variant_items is not None:
            items, calculated = normalize_cost_items(variant_items)
            total = Decimal(str(variant_total)).quantize(MONEY) if variant_total is not None else calculated
            return items, total
        total = Decimal(str(variant_total or 0)).quantize(MONEY)
        return legacy_cost_items(total), total

    items, calculated = normalize_cost_items(product_items or [])
    total = Decimal(str(product_total or calculated)).quantize(MONEY)
    if not items and total > 0:
        items = legacy_cost_items(total)
    return items, total
