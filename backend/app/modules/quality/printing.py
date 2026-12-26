from __future__ import annotations

import base64
import html
import io
import math
import re
from dataclasses import dataclass, field

import qrcode


@dataclass(frozen=True)
class PrintLayout:
    label_width_mm: float = 45.0
    label_height_mm: float = 50.0
    qr_size_mm: float = 27.0
    columns: int = 4
    gap_x_mm: float = 2.0
    gap_y_mm: float = 2.0
    margin_mm: float = 8.0
    page_size: str = "A4"
    landscape: bool = False
    show_title: bool = True
    show_serial: bool = True
    qr_position: str = "top"
    text_align: str = "center"
    font_size_pt: float = 7.5
    title_text: str = "DARIO PRODUCT"
    subtitle_text: str = ""
    custom_text: str = ""
    show_product_name: bool = True
    show_variant: bool = True
    show_sku: bool = True
    show_activation_code: bool = True
    show_border: bool = True
    page_width_mm: float = 210.0
    page_height_mm: float = 297.0
    layout_mode: str = "flow"
    qr_x_mm: float = 2.0
    qr_y_mm: float = 2.0
    content_x_mm: float = 2.0
    content_y_mm: float = 2.0
    content_width_mm: float = 0.0
    content_height_mm: float = 0.0
    padding_mm: float = 2.0
    gap_mm: float = 1.5
    border_width_mm: float = 0.15
    border_radius_mm: float = 0.0
    line_height: float = 1.3
    custom_elements: list[dict] = field(default_factory=list)


def _qr_data_uri(target_url: str) -> str:
    image = qrcode.make(target_url)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


def _template_text(template: str, values: dict[str, str]) -> str:
    """Replace only the supported placeholders and HTML-escape all values."""
    pattern = re.compile(r"\{(product|variant|sku|serial|activation_code)\}")
    escaped_template = html.escape(template)
    return pattern.sub(lambda match: html.escape(values.get(match.group(1), "")), escaped_template)


def _label_html(
    serial: str,
    target_url: str,
    layout: PrintLayout,
    title: str = "DARIO PRODUCT",
    activation_code: str | None = None,
    *,
    product_name: str = "",
    variant_name: str = "",
    sku: str = "",
) -> str:
    values = {
        "product": product_name,
        "variant": variant_name,
        "sku": sku,
        "serial": serial,
        "activation_code": activation_code or "",
    }
    title_value = layout.title_text if layout.title_text is not None else title
    title_html = f"<h1>{_template_text(title_value, values)}</h1>" if layout.show_title and title_value.strip() else ""
    subtitle_html = f"<p class='subtitle'>{_template_text(layout.subtitle_text, values)}</p>" if layout.subtitle_text.strip() else ""
    details: list[str] = []
    if layout.show_product_name and product_name:
        details.append(f"<p class='product'>{html.escape(product_name)}</p>")
    if layout.show_variant and variant_name:
        details.append(f"<p class='variant'>{html.escape(variant_name)}</p>")
    if layout.show_sku and sku:
        details.append(f"<p class='sku' dir='ltr'>SKU: {html.escape(sku)}</p>")
    if layout.show_serial:
        details.append(f"<p class='serial' dir='ltr'>{html.escape(serial)}</p>")
    if layout.show_activation_code and activation_code:
        details.append(f"<p class='activation' dir='ltr'>Activation: {html.escape(activation_code)}</p>")
    custom_html = ""
    if layout.custom_text.strip():
        custom_html = f"<p class='custom'>{_template_text(layout.custom_text, values).replace(chr(10), '<br>')}</p>"
    custom_elements_html: list[str] = []
    for element in layout.custom_elements:
        text_value = _template_text(str(element.get("text", "")), values).replace(chr(10), "<br>")
        weight = "700" if element.get("bold") else "400"
        custom_elements_html.append(
            f"<div class='custom-element' style='position:absolute;left:{element['x_mm']}mm;top:{element['y_mm']}mm;"
            f"width:{element['width_mm']}mm;height:{element['height_mm']}mm;font-size:{element['font_size_pt']}pt;"
            f"text-align:{element['align']};font-weight:{weight};line-height:{layout.line_height};overflow:hidden;direction:rtl'>{text_value}</div>"
        )

    position = layout.qr_position
    direction = "row" if position in {"left", "right"} else "column"
    qr_order = 0 if position in {"left", "top", "center"} else 2
    text_order = 1
    alignment = layout.text_align
    border = f"{layout.border_width_mm}mm solid #cbd5e1" if layout.show_border and layout.border_width_mm > 0 else "none"
    if layout.layout_mode == "absolute":
        qr_style = f"position:absolute;left:{layout.qr_x_mm}mm;top:{layout.qr_y_mm}mm;"
        content_style = f"position:absolute;left:{layout.content_x_mm}mm;top:{layout.content_y_mm}mm;"
        if layout.content_width_mm > 0:
            content_style += f"width:{layout.content_width_mm}mm;"
        else:
            content_style += "right:0;"
        if layout.content_height_mm > 0:
            content_style += f"height:{layout.content_height_mm}mm;"
    else:
        qr_style = f"order:{qr_order};"
        content_style = f"order:{text_order};"
    return (
        f"<div class='label position-{position}' style='flex-direction:{direction};text-align:{alignment};border:{border};border-radius:{layout.border_radius_mm}mm'>"
        f"<img class='qr' style='{qr_style}' src='{_qr_data_uri(target_url)}' alt='QR {html.escape(serial)}'/>"
        f"<div class='label-content' style='{content_style}text-align:{alignment}'>"
        f"{title_html}{subtitle_html}{''.join(details)}{custom_html}"
        "</div>" + "".join(custom_elements_html) + "</div>"
    )


def _validate_custom_elements(layout: PrintLayout) -> None:
    if len(layout.custom_elements) > 16:
        raise ValueError("حداکثر ۱۶ جزء سفارشی قابل استفاده است")
    for element in layout.custom_elements:
        try:
            x = float(element["x_mm"])
            y = float(element["y_mm"])
            width = float(element["width_mm"])
            height = float(element["height_mm"])
            font_size = float(element["font_size_pt"])
            text_value = str(element["text"])
            align = str(element["align"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError("یکی از اجزای سفارشی ساختار معتبری ندارد") from exc
        if not all(math.isfinite(number) for number in (x, y, width, height, font_size)):
            raise ValueError("مقادیر عددی یکی از اجزای سفارشی معتبر نیست")
        if len(text_value) > 200 or min(x, y) < 0 or width < 1 or height < 1:
            raise ValueError("متن یا ابعاد یکی از اجزای سفارشی نامعتبر است")
        if x + width > layout.label_width_mm or y + height > layout.label_height_mm:
            raise ValueError("یکی از اجزای سفارشی از محدوده لیبل خارج است")
        if not 4 <= font_size <= 48 or align not in {"left", "center", "right"}:
            raise ValueError("قالب نوشتاری یکی از اجزای سفارشی نامعتبر است")


def validate_layout(layout: PrintLayout) -> None:
    _validate_custom_elements(layout)
    if not 10 <= layout.label_width_mm <= 300:
        raise ValueError("عرض لیبل باید بین ۱۰ تا ۳۰۰ میلی‌متر باشد")
    if not 10 <= layout.label_height_mm <= 300:
        raise ValueError("ارتفاع لیبل باید بین ۱۰ تا ۳۰۰ میلی‌متر باشد")
    if not 8 <= layout.qr_size_mm <= min(layout.label_width_mm, layout.label_height_mm) - 2:
        raise ValueError("اندازه QR با ابعاد لیبل سازگار نیست")
    if not 1 <= layout.columns <= 10:
        raise ValueError("تعداد ستون باید بین ۱ تا ۱۰ باشد")
    if not 0 <= layout.gap_x_mm <= 20 or not 0 <= layout.gap_y_mm <= 20:
        raise ValueError("فاصله لیبل‌ها باید بین ۰ تا ۲۰ میلی‌متر باشد")
    if not 0 <= layout.margin_mm <= 30:
        raise ValueError("حاشیه صفحه باید بین ۰ تا ۳۰ میلی‌متر باشد")
    if layout.layout_mode not in {"flow", "absolute"}:
        raise ValueError("نوع چیدمان نامعتبر است")
    if not 1.0 <= layout.line_height <= 2.5:
        raise ValueError("فاصله خطوط خارج از محدوده مجاز است")
    if not 0 <= layout.padding_mm <= 20 or not 0 <= layout.gap_mm <= 20:
        raise ValueError("فاصله داخلی یا فاصله اجزا خارج از محدوده مجاز است")
    if not 0 <= layout.border_width_mm <= 3 or not 0 <= layout.border_radius_mm <= 20:
        raise ValueError("مشخصات کادر خارج از محدوده مجاز است")
    if layout.qr_position not in {"left", "right", "top", "bottom", "center"}:
        raise ValueError("جایگاه QR نامعتبر است")
    if layout.text_align not in {"left", "center", "right"}:
        raise ValueError("تراز متن نامعتبر است")
    if not 4 <= layout.font_size_pt <= 48:
        raise ValueError("اندازه متن باید بین ۴ تا ۴۸ پوینت باشد")
    page = layout.page_size.upper()
    dimensions = {"A3": (297.0, 420.0), "A4": (210.0, 297.0), "A5": (148.0, 210.0), "LETTER": (215.9, 279.4), "LEGAL": (215.9, 355.6), "CUSTOM": (layout.page_width_mm, layout.page_height_mm)}
    if page not in dimensions:
        raise ValueError("اندازه صفحه پشتیبانی نمی‌شود")
    width, height = dimensions[page]
    if page == "CUSTOM" and not (50 <= width <= 1000 and 50 <= height <= 1000):
        raise ValueError("ابعاد کاغذ سفارشی باید بین ۵۰ تا ۱۰۰۰ میلی‌متر باشد")
    if layout.landscape:
        width, height = height, width
    needed = layout.columns * layout.label_width_mm + max(layout.columns - 1, 0) * layout.gap_x_mm
    usable = width - 2 * layout.margin_mm
    if needed > usable + 0.01:
        raise ValueError(f"{layout.columns} ستون با این عرض لیبل در صفحه جا نمی‌شود؛ عرض یا تعداد ستون را کم کنید")
    if layout.label_height_mm > height - 2 * layout.margin_mm + 0.01:
        raise ValueError("ارتفاع لیبل در فضای قابل چاپ کاغذ جا نمی‌شود")
    if layout.layout_mode == "absolute":
        if min(layout.qr_x_mm, layout.qr_y_mm, layout.content_x_mm, layout.content_y_mm) < 0:
            raise ValueError("مختصات اجزا نمی‌تواند منفی باشد")
        if layout.qr_x_mm + layout.qr_size_mm > layout.label_width_mm or layout.qr_y_mm + layout.qr_size_mm > layout.label_height_mm:
            raise ValueError("موقعیت QR باید داخل محدوده لیبل باشد")
        if layout.content_width_mm > 0 and layout.content_x_mm + layout.content_width_mm > layout.label_width_mm:
            raise ValueError("عرض بلوک اطلاعات از محدوده لیبل خارج است")
        if layout.content_height_mm > 0 and layout.content_y_mm + layout.content_height_mm > layout.label_height_mm:
            raise ValueError("ارتفاع بلوک اطلاعات از محدوده لیبل خارج است")


def _label_styles(layout: PrintLayout) -> str:
    return f"""
*{{box-sizing:border-box}}
html,body{{margin:0;padding:0;font-family:Arial,Tahoma,sans-serif}}
.label{{position:relative;width:{layout.label_width_mm}mm;height:{layout.label_height_mm}mm;padding:{layout.padding_mm}mm;display:{'block' if layout.layout_mode == 'absolute' else 'flex'};align-items:center;justify-content:center;gap:{layout.gap_mm}mm;overflow:hidden;break-inside:avoid;page-break-inside:avoid;direction:ltr}}
.qr{{width:{layout.qr_size_mm}mm;height:{layout.qr_size_mm}mm;object-fit:contain;image-rendering:pixelated;flex:0 0 auto}}
.label-content{{min-width:0;max-width:100%;flex:1 1 auto;direction:rtl;overflow:hidden;font-size:{layout.font_size_pt}pt;line-height:{layout.line_height};overflow-wrap:anywhere}}
h1{{font-size:1.2em;line-height:1.25;margin:0 0 .7mm;font-weight:700}}
p{{font-size:1em;line-height:{layout.line_height};margin:.35mm 0;overflow-wrap:anywhere}}
.subtitle{{font-size:.92em;color:#475569}}
.product{{font-weight:700}}
.sku,.serial,.activation{{font-family:Arial,Tahoma,sans-serif;font-size:.88em}}
.custom{{white-space:normal}}
"""


def single_label_page(
    serial: str,
    target_url: str,
    *,
    label_width_mm: float,
    label_height_mm: float,
    qr_size_mm: float,
    show_title: bool = True,
    show_serial: bool = True,
    activation_code: str | None = None,
    layout: PrintLayout | None = None,
    product_name: str = "",
    variant_name: str = "",
    sku: str = "",
) -> str:
    if layout is None:
        layout = PrintLayout(
            label_width_mm=label_width_mm,
            label_height_mm=label_height_mm,
            qr_size_mm=qr_size_mm,
            columns=1,
            gap_x_mm=0,
            gap_y_mm=0,
            margin_mm=0,
            page_size="A4",
            show_title=show_title,
            show_serial=show_serial,
        )
    _validate_custom_elements(layout)
    if not 10 <= label_width_mm <= 300 or not 10 <= label_height_mm <= 300:
        raise ValueError("ابعاد لیبل باید بین ۱۰ تا ۳۰۰ میلی‌متر باشد")
    if not 8 <= qr_size_mm <= min(label_width_mm, label_height_mm) - 2:
        raise ValueError("اندازه QR با ابعاد لیبل سازگار نیست")
    if layout.layout_mode not in {"flow", "absolute"}:
        raise ValueError("نوع چیدمان نامعتبر است")
    if not 4 <= layout.font_size_pt <= 48 or not 1 <= layout.line_height <= 2.5:
        raise ValueError("اندازه یا فاصله خطوط خارج از محدوده مجاز است")
    if not 0 <= layout.padding_mm <= 20 or not 0 <= layout.gap_mm <= 20:
        raise ValueError("فاصله داخلی یا فاصله اجزا خارج از محدوده مجاز است")
    if not 0 <= layout.border_width_mm <= 3 or not 0 <= layout.border_radius_mm <= 20:
        raise ValueError("مشخصات کادر خارج از محدوده مجاز است")
    if layout.layout_mode == "absolute":
        if min(layout.qr_x_mm, layout.qr_y_mm, layout.content_x_mm, layout.content_y_mm) < 0:
            raise ValueError("مختصات اجزا نمی‌تواند منفی باشد")
        if layout.qr_x_mm + qr_size_mm > label_width_mm or layout.qr_y_mm + qr_size_mm > label_height_mm:
            raise ValueError("موقعیت QR باید داخل محدوده لیبل باشد")
        if layout.content_width_mm > 0 and layout.content_x_mm + layout.content_width_mm > label_width_mm:
            raise ValueError("عرض بلوک اطلاعات از محدوده لیبل خارج است")
        if layout.content_height_mm > 0 and layout.content_y_mm + layout.content_height_mm > label_height_mm:
            raise ValueError("ارتفاع بلوک اطلاعات از محدوده لیبل خارج است")
    fragment = _label_html(
        serial,
        target_url,
        layout,
        activation_code=activation_code,
        product_name=product_name,
        variant_name=variant_name,
        sku=sku,
    )
    return f"""<!doctype html><html dir='rtl'><head><meta charset='utf-8'><title>Dario QR</title>
<style>@page{{size:{label_width_mm}mm {label_height_mm}mm;margin:0}}{_label_styles(layout)}</style>
</head><body>{fragment}<script>window.addEventListener('load',()=>window.print())</script></body></html>"""


def batch_label_page(rows: list[tuple[str, str] | tuple[str, str, str | None] | dict], layout: PrintLayout) -> str:
    validate_layout(layout)
    fragments: list[str] = []
    for row in rows:
        if isinstance(row, dict):
            serial = str(row.get("serial") or "")
            target_url = str(row.get("url") or "")
            activation = row.get("activation_code")
            product_name = str(row.get("product_name") or "")
            variant_name = str(row.get("variant_name") or "")
            sku = str(row.get("sku") or "")
        else:
            serial, target_url = row[0], row[1]
            activation = row[2] if len(row) > 2 else None
            product_name = variant_name = sku = ""
        fragments.append(_label_html(
            serial,
            target_url,
            layout,
            activation_code=activation,
            product_name=product_name,
            variant_name=variant_name,
            sku=sku,
        ))
    orientation = " landscape" if layout.landscape else " portrait"
    if layout.page_size.upper() == "CUSTOM":
        page_width, page_height = layout.page_width_mm, layout.page_height_mm
        if layout.landscape:
            page_width, page_height = page_height, page_width
        page_spec = f"{page_width}mm {page_height}mm"
    else:
        page_spec = layout.page_size.upper() + orientation
    return f"""<!doctype html><html dir='rtl'><head><meta charset='utf-8'><title>Dario QR Labels</title>
<style>@page{{size:{page_spec};margin:{layout.margin_mm}mm}}
{_label_styles(layout)}
.sheet{{display:grid;grid-template-columns:repeat({layout.columns},{layout.label_width_mm}mm);grid-auto-rows:{layout.label_height_mm}mm;column-gap:{layout.gap_x_mm}mm;row-gap:{layout.gap_y_mm}mm;align-items:start;justify-content:start}}
</style></head><body><div class='sheet'>{''.join(fragments)}</div><script>window.addEventListener('load',()=>window.print())</script></body></html>"""
