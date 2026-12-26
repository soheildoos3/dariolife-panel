"""Regression coverage for combinations, large histories and return semantics."""
from datetime import date, datetime, timezone
from decimal import Decimal
from importlib import import_module
from pathlib import Path

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, func, select

from app.modules.sales.list_filters import (
    SalesFilters, history_order, invoice_conditions, return_conditions, return_day_start,
)
from app.modules.sales.model import SalesInvoice, SalesReturn


@pytest.fixture
def history():
    # Register model relationships, but use only a small SQLite fixture (no live DB).
    modules = Path(__file__).resolve().parents[1] / "app" / "modules"
    for model in sorted(modules.glob("*/model.py")):
        import_module(f"app.modules.{model.parent.name}.model")
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        for ddl in [
            "CREATE TABLE sales_invoices (id INTEGER PRIMARY KEY, number TEXT, channel_id INTEGER, status TEXT, invoice_date DATE, total_amount NUMERIC, customer_name TEXT, customer_phone TEXT, external_reference TEXT, notes TEXT)",
            "CREATE TABLE sales_invoice_lines (id INTEGER PRIMARY KEY, invoice_id INTEGER, variant_id INTEGER, location_id INTEGER)",
            "CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER)",
            "CREATE TABLE locations (id INTEGER PRIMARY KEY, warehouse_id INTEGER)",
            "CREATE TABLE sales_returns (id INTEGER PRIMARY KEY, number TEXT, invoice_id INTEGER, reason TEXT, total_refund NUMERIC, created_at DATETIME)",
            "CREATE TABLE sales_return_lines (id INTEGER PRIMARY KEY, return_id INTEGER, invoice_line_id INTEGER, location_id INTEGER)",
        ]:
            conn.exec_driver_sql(ddl)
        for i in range(1, 1601):
            conn.exec_driver_sql(
                "INSERT INTO sales_invoices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (i, f"INV-{i}", 9 if i == 1 else 2, "partially_returned" if i == 1 else "shipped",
                 "2026-11-28", 150 if i == 1 else 500, "نمونه", "09121234567",
                 "OLD-۱۲۳" if i == 1 else f"REF-{i}", None),
            )
        conn.exec_driver_sql("INSERT INTO product_variants VALUES (1, 10), (2, 20)")
        conn.exec_driver_sql("INSERT INTO locations VALUES (1, 100), (2, 200), (3, 300)")
        conn.exec_driver_sql("INSERT INTO sales_invoice_lines VALUES (1, 1, 1, 1), (2, 1, 1, 1), (3, 1, 2, 2)")
        # Only product 10 is returned, to warehouse 300 instead of 100.
        conn.exec_driver_sql("INSERT INTO sales_returns VALUES (1, 'RET-1', 1, 'نمونه', 80, '2026-11-27 20:30:00.000000'), (2, 'RET-2', 1, 'نمونه', 40, '2026-11-28 20:29:59.999999'), (3, 'RET-3', 1, 'نمونه', 30, '2026-11-28 20:30:00.000000')")
        conn.exec_driver_sql("INSERT INTO sales_return_lines VALUES (1, 1, 1, 3), (2, 1, 2, 3), (3, 2, 1, 3), (4, 3, 2, 3)")
        yield conn
    engine.dispose()


def invoice_ids(conn, filters, limit=30, offset=0):
    return conn.execute(select(SalesInvoice.id).where(*invoice_conditions(filters))
                        .order_by(*history_order(filters, SalesInvoice.id, SalesInvoice.total_amount))
                        .offset(offset).limit(limit)).scalars().all()


def return_ids(conn, filters):
    return conn.execute(select(SalesReturn.id).join(SalesInvoice, SalesInvoice.id == SalesReturn.invoice_id)
                        .where(*return_conditions(filters))
                        .order_by(*history_order(filters, SalesReturn.id, SalesReturn.total_refund))).scalars().all()


def test_search_combined_with_filters_finds_very_old_invoice(history):
    assert 1 not in invoice_ids(history, SalesFilters())
    assert invoice_ids(history, SalesFilters(q="OLD-123", channel_id=9, status="partially_returned",
                                             date_from=date(2026, 11, 28), date_to=date(2026, 11, 28),
                                             product_id=10, warehouse_id=100,
                                             amount_min=Decimal("100"), amount_max=Decimal("150"))) == [1]


def test_multiple_matching_lines_do_not_duplicate_count_or_amount(history):
    conditions = invoice_conditions(SalesFilters(product_id=10, warehouse_id=100))
    assert history.execute(select(func.count(SalesInvoice.id), func.sum(SalesInvoice.total_amount))
                           .where(*conditions)).one() == (1, Decimal("150"))
    assert invoice_ids(history, SalesFilters(product_id=10, warehouse_id=200)) == []


def test_return_matches_actual_return_item_and_destination_not_invoice_other_lines(history):
    filters = SalesFilters(q="OLD-123", channel_id=9, product_id=10, warehouse_id=300)
    assert return_ids(history, filters) == [3, 2, 1]
    assert return_ids(history, SalesFilters(product_id=20)) == []
    assert return_ids(history, SalesFilters(warehouse_id=100)) == []


def test_return_date_uses_tehran_day_and_includes_end_of_day(history):
    filters = SalesFilters(date_from=date(2026, 11, 28), date_to=date(2026, 11, 28))
    assert return_ids(history, filters) == [2, 1]
    count, total = history.execute(
        select(func.count(SalesReturn.id), func.sum(SalesReturn.total_refund))
        .select_from(SalesReturn).join(SalesInvoice, SalesInvoice.id == SalesReturn.invoice_id)
        .where(*return_conditions(filters))
    ).one()
    assert (count, total) == (2, Decimal("120"))
    assert return_day_start(date(2026, 11, 28)) == datetime(2026, 11, 27, 20, 30, tzinfo=timezone.utc)


def test_sort_and_pagination_remain_deterministic(history):
    assert invoice_ids(history, SalesFilters(sort="oldest"), limit=2) == [1, 2]
    assert invoice_ids(history, SalesFilters(sort="amount_desc"), limit=2, offset=1) == [1599, 1598]
    assert invoice_ids(history, SalesFilters(sort="amount_asc"), limit=2) == [1, 1600]


@pytest.mark.parametrize("extra", [
    {"date_from": date(2026, 11, 29), "date_to": date(2026, 11, 28)},
    {"amount_min": Decimal("150"), "amount_max": Decimal("140")},
    {"status": "not-a-status"},
])
def test_api_rejects_invalid_filters(extra):
    from app.modules.sales.api import sales_list_filters
    defaults = dict(q="", channel_id=None, status=None, date_from=None, date_to=None,
                    product_id=None, warehouse_id=None, amount_min=None, amount_max=None, sort="newest")
    with pytest.raises(HTTPException) as exc:
        sales_list_filters(**(defaults | extra))
    assert exc.value.status_code == 422
