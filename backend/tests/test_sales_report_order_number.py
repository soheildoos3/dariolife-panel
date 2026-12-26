"""Regression coverage for platform order numbers in the existing sales exports."""

from datetime import datetime
from decimal import Decimal
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import create_engine

from app.modules.system_tools import service


def test_sales_export_reads_current_invoice_order_and_keeps_legacy_rows(monkeypatch):
    import asyncio

    # A tiny read-only report fixture; no production database or ORM writes.
    # Execute the actual report's SELECT statements on this SQLite connection.
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        for ddl in [
            "CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT)",
            "CREATE TABLE product_variants (id INTEGER PRIMARY KEY, product_id INTEGER, sku TEXT)",
            "CREATE TABLE sales_channels (id INTEGER PRIMARY KEY, name TEXT)",
            "CREATE TABLE sales_invoices (id INTEGER PRIMARY KEY, number TEXT, channel_id INTEGER, external_reference TEXT)",
            "CREATE TABLE sales_returns (id INTEGER PRIMARY KEY, invoice_id INTEGER)",
            """CREATE TABLE stock_movements (
                id INTEGER PRIMARY KEY, event_at DATETIME, created_at DATETIME,
                variant_id INTEGER, channel_id INTEGER, external_reference TEXT,
                reference_type TEXT, reference_id INTEGER, quantity INTEGER,
                unit_list_price NUMERIC, unit_sale_price NUMERIC,
                discount_total NUMERIC, line_total NUMERIC
            )""",
        ]:
            conn.exec_driver_sql(ddl)
        conn.exec_driver_sql("INSERT INTO products VALUES (1, 'نمونه')")
        conn.exec_driver_sql("INSERT INTO product_variants VALUES (1, 1, 'SKU-1')")
        conn.exec_driver_sql("INSERT INTO sales_channels VALUES (1, 'پلتفرم قبلی'), (2, 'پلتفرم اصلاح‌شده')")
        # Order number includes leading zeros and is over Excel's 15-digit
        # precision limit. The platform has been corrected after shipment.
        order = "000012345678901234567890"
        conn.exec_driver_sql("INSERT INTO sales_invoices VALUES (11, 'INV-11', 2, ?), (12, 'INV-12', 1, NULL)", (order,))
        conn.exec_driver_sql("INSERT INTO sales_returns VALUES (21, 11)")
        rows = [
            (1, "sales_invoice", 11, "INV-11", -1, 100),
            (2, "sales_invoice", 11, "INV-11", -1, 100),
            (3, "sales_return", 21, "RET-21", 1, -100),
            (4, "sales_invoice", 12, "INV-12", -1, 50),
            (5, "outbound", 11, "DIRECT-001", -1, 80),
            (6, "other_reference", 11, "OTHER-001", -1, 60),
            (7, "sales_invoice", 999, "INV-ORPHAN", -1, 70),
            (8, "sales_return", 11, "RET-ORPHAN", 1, -20),
            (9, "transfer", 11, "TRANSFER-1", -1, None),
        ]
        for mid, type_, ref_id, reference, quantity, amount in rows:
            conn.exec_driver_sql(
                "INSERT INTO stock_movements VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, 110, 100, 10, ?)",
                (mid, "2026-11-28 12:00:00", "2026-11-28 12:00:00", reference, type_, ref_id, quantity, amount),
            )

        class AsyncReportSession:
            async def execute(self, statement):
                return conn.execute(statement)

        async def variant_labels(_session):
            return {1: "تنوع نمونه"}

        async def movement_columns(_session, table_name):
            assert table_name == "stock_movements"
            return {"unit_list_price", "unit_sale_price", "discount_total", "line_total"}

        monkeypatch.setattr(service, "_variant_labels", variant_labels)
        monkeypatch.setattr(service, "_table_column_names", movement_columns)
        report = asyncio.run(service.build_report(AsyncReportSession(), "sales"))

        assert report.columns[5] == "شماره سفارش پلتفرم"
        assert len(report.rows) == 8  # no row loss and no duplicated movements
        assert sum(row[-1] for row in report.rows) == Decimal("340")
        assert all(len(row) == len(report.columns) for row in report.rows)
        by_ref = {}
        for row in report.rows:
            by_ref.setdefault(row[4], []).append(row)
        assert len(by_ref["INV-11"]) == 2
        for row in by_ref["INV-11"] + by_ref["RET-21"]:
            assert row[3] == "پلتفرم اصلاح‌شده"
            assert row[5] == order
        assert by_ref["RET-21"][0][-1] == Decimal("-100")
        assert by_ref["INV-12"][0][5] is None
        assert by_ref["DIRECT-001"][0][3:6] == ["پلتفرم قبلی", "DIRECT-001", "DIRECT-001"]
        assert by_ref["OTHER-001"][0][5] is None
        assert by_ref["INV-ORPHAN"][0][5] is None
        assert by_ref["RET-ORPHAN"][0][5] is None
        assert "TRANSFER-1" not in by_ref

        workbook = load_workbook(BytesIO(service.build_xlsx(report)))
        sheet = workbook.active
        assert sheet["F1"].value == "شماره سفارش پلتفرم"
        exported = [cell for cell in sheet["F"][1:] if cell.value == order]
        assert len(exported) == 3
        assert all(cell.data_type == "s" for cell in exported)
    engine.dispose()


def test_platform_order_number_pdf_and_excel_render_without_losing_text():
    order = "000012345678901234567890"
    report = service.ReportData(
        title="گزارش فروش",
        columns=["تاریخ عملیات", "محصول", "تنوع", "کانال", "مرجع", "شماره سفارش پلتفرم", "تعداد", "قیمت لیست", "قیمت فروش", "تخفیف", "جمع"],
        rows=[[datetime(2026, 11, 28), "نمونه", "پایه", "پلتفرم", "INV-11", order, 1, 100, 100, 0, 100]],
    )
    ws = load_workbook(BytesIO(service.build_xlsx(report))).active
    assert ws["F2"].value == order
    assert ws["F2"].data_type == "s"
    pdf = service.build_pdf(report)
    assert pdf.startswith(b"%PDF-")
    assert b"%%EOF" in pdf[-4096:]
