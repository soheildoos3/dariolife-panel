from datetime import date, datetime, timezone

import pytest

from app.modules.system_tools.service import ReportData, _tehran_date_bounds, build_report, build_xlsx


class _RowsResult:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeSession:
    def __init__(self, product_rows):
        self.product_rows = product_rows
        self.calls = 0
        self.statements = []

    async def execute(self, statement):
        self.calls += 1
        self.statements.append(statement)
        # First query loads variant labels; the second loads product receipts.
        if self.calls == 1:
            return _RowsResult([])
        return _RowsResult(self.product_rows)


def test_tehran_date_bounds_are_inclusive_and_timezone_aware():
    start, end = _tehran_date_bounds(date(2026, 11, 1), date(2026, 11, 30))
    assert start.isoformat() == "2026-11-01T00:00:00+03:30"
    assert end.isoformat() == "2026-12-01T00:00:00+03:30"


def test_tehran_date_bounds_reject_reversed_range():
    with pytest.raises(ValueError, match="تاریخ شروع"):
        _tehran_date_bounds(date(2026, 11, 30), date(2026, 11, 1))


@pytest.mark.asyncio
async def test_inbound_report_aggregates_direct_and_qc_product_entries_only():
    first = datetime(2026, 11, 4, 8, 0, tzinfo=timezone.utc)
    last = datetime(2026, 11, 5, 10, 30, tzinfo=timezone.utc)
    session = _FakeSession([
        (1, "محصول الف", 11, "SKU-11", "انبار مرکزی", "قفس A", "ورود مستقیم به انبار", 12, 2, first, last),
        (1, "محصول الف", 11, "SKU-11", "انبار مرکزی", "قفس A", "ورود پس از کنترل کیفیت", 5, 1, last, last),
        (1, "محصول الف", 11, "SKU-11", "انبار مرکزی", "قفس A", "مرجوعی از فروش", 1, 1, last, last),
    ])

    report = await build_report(
        session,
        "inbound",
        date_from=date(2026, 11, 1),
        date_to=date(2026, 11, 30),
    )

    assert report.summary == {
        "products": {
            "total_quantity": 18,
            "movement_count": 4,
            "product_count": 1,
            "variant_count": 1,
            "by_source": [
                {"source": "مرجوعی از فروش", "quantity": 1, "events": 1},
                {"source": "ورود مستقیم به انبار", "quantity": 12, "events": 2},
                {"source": "ورود پس از کنترل کیفیت", "quantity": 5, "events": 1},
            ],
        },
    }
    assert len(report.rows) == 3
    assert all(row[0] == "کالای محصول" for row in report.rows)
    assert all(row[1] == "محصول الف" for row in report.rows)
    assert sorted(row[6] for row in report.rows) == [1, 5, 12]

    from sqlalchemy.dialects import postgresql
    sql = str(session.statements[1].compile(
        dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
    ))
    assert "stock_movements.event_at >= '2026-11-01 00:00:00+03:30'" in sql
    assert "stock_movements.event_at < '2026-12-01 00:00:00+03:30'" in sql
    assert "stock_movements.quantity > 0" in sql
    assert "'in', 'qc_pass'" in sql
    assert "reference_type != 'opening'" in sql
    assert "coalesce(product_items.variant_id, stock_movements.variant_id)" in sql
    assert len(session.statements) == 2


def test_inbound_report_xlsx_contains_product_summary_and_detail_header():
    report = ReportData(
        title="گزارش ورود کالا",
        columns=["محصول", "تعداد ورود"],
        rows=[["محصول الف", 17]],
        summary={
            "products": {
                "total_quantity": 17,
                "movement_count": 3,
                "product_count": 1,
                "variant_count": 1,
                "by_source": [{"source": "ورود مستقیم", "quantity": 17, "events": 3}],
            },
        },
    )
    payload = build_xlsx(report)
    assert payload.startswith(b"PK")
    from zipfile import ZipFile
    from io import BytesIO
    with ZipFile(BytesIO(payload)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode("utf-8")
    assert "ورود محصولات - تعداد واحد" in sheet
    assert "رسید مواد اولیه" not in sheet
    assert "محصول" in sheet
    assert 'ySplit="8"' in sheet


def test_inbound_report_pdf_contains_a_valid_pdf_document():
    from app.modules.system_tools.service import build_pdf

    report = ReportData(
        title="گزارش ورود کالا",
        columns=["محصول", "تعداد ورود"],
        rows=[["محصول الف", 17]],
        summary={
            "products": {
                "total_quantity": 17,
                "movement_count": 3,
                "product_count": 1,
                "variant_count": 1,
                "by_source": [{"source": "ورود مستقیم", "quantity": 17, "events": 3}],
            },
        },
    )
    payload = build_pdf(report)
    assert payload.startswith(b"%PDF-")
    assert b"%%EOF" in payload[-4096:]
