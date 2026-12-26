from __future__ import annotations

import calendar
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.modules.catalog.model import Media, Product, ProductVariant
from app.modules.inventory.model import ProductItem
from app.modules.warranty.model import WarrantyRecord, WarrantySetting


class WarrantyNotFoundError(LookupError):
    pass


class WarrantyConflictError(ValueError):
    pass


def add_months(value: datetime, months: int) -> datetime:
    if months < 0:
        raise ValueError("months must be non-negative")
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


class WarrantyService:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def default_setting(self) -> WarrantySetting | None:
        default = (
            await self.session.execute(
                select(WarrantySetting)
                .where(WarrantySetting.is_default.is_(True))
                .order_by(WarrantySetting.id.desc())
            )
        ).scalars().first()
        if default is not None:
            return default
        # Be tolerant of legacy/admin data where no row is flagged as default.
        return (
            await self.session.execute(
                select(WarrantySetting).order_by(WarrantySetting.id.desc())
            )
        ).scalars().first()

    async def grace_period_months(self) -> int:
        setting = await self.default_setting()
        return max(0, int(setting.grace_period_months if setting else 6))

    async def base_url(self) -> str:
        setting = await self.default_setting()
        return (setting.base_url if setting else settings.WARRANTY_BASE_URL).rstrip("/")

    async def product_warranty_defaults(self, item: ProductItem) -> tuple[str, str | None, int]:
        row = await self.session.execute(
            select(
                Product.default_warranty_type,
                Product.default_warranty_provider,
                Product.warranty_months,
            )
            .join(ProductVariant, ProductVariant.product_id == Product.id)
            .where(ProductVariant.id == item.variant_id)
        )
        values = row.one_or_none()
        if values is None:
            raise WarrantyConflictError("محصول مرتبط با این واحد برای تعیین پیش‌فرض گارانتی پیدا نشد")
        warranty_type, provider, months = values
        return str(warranty_type or "store"), provider, int(months or 0)

    async def product_warranty_months(self, item: ProductItem) -> int:
        """Compatibility helper for the admin endpoint when enabling warranty on an old no-warranty unit."""
        _, _, months = await self.product_warranty_defaults(item)
        return max(1, int(months or 12))

    async def get_by_serial(self, serial: str, *, for_update: bool = False) -> WarrantyRecord | None:
        stmt = select(WarrantyRecord).where(WarrantyRecord.serial == serial)
        if for_update:
            stmt = stmt.with_for_update()
        return await self.session.scalar(stmt)

    async def get_by_item(self, item_id: int, *, for_update: bool = False) -> WarrantyRecord | None:
        stmt = select(WarrantyRecord).where(WarrantyRecord.item_id == item_id)
        if for_update:
            stmt = stmt.with_for_update()
        return await self.session.scalar(stmt)

    async def ensure_for_item(
        self,
        item: ProductItem,
        *,
        warranty_type: str | None = None,
        warranty_provider: str | None = None,
        warranty_months: int | None = None,
    ) -> WarrantyRecord:
        existing = await self.get_by_item(item.id)
        if existing is not None:
            return existing
        if not item.warranty_serial:
            raise WarrantyConflictError("Product identity serial has not been generated for this item")

        default_type, default_provider, default_months = await self.product_warranty_defaults(item)
        effective_type = warranty_type or default_type
        if effective_type not in {"store", "company", "none"}:
            raise WarrantyConflictError("نوع گارانتی نامعتبر است")

        # When the unit inherits the catalog default, inherit all of its warranty
        # settings together. An explicit per-unit override remains independent.
        inherits_default = warranty_type is None or effective_type == default_type
        provider = (warranty_provider if warranty_provider is not None else (default_provider if inherits_default else None) or "").strip() or None
        if effective_type == "company" and not provider:
            raise WarrantyConflictError("برای گارانتی شرکتی، نام شرکت گارانتی‌کننده الزامی است")
        if effective_type != "company" and provider:
            raise WarrantyConflictError("نام شرکت فقط برای گارانتی شرکتی قابل ثبت است")

        if effective_type == "none":
            months = 0
        else:
            requested_months = warranty_months if warranty_months is not None else default_months
            if requested_months is None or int(requested_months) < 1:
                raise WarrantyConflictError("مدت گارانتی این واحد باید حداقل یک ماه باشد")
            months = int(requested_months)

        record = WarrantyRecord(
            item_id=item.id,
            serial=item.warranty_serial,
            status="not_applicable" if effective_type == "none" else "inactive",
            warranty_type=effective_type,
            warranty_provider=provider,
            warranty_months=months,
        )
        self.session.add(record)
        await self.session.flush()
        return record

    async def mark_outbound_sale(self, item: ProductItem, when: datetime | None = None) -> WarrantyRecord:
        when = when or datetime.now(timezone.utc)
        record = await self.ensure_for_item(item)
        if record.status == "void":
            return record
        if record.warranty_type == "none":
            # Keep the QR/serial identity and outbound audit date, but never
            # create store/company warranty dates for a no-warranty unit.
            record.status = "not_applicable"
            record.outbound_at = when
            record.auto_activate_at = None
            record.activated_at = None
            record.expires_at = None
            record.activation_source = None
            await self.session.flush()
            return record
        if record.warranty_type == "company":
            # Company warranty is external to the store's grace/activation cycle.
            # Its clock starts at the recorded sale date and is only tracked here.
            if record.activated_at is None:
                record.outbound_at = when
                record.auto_activate_at = None
                record.activated_at = when
                record.expires_at = add_months(when, record.warranty_months)
                record.activation_source = "company_sale"
            now = datetime.now(timezone.utc)
            record.status = "expired" if record.expires_at and record.expires_at <= now else "active"
            await self.session.flush()
            return record
        # Do not restart an already-active warranty on duplicate/replayed operations.
        # A returned item can be sold again; an already-activated warranty keeps its
        # original dates and simply resumes active/expired status.
        if record.activated_at is not None:
            current_time = datetime.now(timezone.utc)
            record.status = "expired" if record.expires_at and record.expires_at <= current_time else "active"
            await self.refresh_record(record, current_time)
            return record
        grace_months = await self.grace_period_months()
        record.status = "grace"
        record.outbound_at = when
        record.auto_activate_at = add_months(when, grace_months)
        record.expires_at = None
        record.activation_source = None
        # Keep the effective sale timestamp for warranty dates, but evaluate the
        # current warranty state against real current time. This matters when an
        # operator records a sale retroactively after the grace period has elapsed.
        await self.refresh_record(record, datetime.now(timezone.utc))
        await self.session.flush()
        return record

    async def refresh_record(self, record: WarrantyRecord, now: datetime | None = None) -> WarrantyRecord:
        now = now or datetime.now(timezone.utc)
        if record.status in {"void", "returned"}:
            return record
        if record.warranty_type == "none":
            record.status = "not_applicable"
            record.auto_activate_at = None
            record.activated_at = None
            record.expires_at = None
            return record
        if record.activated_at is not None:
            if record.expires_at is None:
                record.expires_at = add_months(record.activated_at, record.warranty_months)
            if record.expires_at <= now:
                record.status = "expired"
            elif record.status != "expired":
                record.status = "active"
            return record
        if record.outbound_at is None:
            record.status = "inactive"
            return record
        if record.auto_activate_at is not None and record.auto_activate_at <= now:
            record.activated_at = record.auto_activate_at
            record.expires_at = add_months(record.activated_at, record.warranty_months)
            record.activation_source = "automatic"
            record.status = "expired" if record.expires_at <= now else "active"
            return record
        record.status = "grace"
        return record

    async def refresh_due(self) -> int:
        now = datetime.now(timezone.utc)
        rows = list(
            (
                await self.session.execute(
                    select(WarrantyRecord).where(
                        WarrantyRecord.activated_at.is_(None),
                        WarrantyRecord.outbound_at.is_not(None),
                        WarrantyRecord.auto_activate_at.is_not(None),
                        WarrantyRecord.auto_activate_at <= now,
                        WarrantyRecord.warranty_type == "store",
                        WarrantyRecord.status.notin_(["void", "returned", "not_applicable"]),
                    )
                )
            ).scalars().all()
        )
        for record in rows:
            await self.refresh_record(record, now)
        if rows:
            await self.session.commit()
        return len(rows)

    async def activate(
        self,
        record: WarrantyRecord,
        *,
        source: str,
        customer_name: str | None = None,
        customer_phone: str | None = None,
        when: datetime | None = None,
    ) -> WarrantyRecord:
        now = when or datetime.now(timezone.utc)
        if record.warranty_type != "store":
            raise WarrantyConflictError(
                "این کالا گارانتی فروشگاهی ندارد؛ فعال‌سازی فقط برای گارانتی فروشگاه مجاز است"
            )
        await self.refresh_record(record, now)
        if record.status in {"void", "returned", "not_applicable"}:
            raise WarrantyConflictError("Warranty cannot be activated in its current state")
        if record.outbound_at is None:
            raise WarrantyConflictError("Warranty cannot be activated while the product is still in warehouse")
        if record.activated_at is not None:
            return record
        if customer_name is not None:
            record.customer_name = customer_name.strip() or None
        if customer_phone is not None:
            record.customer_phone = customer_phone.strip() or None
        record.activated_at = now
        record.expires_at = add_months(now, record.warranty_months)
        record.activation_source = source
        record.status = "active"
        await self.session.flush()
        return record

    async def public_payload(self, record: WarrantyRecord) -> dict:
        await self.refresh_record(record)
        row = (
            await self.session.execute(
                select(Product, ProductVariant)
                .join(ProductVariant, ProductVariant.product_id == Product.id)
                .join(ProductItem, ProductItem.variant_id == ProductVariant.id)
                .where(ProductItem.id == record.item_id)
            )
        ).first()
        product = row[0] if row else None
        variant = row[1] if row else None
        attributes: list[dict[str, str]] = []
        if variant is not None:
            for link in variant.attribute_values:
                value = link.attribute_value
                attributes.append({"name": value.attribute.name, "value": value.value})
        images: list[str] = []
        if product is not None:
            media_rows = list((await self.session.execute(
                select(Media)
                .where(Media.product_id == product.id)
                .where((Media.variant_id == None) | (Media.variant_id == (variant.id if variant else -1)))
                .order_by(Media.is_primary.desc(), Media.sort_order, Media.id)
            )).scalars().all())
            images = [m.url for m in media_rows]
        return {
            "serial": record.serial,
            "status": record.status,
            "product_name": product.name if product else "محصول Dario",
            "product_description": product.description if product else None,
            "product_sku": product.sku if product else None,
            "variant_sku": variant.sku if variant else None,
            "variant_attributes": attributes,
            "images": images,
            "warranty_type": record.warranty_type,
            "warranty_provider": record.warranty_provider,
            "warranty_months": record.warranty_months,
            "outbound_at": record.outbound_at,
            "auto_activate_at": record.auto_activate_at,
            "activated_at": record.activated_at,
            "expires_at": record.expires_at,
            "activation_source": record.activation_source,
            "can_activate": (
                record.warranty_type == "store"
                and record.status == "grace"
                and record.activated_at is None
            ),
        }
