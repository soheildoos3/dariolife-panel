from pathlib import Path

from app.modules.warranty.urls import dynamic_qr_destination, qr_resolver_url


def test_printed_qr_uses_stable_resolver_and_encodes_serial():
    serial = "2026-12-26-000123-4"
    assert qr_resolver_url(serial, None, "https://panel.example.com/") == (
        "https://panel.example.com/q/2026-12-26-000123-4"
    )


def test_local_default_warranty_destination_uses_same_host_public_route():
    serial = "2026-12-26-000123-4"
    destination = dynamic_qr_destination(
        serial,
        "http://localhost:5174/warranty",
        None,
        "https://panel.example.com/",
    )
    assert destination == "https://panel.example.com/warranty/2026-12-26-000123-4"


def test_custom_qr_destination_template_keeps_encoded_serial():
    destination = dynamic_qr_destination(
        "SERIAL/123",
        "https://warranty.example.com/warranty",
        "https://store.example.com/product/{serial}",
        "https://panel.example.com/",
    )
    assert destination == "https://store.example.com/product/SERIAL%2F123"


def test_frontend_nginx_routes_qr_to_api_and_local_warranty_path_to_public_app():
    root = Path(__file__).resolve().parents[2]
    panel = (root / "dario-panel" / "nginx.conf").read_text()
    warranty = (root / "dario-warranty" / "nginx.conf").read_text()

    assert "location ^~ /q/" in panel
    assert "location ^~ /q/" in warranty
    assert "location ^~ /warranty/" in panel
    assert "proxy_pass $warranty_frontend;" in panel
    assert "location ^~ /product/" in panel
