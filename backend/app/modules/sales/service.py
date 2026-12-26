from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import quantize_money
from app.modules.accounting.service import AccountingService
from app.modules.catalog.model import ProductVariant
from app.modules.channels.model import SalesChannel
from app.modules.inventory.constants import OutboundDisposition, ProductItemStatus, StockMovementType, StockReservationStatus
from app.modules.inventory.model import ProductItem, Stock, StockReservation
from app.modules.inventory.repository import InventoryRepository
from app.modules.inventory.schemas import StockOutboundCreate, StockReservationCreate
from app.modules.inventory.service import InventoryConflictError, InventoryService
from app.modules.inventory_operations.numbers import next_document_number
from app.modules.sales.model import SalesInvoice, SalesInvoiceLine, SalesReturn, SalesReturnLine
from app.modules.treasury.model import ChannelFeeRule, Customer
from app.modules.sales.schemas import InvoiceCreate, InvoiceAppendLineCreate, SalesReturnCreate, ShippedInvoiceMetadataCorrection
from app.modules.warehouse.model import Location
from app.modules.warranty.service import WarrantyService


class SalesError(ValueError):
    pass


class SalesService:
    def __init__(self, session: AsyncSession):
        self.session = session
        self.inventory = InventoryService(session)
        self.accounting = AccountingService(session)

    async def _resolve_fee_rule(self, channel_id: int, variant: ProductVariant, on_date):
        rules = list((await self.session.scalars(
            select(ChannelFeeRule).where(
                ChannelFeeRule.channel_id == channel_id,
                ChannelFeeRule.is_active.is_(True),
                (ChannelFeeRule.effective_from.is_(None) | (ChannelFeeRule.effective_from <= on_date)),
                (ChannelFeeRule.effective_to.is_(None) | (ChannelFeeRule.effective_to >= on_date)),
            )
        )).all())
        applicable = [
            rule for rule in rules
            if (rule.variant_id is None or rule.variant_id == variant.id)
            and (rule.product_id is None or rule.product_id == variant.product_id)
        ]
        if not applicable:
            return None
        # Most specific rule wins: variant > product > channel-wide; newest start date breaks ties.
        applicable.sort(
            key=lambda rule: (
                2 if rule.variant_id is not None else 1 if rule.product_id is not None else 0,
                rule.effective_from or datetime.min.date(),
                rule.id,
            ),
            reverse=True,
        )
        return applicable[0]

    async def create_invoice(self, p: InvoiceCreate, user_id: int) -> SalesInvoice:
        channel = await self.session.get(SalesChannel, p.channel_id)
        if channel is None or not channel.is_active:
            raise SalesError("پلتفرم فروش معتبر یا فعال نیست")
        item_ids = [x.item_id for x in p.lines]
        if len(item_ids) != len(set(item_ids)):
            raise SalesError("یک واحد فیزیکی در فاکتور دوبار تکرار شده است")
        items = list((await self.session.scalars(select(ProductItem).where(ProductItem.id.in_(item_ids)))).all())
        item_map = {x.id: x for x in items}
        if len(item_map) != len(item_ids):
            raise SalesError("یکی از واحدهای فاکتور پیدا نشد")

        customer = await self.session.get(Customer,p.customer_id) if p.customer_id is not None else None
        if p.customer_id is not None and (customer is None or not customer.active):
            raise SalesError("شناسه مشتری در دفتر مشتریان معتبر نیست")
        invoice = SalesInvoice(
            customer_id=p.customer_id,
            number=await next_document_number(self.session, "INV"),
            channel_id=p.channel_id,
            customer_name=(p.customer_name or (customer.name if customer else "")).strip() or None,
            customer_phone=(p.customer_phone or (customer.phone if customer else "") or "").strip() or None,
            external_reference=(p.external_reference or "").strip() or None,
            invoice_date=p.invoice_date or datetime.now(timezone.utc).date(),
            notes=p.notes,
            status="draft",
            created_by=user_id,
            total_amount=Decimal("0"),
        )
        self.session.add(invoice)
        try:
            await self.session.flush()
            total = Decimal("0")
            warranty_service = WarrantyService(self.session)
            for line in p.lines:
                item = item_map[line.item_id]
                if item.status != ProductItemStatus.IN_STOCK or item.location_id is None:
                    raise SalesError(f"واحد {item.warranty_serial or item.id} در موجودی آزاد و قابل فروش نیست")
                pricing_at = datetime.combine(invoice.invoice_date, datetime.min.time(), tzinfo=timezone.utc)
                list_price, sale_price = await self.inventory._resolve_sale_price(item.variant_id, p.channel_id, pricing_at)
                if line.unit_sale_price is not None:
                    sale_price = line.unit_sale_price
                warranty = await warranty_service.ensure_for_item(item)
                reservation = await self.inventory.reserve(
                    StockReservationCreate(
                        item_id=item.id, variant_id=item.variant_id, location_id=item.location_id,
                        reference_type="sales_invoice", reference_id=invoice.id, reference_code=invoice.number,
                        quantity=1, created_by=user_id,
                    ),
                    commit=False,
                )
                list_price = quantize_money(list_price)
                sale_price = quantize_money(sale_price)
                amount = sale_price
                total += amount
                variant = await self.session.get(ProductVariant, item.variant_id)
                fee_rule = await self._resolve_fee_rule(p.channel_id, variant, invoice.invoice_date) if variant else None
                estimated_fee = None
                if fee_rule is not None:
                    if fee_rule.fee_type == "percent":
                        estimated_fee = quantize_money(amount * Decimal(fee_rule.fee_value) / Decimal("100"))
                    else:
                        estimated_fee = quantize_money(Decimal(fee_rule.fee_value))
                self.session.add(SalesInvoiceLine(
                    invoice_id=invoice.id,
                    variant_id=item.variant_id,
                    item_id=item.id,
                    location_id=item.location_id,
                    warranty_id=warranty.id,
                    reservation_id=reservation.id,
                    quantity=1,
                    unit_list_price=list_price,
                    unit_sale_price=sale_price,
                    line_total=amount,
                    unit_cost_snapshot=None,
                    estimated_fee_amount=estimated_fee,
                    fee_rule_id=fee_rule.id if fee_rule else None,
                ))
            invoice.total_amount = total
            await self.accounting.log_audit(user_id=user_id, action="sales.invoice.create", entity_type="sales_invoice", entity_id=invoice.id, source_ref=invoice.number, after_data={"channel_id": p.channel_id, "total": str(total), "external_reference": invoice.external_reference})
            await self.session.commit(); await self.session.refresh(invoice); return invoice
        except IntegrityError as exc:
            await self.session.rollback(); raise SalesError("مرجع سفارش این پلتفرم تکراری است") from exc
        except Exception:
            await self.session.rollback(); raise

    async def price_quote(self, channel_id: int, item_id: int):
        channel = await self.session.get(SalesChannel, channel_id)
        item = await self.session.get(ProductItem, item_id)
        if channel is None or not channel.is_active:
            raise SalesError("پلتفرم فروش معتبر یا فعال نیست")
        if item is None or item.location_id is None:
            raise SalesError("واحد کالا یا محل نگهداری آن پیدا نشد")
        list_price, sale_price = await self.inventory._resolve_sale_price(
            item.variant_id, channel_id, datetime.now(timezone.utc)
        )
        return {"item_id": item.id, "variant_id": item.variant_id,
                "list_price": quantize_money(list_price), "sale_price": quantize_money(sale_price)}

    async def update_draft(self, invoice_id: int, p: InvoiceCreate, user_id: int) -> SalesInvoice:
        invoice = await self.session.scalar(
            select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update()
        )
        if invoice is None:
            raise SalesError("فاکتور پیدا نشد")
        if invoice.status != "draft":
            raise SalesError("فقط فاکتور پیش‌نویس قابل ویرایش است")
        channel = await self.session.get(SalesChannel, p.channel_id)
        if channel is None or not channel.is_active:
            raise SalesError("پلتفرم فروش معتبر یا فعال نیست")
        item_ids = [line.item_id for line in p.lines]
        if not item_ids or len(item_ids) != len(set(item_ids)):
            raise SalesError("اقلام فاکتور خالی یا تکراری هستند")
        await self.session.refresh(invoice, ["lines"])
        try:
            # Release old draft reservations before replacing lines.
            for old_line in list(invoice.lines):
                if old_line.reservation_id:
                    reservation = await self.session.get(StockReservation, old_line.reservation_id)
                    if reservation and reservation.status == StockReservationStatus.ACTIVE:
                        await self.inventory.release_reservation(old_line.reservation_id, created_by=user_id, commit=False)
                await self.session.delete(old_line)
            await self.session.flush()

            items = list((await self.session.scalars(
                select(ProductItem).where(ProductItem.id.in_(item_ids)).with_for_update()
            )).all())
            item_map = {item.id: item for item in items}
            if len(item_map) != len(item_ids):
                raise SalesError("یکی از واحدهای فاکتور پیدا نشد")
            customer = await self.session.get(Customer, p.customer_id) if p.customer_id is not None else None
            if p.customer_id is not None and (customer is None or not customer.active):
                raise SalesError("مشتری انتخاب‌شده معتبر نیست")
            invoice.channel_id = p.channel_id
            invoice.customer_id = p.customer_id
            invoice.customer_name = (p.customer_name or (customer.name if customer else "")).strip() or None
            invoice.customer_phone = (p.customer_phone or (customer.phone if customer else "") or "").strip() or None
            invoice.external_reference = (p.external_reference or "").strip() or None
            invoice.invoice_date = p.invoice_date or datetime.now(timezone.utc).date()
            invoice.notes = p.notes
            total = Decimal("0")
            warranty_service = WarrantyService(self.session)
            pricing_at = datetime.combine(invoice.invoice_date, datetime.min.time(), tzinfo=timezone.utc)
            for line in p.lines:
                item = item_map[line.item_id]
                if item.status != ProductItemStatus.IN_STOCK or item.location_id is None:
                    raise SalesError(f"واحد {item.warranty_serial or item.id} در موجودی آزاد نیست")
                list_price, sale_price = await self.inventory._resolve_sale_price(item.variant_id, p.channel_id, pricing_at)
                if line.unit_sale_price is not None:
                    sale_price = line.unit_sale_price
                list_price, sale_price = quantize_money(list_price), quantize_money(sale_price)
                warranty = await warranty_service.ensure_for_item(item)
                reservation = await self.inventory.reserve(
                    StockReservationCreate(
                        item_id=item.id, variant_id=item.variant_id, location_id=item.location_id,
                        reference_type="sales_invoice", reference_id=invoice.id, reference_code=invoice.number,
                        quantity=1, created_by=user_id,
                    ), commit=False,
                )
                variant = await self.session.get(ProductVariant, item.variant_id)
                fee_rule = await self._resolve_fee_rule(p.channel_id, variant, invoice.invoice_date) if variant else None
                estimated_fee = None
                if fee_rule:
                    estimated_fee = quantize_money(
                        sale_price * Decimal(fee_rule.fee_value) / Decimal("100")
                        if fee_rule.fee_type == "percent" else Decimal(fee_rule.fee_value)
                    )
                self.session.add(SalesInvoiceLine(
                    invoice_id=invoice.id, variant_id=item.variant_id, item_id=item.id,
                    location_id=item.location_id, warranty_id=warranty.id, reservation_id=reservation.id,
                    quantity=1, unit_list_price=list_price, unit_sale_price=sale_price,
                    line_total=sale_price, unit_cost_snapshot=None,
                    estimated_fee_amount=estimated_fee, fee_rule_id=fee_rule.id if fee_rule else None,
                ))
                total += sale_price
            invoice.total_amount = total
            await self.accounting.log_audit(
                user_id=user_id, action="sales.invoice.update_draft", entity_type="sales_invoice",
                entity_id=invoice.id, source_ref=invoice.number,
                after_data={"channel_id": p.channel_id, "total": str(total), "invoice_date": str(invoice.invoice_date)}
            )
            await self.session.commit()
            await self.session.refresh(invoice)
            return invoice
        except Exception:
            await self.session.rollback()
            raise

    async def correct_shipped_metadata(
        self,
        invoice_id: int,
        payload: ShippedInvoiceMetadataCorrection,
        user_id: int,
    ) -> SalesInvoice:
        """Correct descriptive fields on a dispatched or cancelled invoice with an immutable audit trail.

        Does not rewrite invoice number/date, sale lines, stock movements, warranty,
        posted journal entries, revenue, COGS, or shipment timestamps. If the platform
        changes, only the informational estimated-fee snapshots are recalculated.
        """
        invoice = await self.session.scalar(
            select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update()
        )
        if invoice is None:
            raise SalesError("فاکتور پیدا نشد")
        if invoice.status not in {"shipped", "partially_returned", "returned", "cancelled"}:
            raise SalesError("اصلاح اطلاعات فقط برای فاکتور ارسال‌شده، مرجوعی یا لغوشده امکان‌پذیر است")

        if len(payload.reason.strip()) < 5:
            raise SalesError("دلیل اصلاح باید حداقل ۵ نویسه معتبر داشته باشد")
        supplied = set(payload.model_fields_set) - {"reason"}
        if not supplied:
            raise SalesError("حداقل یک فیلد برای اصلاح انتخاب کنید")

        await self.session.refresh(invoice, ["lines"])
        before = {
            "channel_id": invoice.channel_id,
            "customer_id": invoice.customer_id,
            "customer_name": invoice.customer_name,
            "customer_phone": invoice.customer_phone,
            "external_reference": invoice.external_reference,
            "notes": invoice.notes,
        }
        fee_snapshot_changes: list[dict] = []
        old_channel_id = invoice.channel_id
        target_channel_id = payload.channel_id if "channel_id" in supplied else invoice.channel_id
        target_external_reference = (
            (payload.external_reference or "").strip() or None
            if "external_reference" in supplied else invoice.external_reference
        )
        if target_external_reference:
            duplicate_id = await self.session.scalar(
                select(SalesInvoice.id).where(
                    SalesInvoice.channel_id == target_channel_id,
                    SalesInvoice.external_reference == target_external_reference,
                    SalesInvoice.id != invoice.id,
                ).limit(1)
            )
            if duplicate_id is not None:
                raise SalesError("این شماره سفارش پلتفرم برای همین پلتفرم قبلاً ثبت شده است")

        if "channel_id" in supplied:
            if payload.channel_id is None:
                raise SalesError("پلتفرم فروش نمی‌تواند خالی باشد")
            channel = await self.session.get(SalesChannel, payload.channel_id)
            if channel is None:
                raise SalesError("پلتفرم انتخاب‌شده پیدا نشد")
            invoice.channel_id = channel.id
            if channel.id != old_channel_id:
                # Fee estimates are informational snapshots used by the sales UI.
                # Recalculate them against the corrected platform while preserving
                # the posted revenue/COGS journals and immutable stock movements.
                for line in invoice.lines:
                    variant = await self.session.get(ProductVariant, line.variant_id)
                    if variant is None:
                        raise SalesError(f"تنوع فاکتور برای ردیف {line.id} پیدا نشد؛ تغییر پلتفرم انجام نشد")
                    old_fee = line.estimated_fee_amount
                    old_rule_id = line.fee_rule_id
                    fee_rule = await self._resolve_fee_rule(channel.id, variant, invoice.invoice_date)
                    new_fee = None
                    if fee_rule is not None:
                        new_fee = quantize_money(
                            Decimal(line.unit_sale_price) * Decimal(fee_rule.fee_value) / Decimal("100")
                            if fee_rule.fee_type == "percent" else Decimal(fee_rule.fee_value)
                        )
                    line.estimated_fee_amount = new_fee
                    line.fee_rule_id = fee_rule.id if fee_rule else None
                    fee_snapshot_changes.append({
                        "line_id": line.id,
                        "before_amount": str(old_fee) if old_fee is not None else None,
                        "before_rule_id": old_rule_id,
                        "after_amount": str(new_fee) if new_fee is not None else None,
                        "after_rule_id": fee_rule.id if fee_rule else None,
                    })

        if "customer_id" in supplied:
            customer = None
            if payload.customer_id is not None:
                customer = await self.session.get(Customer, payload.customer_id)
                if customer is None or not customer.active:
                    raise SalesError("مشتری انتخاب‌شده معتبر یا فعال نیست")
            invoice.customer_id = payload.customer_id
            if customer is not None:
                if "customer_name" not in supplied:
                    invoice.customer_name = customer.name
                if "customer_phone" not in supplied:
                    invoice.customer_phone = customer.phone

        if "customer_name" in supplied:
            invoice.customer_name = (payload.customer_name or "").strip() or None
        if "customer_phone" in supplied:
            invoice.customer_phone = (payload.customer_phone or "").strip() or None
        if "external_reference" in supplied:
            invoice.external_reference = (payload.external_reference or "").strip() or None
        if "notes" in supplied:
            invoice.notes = (payload.notes or "").strip() or None

        after = {
            "channel_id": invoice.channel_id,
            "customer_id": invoice.customer_id,
            "customer_name": invoice.customer_name,
            "customer_phone": invoice.customer_phone,
            "external_reference": invoice.external_reference,
            "notes": invoice.notes,
        }
        if before == after:
            raise SalesError("اطلاعات جدید با اطلاعات فعلی تفاوتی ندارد")

        await self.accounting.log_audit(
            user_id=user_id,
            action="sales.invoice.correct_shipped_metadata",
            entity_type="sales_invoice",
            entity_id=invoice.id,
            source_ref=invoice.number,
            before_data=before,
            after_data={
                **after,
                "correction_reason": payload.reason.strip(),
                "fee_snapshot_changes": fee_snapshot_changes,
                "financial_journals_rewritten": False,
                "stock_movements_rewritten": False,
            },
        )
        try:
            await self.session.commit()
            await self.session.refresh(invoice, ["lines"])
            return invoice
        except IntegrityError as exc:
            await self.session.rollback()
            raise SalesError("شماره سفارش پلتفرم در این کانال تکراری است") from exc
        except Exception:
            await self.session.rollback()
            raise

    async def confirm(self, invoice_id: int, user_id: int, allow_separation_override: bool = False) -> SalesInvoice:
        invoice = await self.session.scalar(select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update())
        if invoice is None: raise SalesError("فاکتور پیدا نشد")
        if invoice.status != "draft": raise SalesError("فقط فاکتور پیش‌نویس قابل تأیید است")
        self_approved = invoice.created_by == user_id
        if self_approved and not allow_separation_override:
            raise SalesError(
                "ثبت‌کننده فاکتور نمی‌تواند همان فاکتور را تأیید کند؛ "
                "برای این کار دسترسی استثنای کنترل دو نفره فروش را به کاربر بدهید."
            )
        await self.session.refresh(invoice, ["lines"])
        # Re-check the invoice-owned reservation at the approval gate.
        for line in invoice.lines:
            item = await self.session.get(ProductItem, line.item_id)
            reservation = await self.session.get(StockReservation, line.reservation_id) if line.reservation_id else None
            if item is None or item.status != ProductItemStatus.RESERVED or reservation is None or reservation.status != StockReservationStatus.ACTIVE:
                raise SalesError(f"رزرو واحد خط {line.id} دیگر معتبر نیست")
            if reservation.reference_type != "sales_invoice" or reservation.reference_id != invoice.id:
                raise SalesError(f"رزرو واحد خط {line.id} متعلق به این فاکتور نیست")
        invoice.status = "confirmed"; invoice.confirmed_by = user_id; invoice.confirmed_at = datetime.now(timezone.utc)
        await self.accounting.log_audit(
            user_id=user_id,
            action="sales.invoice.self_confirm" if self_approved else "sales.invoice.confirm",
            entity_type="sales_invoice",
            entity_id=invoice.id,
            source_ref=invoice.number,
            after_data={"self_approved": self_approved},
        )
        await self.session.commit(); await self.session.refresh(invoice); return invoice

    async def ship(self, invoice_id: int, user_id: int, allow_separation_override: bool = False) -> SalesInvoice:
        invoice = await self.session.scalar(select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update())
        if invoice is None: raise SalesError("فاکتور پیدا نشد")
        if invoice.status != "confirmed": raise SalesError("فقط فاکتور تأییدشده قابل ارسال است")
        same_user_dispatch = invoice.confirmed_by == user_id
        if same_user_dispatch and not allow_separation_override:
            raise SalesError(
                "تأییدکننده فاکتور نمی‌تواند همان فاکتور را از انبار ارسال کند؛ "
                "برای این کار دسترسی استثنای کنترل دو نفره فروش را به کاربر بدهید."
            )
        await self.session.refresh(invoice, ["lines"])
        shipment_at = datetime.now(timezone.utc)
        revenue = Decimal("0"); cogs = Decimal("0")
        warranty_service = WarrantyService(self.session)
        try:
            for line in invoice.lines:
                item = await self.session.scalar(select(ProductItem).where(ProductItem.id == line.item_id).with_for_update())
                if item is None or item.location_id is None:
                    raise SalesError(f"واحد خط {line.id} در انبار نیست")
                movement = await self.inventory.outbound(
                    StockOutboundCreate(
                        variant_id=line.variant_id,
                        location_id=item.location_id,
                        quantity=1,
                        item_id=item.id,
                        reservation_id=line.reservation_id,
                        disposition=OutboundDisposition.SALE,
                        reference_type="sales_invoice",
                        reference_id=invoice.id,
                        channel_id=invoice.channel_id,
                        external_reference=invoice.number,
                        event_at=shipment_at,
                        created_by=user_id,
                    ),
                    commit=False,
                    unit_list_price_override=Decimal(line.unit_list_price),
                    unit_sale_price_override=Decimal(line.unit_sale_price),
                    skip_sale_accounting=True,
                )
                line.unit_cost_snapshot = movement.unit_cost_snapshot
                revenue += Decimal(line.line_total)
                if movement.unit_cost_snapshot is not None:
                    cogs += Decimal(movement.unit_cost_snapshot)
                warranty = await warranty_service.get_by_item(item.id, for_update=True)
                if warranty is not None:
                    warranty.customer_name = invoice.customer_name
                    warranty.customer_phone = invoice.customer_phone
            if revenue > 0:
                await self.accounting.auto_post(user_id=user_id, description=f"فروش فاکتور {invoice.number}", source_type="sales_invoice", source_id=invoice.id, source_ref=invoice.number, debit_code="1200", credit_code="4100", amount=revenue, cost_center_code="SALES", entry_date=invoice.invoice_date, commit=False)
            if cogs > 0:
                await self.accounting.auto_post(user_id=user_id, description=f"بهای تمام‌شده فاکتور {invoice.number}", source_type="sales_invoice_cogs", source_id=invoice.id, source_ref=invoice.number, debit_code="5100", credit_code="1320", amount=cogs, cost_center_code="FG", entry_date=invoice.invoice_date, commit=False)
            invoice.status="shipped"; invoice.shipped_by=user_id; invoice.shipped_at=shipment_at
            await self.accounting.log_audit(user_id=user_id, action="sales.invoice.ship", entity_type="sales_invoice", entity_id=invoice.id, source_ref=invoice.number, after_data={"revenue":str(revenue),"cogs":str(cogs)})
            await self.session.commit(); await self.session.refresh(invoice); return invoice
        except (InventoryConflictError, ValueError) as exc:
            await self.session.rollback(); raise SalesError(str(exc)) from exc
        except Exception:
            await self.session.rollback(); raise

    async def append_shipped_line(self, invoice_id: int, p: InvoiceAppendLineCreate, user_id: int) -> SalesInvoice:
        """Append one omitted physical item to an already shipped invoice and dispatch it once."""
        invoice = await self.session.scalar(
            select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update()
        )
        if invoice is None:
            raise SalesError("فاکتور پیدا نشد")
        if invoice.status != "shipped":
            raise SalesError("افزودن کالا فقط به فاکتور ارسال‌شده و بدون مرجوعی امکان‌پذیر است")
        await self.session.refresh(invoice, ["lines"])
        if any(line.item_id == p.item_id for line in invoice.lines):
            raise SalesError("این واحد کالا قبلاً در همین فاکتور ثبت شده است")

        item = await self.session.scalar(
            select(ProductItem).where(ProductItem.id == p.item_id).with_for_update()
        )
        if item is None:
            raise SalesError("واحد کالا پیدا نشد")
        if item.status != ProductItemStatus.IN_STOCK or item.location_id is None:
            raise SalesError("کالای انتخاب‌شده در موجودی آزاد و قابل فروش نیست")

        try:
            pricing_at = datetime.combine(invoice.invoice_date, datetime.min.time(), tzinfo=timezone.utc)
            list_price, sale_price = await self.inventory._resolve_sale_price(
                item.variant_id, invoice.channel_id, pricing_at
            )
            if p.unit_sale_price is not None:
                sale_price = p.unit_sale_price
            list_price, sale_price = quantize_money(list_price), quantize_money(sale_price)
            warranty = await WarrantyService(self.session).ensure_for_item(item)
            reservation = await self.inventory.reserve(
                StockReservationCreate(
                    item_id=item.id, variant_id=item.variant_id, location_id=item.location_id,
                    reference_type="sales_invoice", reference_id=invoice.id,
                    reference_code=invoice.number, quantity=1, created_by=user_id,
                ), commit=False,
            )
            movement = await self.inventory.outbound(
                StockOutboundCreate(
                    variant_id=item.variant_id, location_id=item.location_id, quantity=1,
                    item_id=item.id, reservation_id=reservation.id,
                    disposition=OutboundDisposition.SALE, reference_type="sales_invoice",
                    reference_id=invoice.id, channel_id=invoice.channel_id,
                    external_reference=invoice.number,
                    event_at=datetime.now(timezone.utc), created_by=user_id,
                ),
                commit=False, unit_list_price_override=list_price,
                unit_sale_price_override=sale_price, skip_sale_accounting=False,
            )
            variant = await self.session.get(ProductVariant, item.variant_id)
            fee_rule = await self._resolve_fee_rule(invoice.channel_id, variant, invoice.invoice_date) if variant else None
            estimated_fee = None
            if fee_rule is not None:
                estimated_fee = quantize_money(
                    sale_price * Decimal(fee_rule.fee_value) / Decimal("100")
                    if fee_rule.fee_type == "percent" else Decimal(fee_rule.fee_value)
                )
            line = SalesInvoiceLine(
                invoice_id=invoice.id, variant_id=item.variant_id, item_id=item.id,
                location_id=movement.location_id or reservation.location_id, warranty_id=warranty.id,
                reservation_id=reservation.id, quantity=1, unit_list_price=list_price,
                unit_sale_price=sale_price, line_total=sale_price,
                unit_cost_snapshot=movement.unit_cost_snapshot,
                estimated_fee_amount=estimated_fee, fee_rule_id=fee_rule.id if fee_rule else None,
            )
            self.session.add(line)
            invoice.total_amount = Decimal(invoice.total_amount) + Decimal(sale_price)
            await self.accounting.log_audit(
                user_id=user_id, action="sales.invoice.append_shipped_line",
                entity_type="sales_invoice", entity_id=invoice.id, source_ref=invoice.number,
                after_data={"added_item_id": item.id, "line_total": str(sale_price),
                            "movement_id": movement.id, "reason": p.reason},
            )
            await self.session.commit()
            await self.session.refresh(invoice)
            return invoice
        except (InventoryConflictError, ValueError) as exc:
            await self.session.rollback()
            raise SalesError(str(exc)) from exc
        except IntegrityError as exc:
            await self.session.rollback()
            raise SalesError("این واحد کالا قبلاً در یک عملیات فروش یا رزرو ثبت شده است") from exc
        except Exception:
            await self.session.rollback()
            raise

    async def cancel(self, invoice_id: int, user_id: int) -> SalesInvoice:
        invoice = await self.session.scalar(select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update())
        if invoice is None: raise SalesError("فاکتور پیدا نشد")
        if invoice.status not in {"draft", "confirmed"}: raise SalesError("فاکتور ارسال‌شده فقط از مسیر برگشت از فروش قابل اصلاح است")
        await self.session.refresh(invoice, ["lines"])
        for line in invoice.lines:
            if line.reservation_id is None:
                continue
            reservation = await self.session.get(StockReservation, line.reservation_id)
            if reservation is not None and reservation.status == StockReservationStatus.ACTIVE:
                await self.inventory.release_reservation(line.reservation_id, created_by=user_id, commit=False)
        invoice.status="cancelled"
        await self.accounting.log_audit(user_id=user_id, action="sales.invoice.cancel", entity_type="sales_invoice", entity_id=invoice.id, source_ref=invoice.number)
        await self.session.commit(); await self.session.refresh(invoice); return invoice

    async def reopen_cancelled(self, invoice_id: int, reason: str, user_id: int) -> SalesInvoice:
        """Safely reopen a cancelled invoice as draft by creating fresh stock reservations.

        This never restores a shipped/returned invoice and never rewrites accounting or
        stock movements. Every line must still be physically available in stock.
        """
        if len((reason or "").strip()) < 8:
            raise SalesError("دلیل بازگردانی باید حداقل ۸ نویسه داشته باشد")
        invoice = await self.session.scalar(
            select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update()
        )
        if invoice is None:
            raise SalesError("فاکتور پیدا نشد")
        if invoice.status != "cancelled":
            raise SalesError("فقط فاکتور لغوشده را می‌توان به پیش‌نویس بازگرداند")
        await self.session.refresh(invoice, ["lines"])
        new_reservations = []
        try:
            for line in invoice.lines:
                # Keep the inventory lock order consistent with InventoryService.reserve:
                # stock row first, serialized item second, avoiding stock/item deadlocks.
                item_hint = await self.session.get(ProductItem, line.item_id)
                if item_hint is None or item_hint.location_id is None or item_hint.variant_id != line.variant_id:
                    raise SalesError(
                        f"کالای فاکتور (شناسه {line.item_id}) در موجودی آزاد نیست؛ بازگردانی ایمن انجام نشد"
                    )
                stock = await self.inventory.repo.get_stock(
                    item_hint.variant_id, item_hint.location_id, for_update=True
                )
                if stock is None:
                    raise SalesError(
                        f"رکورد موجودی کالای فاکتور (شناسه {line.item_id}) پیدا نشد؛ بازگردانی ایمن انجام نشد"
                    )
                item = await self.session.scalar(
                    select(ProductItem).where(ProductItem.id == line.item_id).with_for_update().execution_options(populate_existing=True)
                )
                if (item is None or item.status != ProductItemStatus.IN_STOCK
                        or item.location_id != item_hint.location_id
                        or item.variant_id != line.variant_id):
                    raise SalesError(
                        f"کالای فاکتور (شناسه {line.item_id}) در موجودی آزاد نیست؛ بازگردانی ایمن انجام نشد"
                    )
                reservation = await self.inventory.reserve(
                    StockReservationCreate(
                        item_id=item.id,
                        variant_id=item.variant_id,
                        location_id=item.location_id,
                        reference_type="sales_invoice",
                        reference_id=invoice.id,
                        reference_code=invoice.number,
                        quantity=1,
                        created_by=user_id,
                    ),
                    commit=False,
                )
                new_reservations.append({"line_id": line.id, "reservation_id": reservation.id})
                line.reservation_id = reservation.id
                line.location_id = item.location_id
            before_status = invoice.status
            invoice.status = "draft"
            invoice.confirmed_by = None
            invoice.confirmed_at = None
            await self.accounting.log_audit(
                user_id=user_id,
                action="sales.invoice.reopen_cancelled",
                entity_type="sales_invoice",
                entity_id=invoice.id,
                source_ref=invoice.number,
                before_data={"status": before_status},
                after_data={
                    "status": "draft",
                    "reason": reason.strip(),
                    "new_reservations": new_reservations,
                    "accounting_journals_rewritten": False,
                },
            )
            await self.session.commit()
            await self.session.refresh(invoice)
            return invoice
        except (InventoryConflictError, ValueError) as exc:
            await self.session.rollback()
            if isinstance(exc, SalesError):
                raise
            raise SalesError(str(exc)) from exc
        except Exception:
            await self.session.rollback()
            raise

    async def create_return(self, invoice_id: int, p: SalesReturnCreate, user_id: int) -> SalesReturn:
        invoice = await self.session.scalar(select(SalesInvoice).where(SalesInvoice.id == invoice_id).with_for_update())
        if invoice is None: raise SalesError("فاکتور پیدا نشد")
        if invoice.status not in {"shipped", "partially_returned"}: raise SalesError("فقط فاکتور ارسال‌شده قابل برگشت است")
        await self.session.refresh(invoice, ["lines"])
        line_map={x.id:x for x in invoice.lines}
        if len({x.invoice_line_id for x in p.lines}) != len(p.lines): raise SalesError("ردیف برگشت تکراری است")
        ret=SalesReturn(number=await next_document_number(self.session,"RET"),invoice_id=invoice.id,reason=p.reason,total_refund=Decimal("0"),created_by=user_id)
        self.session.add(ret); await self.session.flush()
        total_refund=Decimal("0"); total_cogs=Decimal("0")
        repo=InventoryRepository(self.session); warranty_service=WarrantyService(self.session)
        for req in p.lines:
            line=line_map.get(req.invoice_line_id)
            if line is None: raise SalesError("ردیف انتخاب‌شده متعلق به این فاکتور نیست")
            already=await self.session.scalar(select(SalesReturnLine.id).where(SalesReturnLine.invoice_line_id==line.id))
            if already is not None: raise SalesError(f"ردیف {line.id} قبلاً برگشت شده است")
            item=await self.session.scalar(select(ProductItem).where(ProductItem.id==line.item_id).with_for_update())
            if item is None or item.status != ProductItemStatus.SOLD: raise SalesError("واحد کالا در وضعیت فروخته‌شده نیست")
            location=await self.session.get(Location,req.location_id)
            if location is None or not location.is_active: raise SalesError("قفسه برگشت معتبر نیست")
            stock=await repo.get_stock(line.variant_id,req.location_id,for_update=True)
            if stock is None: stock=await repo.create_stock(line.variant_id,req.location_id)
            before=stock.quantity; stock.quantity+=1
            item.status=ProductItemStatus.IN_STOCK; item.location_id=req.location_id; item.warehouse_id=location.warehouse_id; item.moved_out_at=None; item.sold_at=None
            await repo.add_movement(
                item_id=item.id,
                variant_id=line.variant_id,
                location_id=req.location_id,
                type=StockMovementType.IN,
                quantity=1,
                qty_before=before,
                qty_after=stock.quantity,
                reference_type="sales_return",
                reference_id=ret.id,
                external_reference=ret.number,
                reason=p.reason or "sales_return",
                channel_id=invoice.channel_id,
                unit_list_price=line.unit_list_price,
                unit_sale_price=line.unit_sale_price,
                discount_total=-(Decimal(line.unit_list_price) - Decimal(line.unit_sale_price)),
                line_total=-Decimal(line.line_total),
                unit_cost_snapshot=line.unit_cost_snapshot,
                created_by=user_id,
            )
            warranty=await warranty_service.get_by_item(item.id,for_update=True)
            if warranty is not None: warranty.status="returned"
            cost=Decimal(line.unit_cost_snapshot or 0); refund=Decimal(line.line_total)
            self.session.add(SalesReturnLine(return_id=ret.id,invoice_line_id=line.id,item_id=item.id,location_id=req.location_id,refund_amount=refund,unit_cost_snapshot=cost))
            total_refund+=refund; total_cogs+=cost
        ret.total_refund=total_refund
        if total_refund>0:
            await self.accounting.auto_post(user_id=user_id,description=f"برگشت از فروش {ret.number}",source_type="sales_return",source_id=ret.id,source_ref=ret.number,debit_code="4100",credit_code="1200",amount=total_refund,cost_center_code="SALES",commit=False)
        if total_cogs>0:
            await self.accounting.auto_post(user_id=user_id,description=f"برگشت بهای تمام‌شده {ret.number}",source_type="sales_return_cogs",source_id=ret.id,source_ref=ret.number,debit_code="1320",credit_code="5100",amount=total_cogs,cost_center_code="FG",commit=False)
        # Flush return lines first, then count from the database.  The old implementation
        # added len(p.lines) after an autoflush and could mark a partial return as complete.
        await self.session.flush()
        returned_count = int(
            await self.session.scalar(
                select(func.count(SalesReturnLine.id))
                .join(SalesReturn, SalesReturn.id == SalesReturnLine.return_id)
                .where(SalesReturn.invoice_id == invoice.id)
            )
            or 0
        )
        invoice.status = "returned" if returned_count >= len(invoice.lines) else "partially_returned"
        await self.accounting.log_audit(user_id=user_id,action="sales.return",entity_type="sales_return",entity_id=ret.id,source_ref=ret.number,after_data={"invoice":invoice.number,"refund":str(total_refund),"cogs":str(total_cogs)})
        try:
            await self.session.commit(); await self.session.refresh(ret); return ret
        except IntegrityError as exc:
            await self.session.rollback(); raise SalesError("یکی از ردیف‌های انتخاب‌شده قبلاً برگشت شده است") from exc

    async def catalog_feed(self, channel_id: int):
        channel=await self.session.get(SalesChannel,channel_id)
        if channel is None or not channel.is_active: raise SalesError("کانال فروش معتبر نیست")
        variants=list((await self.session.scalars(select(ProductVariant).where(ProductVariant.is_active.is_(True)).order_by(ProductVariant.id))).all())
        rows=[]; now=datetime.now(timezone.utc)
        for variant in variants:
            available=int(await self.session.scalar(select(func.coalesce(func.sum(Stock.quantity),0)).where(Stock.variant_id==variant.id)) or 0)
            list_price,sale_price=await self.inventory._resolve_sale_price(variant.id,channel_id,now)
            rows.append({"variant_id":variant.id,"sku":variant.sku,"available_quantity":available,"list_price":list_price,"sale_price":sale_price})
        return rows
