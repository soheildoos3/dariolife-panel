from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.model import Product, ProductVariant
from app.modules.inventory.constants import ProductItemStatus, QCStatus
from app.modules.inventory.model import ProductItem
from app.modules.inventory.schemas import ProductItemRead
from app.modules.quality.model import QCRecord, Label
from app.modules.quality.schemas import QCRecordRead, LabelRead


class QualityRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    @staticmethod
    def _apply_terms(query, terms: list[str], fields):
        for term in terms:
            pattern = f"%{term}%"
            query = query.where(or_(*(field.ilike(pattern) for field in fields)))
        return query

    @staticmethod
    def _variant_name(variant: ProductVariant) -> str:
        values = [str(value).strip() for value in (variant.attributes or {}).values() if value not in (None, "")]
        return " / ".join(values) or variant.sku or "تنوع پایه"

    async def create_qc_record(self, **data):
        obj = QCRecord(**data)
        self.session.add(obj)
        await self.session.flush()
        return obj

    async def list_qc_records(self, item_id: int | None = None, *, offset: int = 0, limit: int = 500):
        query = select(QCRecord)
        if item_id is not None:
            query = query.where(QCRecord.item_id == item_id)
        query = query.order_by(QCRecord.checked_at.desc(), QCRecord.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(query)).all())

    async def list_qc_records_page(self, *, q: str = "", offset: int = 0, limit: int = 30) -> dict:
        fields = [
            ProductItem.serial_number,
            ProductItem.warranty_serial,
            Product.name,
            Product.sku,
            ProductVariant.sku,
            cast(ProductVariant.attributes, String),
            QCRecord.defect_type,
            QCRecord.notes,
        ]
        terms = [term for term in q.strip().split() if term]
        count_query = (
            select(QCRecord.id)
            .join(ProductItem, ProductItem.id == QCRecord.item_id)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
        )
        count_query = self._apply_terms(count_query, terms, fields)
        total = await self.session.scalar(select(func.count()).select_from(count_query.subquery())) or 0

        query = (
            select(QCRecord, ProductItem, ProductVariant, Product)
            .join(ProductItem, ProductItem.id == QCRecord.item_id)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
        )
        query = self._apply_terms(query, terms, fields)
        rows = (await self.session.execute(
            query.order_by(QCRecord.checked_at.desc(), QCRecord.id.desc()).offset(offset).limit(limit)
        )).all()

        items = []
        for record, item, variant, product in rows:
            payload = QCRecordRead.model_validate(record).model_dump()
            payload.update({
                "item_serial": item.warranty_serial or item.serial_number,
                "product_name": product.name,
                "variant_name": self._variant_name(variant),
            })
            items.append(payload)
        return {"items": items, "total": int(total), "offset": offset, "limit": limit}

    async def list_pending_items_page(self, *, q: str = "", offset: int = 0, limit: int = 30) -> dict:
        fields = [
            ProductItem.serial_number,
            ProductItem.warranty_serial,
            Product.name,
            Product.sku,
            ProductVariant.sku,
            cast(ProductVariant.attributes, String),
        ]
        terms = [term for term in q.strip().split() if term]
        base = (
            select(ProductItem.id)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(
                ProductItem.status == ProductItemStatus.PENDING_QC,
                ProductItem.qc_status != QCStatus.PASSED,
                ProductItem.moved_out_at.is_(None),
            )
        )
        base = self._apply_terms(base, terms, fields)
        total = await self.session.scalar(select(func.count()).select_from(base.subquery())) or 0

        query = (
            select(ProductItem, ProductVariant, Product)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
            .where(
                ProductItem.status == ProductItemStatus.PENDING_QC,
                ProductItem.qc_status != QCStatus.PASSED,
                ProductItem.moved_out_at.is_(None),
            )
        )
        query = self._apply_terms(query, terms, fields)
        rows = (await self.session.execute(
            query.order_by(ProductItem.created_at.asc(), ProductItem.id.asc()).offset(offset).limit(limit)
        )).all()

        items = []
        for item, variant, product in rows:
            payload = ProductItemRead.model_validate(item).model_dump()
            payload.update({
                "item_serial": item.warranty_serial or item.serial_number,
                "product_name": product.name,
                "variant_name": self._variant_name(variant),
                "product_sku": product.sku,
                "variant_sku": variant.sku,
            })
            items.append(payload)
        return {"items": items, "total": int(total), "offset": offset, "limit": limit}

    async def create_label(self, **data):
        obj = Label(**data)
        self.session.add(obj)
        await self.session.flush()
        return obj

    async def list_labels(self, item_id: int | None = None, *, offset: int = 0, limit: int = 500):
        query = select(Label)
        if item_id is not None:
            query = query.where(Label.item_id == item_id)
        query = query.order_by(Label.printed_at.desc(), Label.id.desc()).offset(offset).limit(limit)
        return list((await self.session.scalars(query)).all())

    async def list_labels_page(self, *, q: str = "", offset: int = 0, limit: int = 30) -> dict:
        fields = [ProductItem.serial_number, ProductItem.warranty_serial, Product.name, Product.sku, ProductVariant.sku, cast(ProductVariant.attributes, String)]
        terms = [term for term in q.strip().split() if term]
        base = (
            select(Label.id)
            .join(ProductItem, ProductItem.id == Label.item_id)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
        )
        base = self._apply_terms(base, terms, fields)
        total = await self.session.scalar(select(func.count()).select_from(base.subquery())) or 0

        query = (
            select(Label, ProductItem, ProductVariant, Product)
            .join(ProductItem, ProductItem.id == Label.item_id)
            .join(ProductVariant, ProductVariant.id == ProductItem.variant_id)
            .join(Product, Product.id == ProductVariant.product_id)
        )
        query = self._apply_terms(query, terms, fields)
        rows = (await self.session.execute(
            query.order_by(Label.printed_at.desc(), Label.id.desc()).offset(offset).limit(limit)
        )).all()

        items = []
        for label, item, variant, product in rows:
            payload = LabelRead.model_validate(label).model_dump()
            payload.update({
                "item_serial": item.warranty_serial or item.serial_number,
                "product_name": product.name,
                "variant_name": self._variant_name(variant),
            })
            items.append(payload)
        return {"items": items, "total": int(total), "offset": offset, "limit": limit}
