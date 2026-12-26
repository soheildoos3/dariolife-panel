import pytest

from app.modules.quality.printing import PrintLayout, batch_label_page


def test_print_template_renders_product_fields_and_supported_placeholders():
    html = batch_label_page(
        [{
            "serial": "UNIT-001",
            "url": "https://example.org/resolve/UNIT-001",
            "activation_code": "ACT-001",
            "product_name": "گوشی نمونه",
            "variant_name": "مشکی / 256GB",
            "sku": "SKU-001",
        }],
        PrintLayout(
            columns=1,
            title_text="{product}",
            subtitle_text="کد: {sku}",
            custom_text="سریال: {serial}\nتنوع: {variant}",
            qr_position="left",
            text_align="right",
        ),
    )

    assert "گوشی نمونه" in html
    assert "SKU-001" in html
    assert "UNIT-001" in html
    assert "مشکی / 256GB" in html
    assert "flex-direction:row" in html


def test_print_template_escapes_custom_html_and_rejects_invalid_layout():
    html = batch_label_page(
        [{"serial": "UNIT-002", "url": "https://example.org/resolve/UNIT-002", "product_name": "<script>alert(1)</script>"}],
        PrintLayout(columns=1, title_text="{product}", custom_text="<img src=x onerror=alert(1)>")
    )
    assert "&lt;script&gt;" in html
    assert "&lt;img" in html
    assert "<script>alert(1)</script>" not in html

    with pytest.raises(ValueError):
        batch_label_page(
            [("UNIT-003", "https://example.org/resolve/UNIT-003")],
            PrintLayout(columns=1, qr_position="invalid"),
        )


def test_custom_sheet_size_and_absolute_layout_are_rendered():
    html = batch_label_page(
        [{"serial": "UNIT-004", "url": "https://example.org/resolve/UNIT-004", "product_name": "محصول سفارشی"}],
        PrintLayout(
            label_width_mm=50,
            label_height_mm=60,
            qr_size_mm=20,
            columns=1,
            margin_mm=5,
            page_size="Custom",
            page_width_mm=100,
            page_height_mm=200,
            layout_mode="absolute",
            qr_x_mm=4,
            qr_y_mm=5,
            content_x_mm=28,
            content_y_mm=6,
            content_width_mm=20,
            content_height_mm=40,
        ),
    )

    assert "size:100mm 200mm" in html
    assert "position:absolute;left:4mm;top:5mm" in html
    assert "left:28mm;top:6mm;width:20mm;height:40mm" in html


def test_single_label_supports_custom_free_positioning():
    from app.modules.quality.printing import single_label_page

    html = single_label_page(
        "UNIT-005",
        "https://example.org/resolve/UNIT-005",
        label_width_mm=80,
        label_height_mm=60,
        qr_size_mm=22,
        layout=PrintLayout(
            label_width_mm=80,
            label_height_mm=60,
            qr_size_mm=22,
            layout_mode="absolute",
            qr_x_mm=3,
            qr_y_mm=4,
            content_x_mm=30,
            content_y_mm=5,
            content_width_mm=45,
            content_height_mm=45,
        ),
    )

    assert "size:80mm 60mm" in html
    assert "left:3mm;top:4mm" in html
    assert "left:30mm;top:5mm;width:45mm;height:45mm" in html


def test_custom_elements_are_positioned_and_html_escaped():
    html = batch_label_page(
        [{"serial": "UNIT-006", "url": "https://example.org/resolve/UNIT-006", "product_name": "کالای نمونه"}],
        PrintLayout(
            columns=1,
            label_width_mm=70,
            label_height_mm=50,
            qr_size_mm=20,
            layout_mode="absolute",
            custom_elements=[{
                "id": "x1", "text": "عنوان {product} <script>", "x_mm": 4, "y_mm": 30,
                "width_mm": 60, "height_mm": 10, "font_size_pt": 10, "align": "right", "bold": True,
            }],
        ),
    )
    assert "عنوان کالای نمونه &lt;script&gt;" in html
    assert "left:4mm;top:30mm;width:60mm;height:10mm" in html
    assert "font-weight:700" in html
    assert "<script>alert" not in html


def test_printed_warranty_qr_image_decodes_to_resolver_url():
    import base64
    import re

    from app.modules.inventory.qr_decoder import decode_qr_image_bytes

    target_url = "https://panel.example.com/q/2026-12-26-000123-4"
    html = batch_label_page(
        [{"serial": "2026-12-26-000123-4", "url": target_url}],
        PrintLayout(columns=1),
    )
    match = re.search(r"<img class='qr'[^>]+src='data:image/png;base64,([^']+)'", html)
    assert match is not None
    image_bytes = base64.b64decode(match.group(1))
    assert decode_qr_image_bytes(image_bytes) == target_url
