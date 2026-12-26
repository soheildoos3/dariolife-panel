from datetime import date, datetime, timezone
from decimal import Decimal

from app.modules.sales.reporting import (
    add_metrics,
    empty_metrics,
    jalali_month_key,
    serialize_metrics,
    tehran_business_date,
    tehran_range_utc,
)


def test_gregorian_to_jalali_month_boundaries_are_correct():
    # These dates straddle the Aban/Azar 1405 boundary.
    assert jalali_month_key(date(2026, 10, 23)) == "1405-08"
    assert jalali_month_key(date(2026, 11, 21)) == "1405-08"
    assert jalali_month_key(date(2026, 11, 22)) == "1405-09"
    assert jalali_month_key(date(2026, 12, 15)) == "1405-09"


def test_return_event_is_assigned_to_tehran_local_date_not_utc_date():
    # 21:00 UTC on Nov 21 is 00:30 on Nov 22 in Tehran.
    event = datetime(2026, 11, 21, 21, 0, tzinfo=timezone.utc)
    local_date = tehran_business_date(event)
    assert local_date == date(2026, 11, 22)
    assert jalali_month_key(local_date) == "1405-09"


def test_tehran_date_range_uses_inclusive_local_days_and_half_open_utc_bounds():
    start, end = tehran_range_utc(date(2026, 11, 22), date(2026, 11, 22))
    assert start == datetime(2026, 11, 21, 20, 30, tzinfo=timezone.utc)
    assert end == datetime(2026, 11, 22, 20, 30, tzinfo=timezone.utc)


def test_metrics_keep_sales_and_returns_in_separate_event_periods():
    august = empty_metrics()
    september = empty_metrics()

    add_metrics(august, quantity=1, gross=Decimal("1250000"), order_id=10)
    add_metrics(september, returned_quantity=1, returns=Decimal("1250000"), return_id=20)

    august_result = serialize_metrics(august)
    september_result = serialize_metrics(september)

    assert august_result["gross"] == "1250000"
    assert august_result["returns"] == "0"
    assert august_result["net"] == "1250000"
    assert august_result["orders"] == 1

    assert september_result["gross"] == "0"
    assert september_result["returns"] == "1250000"
    assert september_result["net"] == "-1250000"
    assert september_result["returned_quantity"] == 1
    assert september_result["return_count"] == 1
