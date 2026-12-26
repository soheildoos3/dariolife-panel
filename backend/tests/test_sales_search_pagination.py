from app.modules.sales.search_utils import search_digit_variants


def test_search_digit_variants_supports_persian_arabic_and_latin_digits():
    variants = search_digit_variants("فاکتور۱۲۳")
    assert "فاکتور۱۲۳" in variants
    assert "فاکتور123" in variants
    assert "فاکتور١٢٣" in variants


def test_search_digit_variants_deduplicates_and_keeps_text():
    variants = search_digit_variants("AB-123")
    assert variants == ["AB-123", "AB-۱۲۳", "AB-١٢٣"]


def test_search_digit_variants_handles_arabic_digits():
    variants = search_digit_variants("INV-١٢٣")
    assert "INV-١٢٣" in variants
    assert "INV-123" in variants
    assert "INV-۱۲۳" in variants


def test_returns_page_schema_exposes_parent_invoice_metadata():
    from datetime import datetime, timezone
    from decimal import Decimal
    from app.modules.sales.schemas import SalesReturnPage

    payload = {
        "items": [{
            "id": 7, "number": "RET-0007", "invoice_id": 42, "reason": "اندازه نامناسب",
            "total_refund": Decimal("125000"), "created_by": 3,
            "created_at": datetime.now(timezone.utc), "lines": [],
            "invoice_number": "INV-0042", "channel_id": 2, "customer_name": "مشتری نمونه",
            "customer_phone": "09120000000", "external_reference": "PLAT-42",
        }], "total": 1, "offset": 0, "limit": 30,
    }
    page = SalesReturnPage.model_validate(payload)
    assert page.items[0].invoice_number == "INV-0042"
    assert page.items[0].external_reference == "PLAT-42"
    assert page.total == 1


def test_invoice_search_conditions_compile_to_server_side_predicates():
    from sqlalchemy import select
    from sqlalchemy.dialects import sqlite
    from app.modules.sales.model import SalesInvoice
    from app.modules.sales.search_queries import invoice_search_conditions

    statement = select(SalesInvoice).where(*invoice_search_conditions("INV ۱۲۳"))
    compiled = statement.compile(dialect=sqlite.dialect())
    sql = str(compiled).lower()
    assert "sales_invoices.number" in sql
    assert "sales_invoices.external_reference" in sql
    assert "sales_invoices.customer_phone" in sql
    assert len(compiled.params) >= 2


def test_return_search_conditions_include_parent_invoice_fields():
    from sqlalchemy import select
    from sqlalchemy.dialects import sqlite
    from app.modules.sales.model import SalesInvoice, SalesReturn
    from app.modules.sales.search_queries import return_search_conditions

    statement = select(SalesReturn, SalesInvoice).join(SalesInvoice).where(*return_search_conditions("RET-10"))
    compiled = statement.compile(dialect=sqlite.dialect())
    sql = str(compiled).lower()
    assert "sales_returns.number" in sql
    assert "sales_invoices.number" in sql
    assert "sales_invoices.external_reference" in sql


def test_search_wildcards_are_treated_literally():
    from sqlalchemy import select
    from sqlalchemy.dialects import sqlite
    from app.modules.sales.model import SalesInvoice
    from app.modules.sales.search_queries import invoice_search_conditions

    compiled = select(SalesInvoice).where(*invoice_search_conditions("a%_b")).compile(dialect=sqlite.dialect())
    assert any("\\%" in str(value) and "\\_" in str(value) for value in compiled.params.values())
