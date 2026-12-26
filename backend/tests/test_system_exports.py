from io import BytesIO

from openpyxl import load_workbook

from app.modules.system_tools.service import ReportData, _pdf_text, build_xlsx


def test_xlsx_export_is_valid_and_blocks_formula_injection():
    report = ReportData(
        title="گزارش تست",
        columns=["محصول", "تنوع"],
        rows=[["=HYPERLINK(\"https://example.com\")", "مشکی / بزرگ"]],
    )

    payload = build_xlsx(report)
    assert payload.startswith(b"PK")

    wb = load_workbook(BytesIO(payload), data_only=False)
    ws = wb.active
    assert ws.sheet_view.rightToLeft is True
    assert ws["A2"].value.startswith("'=")
    assert ws["B2"].value == "مشکی / بزرگ"


def test_pdf_text_escapes_reportlab_markup():
    value = _pdf_text("داریو & <تنوع>")
    assert "&amp;" in value
    assert "&lt;" in value
    assert "&gt;" in value


def test_backup_validation_handles_large_metadata(tmp_path):
    import gzip
    import json

    from app.modules.system_tools.service import validate_database_backup

    path = tmp_path / "backup.json.gz"
    payload = {
        "data": {"example": [{"id": 1}]},
        "metadata": {
            "format": "dario-logical-backup-v2",
            "schema": {f"table_{i}": {"columns": [{"name": "x" * 200}]} for i in range(100)},
            "sequences": [],
        },
    }
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        json.dump(payload, fh)

    validate_database_backup(str(path))
