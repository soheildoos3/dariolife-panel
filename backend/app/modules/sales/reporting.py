"""Date and aggregation helpers for auditable sales analytics.

Business-date fields (such as ``sales_invoices.invoice_date``) are SQL DATE
values and must never be shifted by a timezone conversion. Operational event
timestamps (such as ``sales_returns.created_at``) are UTC-aware timestamps and
are assigned to a reporting day in Tehran time.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

# Iran has observed UTC+03:30 year-round since the 2022 abolition of DST.
# A fixed offset avoids a platform-dependent tzdata requirement on Windows.
TEHRAN_TZ = timezone(timedelta(hours=3, minutes=30), name="Asia/Tehran")


def gregorian_to_jalali(value: date) -> tuple[int, int, int]:
    """Convert a Gregorian calendar date to a Jalali (year, month, day)."""
    gy, gm, gd = value.year, value.month, value.day
    g_days_in_month = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    j_days_in_month = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, 30, 29]

    gy -= 1600
    gm -= 1
    gd -= 1

    g_day_no = 365 * gy + (gy + 3) // 4 - (gy + 99) // 100 + (gy + 399) // 400
    for month_index in range(gm):
        g_day_no += g_days_in_month[month_index]
    if gm > 1 and ((gy % 4 == 0 and gy % 100 != 0) or gy % 400 == 0):
        g_day_no += 1
    g_day_no += gd

    j_day_no = g_day_no - 79
    j_np = j_day_no // 12053
    j_day_no %= 12053

    jy = 979 + 33 * j_np + 4 * (j_day_no // 1461)
    j_day_no %= 1461
    if j_day_no >= 366:
        jy += (j_day_no - 1) // 365
        j_day_no = (j_day_no - 1) % 365

    jm_index = 0
    while jm_index < 11 and j_day_no >= j_days_in_month[jm_index]:
        j_day_no -= j_days_in_month[jm_index]
        jm_index += 1
    return jy, jm_index + 1, j_day_no + 1


def jalali_month_key(value: date) -> str:
    """Return a zero-padded Jalali month key suitable for lexical sorting."""
    year, month, _ = gregorian_to_jalali(value)
    return f"{year:04d}-{month:02d}"


def tehran_business_date(value: datetime) -> date:
    """Convert a UTC/aware timestamp to its Tehran calendar date.

    Naive database timestamps are treated as UTC for backward compatibility;
    new event timestamps should always be stored timezone-aware.
    """
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(TEHRAN_TZ).date()


def tehran_day_start_utc(value: date) -> datetime:
    """UTC instant corresponding to 00:00 at the start of a Tehran date."""
    return datetime.combine(value, time.min, tzinfo=TEHRAN_TZ).astimezone(timezone.utc)


def tehran_range_utc(start: date | None, end: date | None) -> tuple[datetime | None, datetime | None]:
    """Return a half-open UTC range for inclusive Tehran-local dates."""
    lower = tehran_day_start_utc(start) if start else None
    upper = tehran_day_start_utc(end + timedelta(days=1)) if end else None
    return lower, upper


def empty_metrics() -> dict:
    return {
        "name": "",
        "sku": None,
        "product_name": "",
        "attributes": "",
        "warehouse": "",
        "quantity": 0,
        "returned_quantity": 0,
        "gross": Decimal("0"),
        "returns": Decimal("0"),
        "orders": set(),
        "return_docs": set(),
    }


def add_metrics(
    bucket: dict,
    *,
    quantity: int = 0,
    returned_quantity: int = 0,
    gross: Decimal | int | str = Decimal("0"),
    returns: Decimal | int | str = Decimal("0"),
    order_id: int | None = None,
    return_id: int | None = None,
) -> None:
    """Add one sale or return event to a report bucket without double counting."""
    bucket["quantity"] += int(quantity or 0)
    bucket["returned_quantity"] += int(returned_quantity or 0)
    bucket["gross"] += Decimal(str(gross or 0))
    bucket["returns"] += Decimal(str(returns or 0))
    if order_id is not None:
        bucket["orders"].add(order_id)
    if return_id is not None:
        bucket["return_docs"].add(return_id)


def serialize_metrics(bucket: dict) -> dict:
    """Serialize one metrics bucket using stable decimal strings."""
    return {
        "name": bucket["name"],
        "sku": bucket["sku"],
        "product_name": bucket["product_name"],
        "attributes": bucket["attributes"],
        "warehouse": bucket["warehouse"],
        "quantity": bucket["quantity"],
        "returned_quantity": bucket["returned_quantity"],
        "net_quantity": bucket["quantity"] - bucket["returned_quantity"],
        "gross": str(bucket["gross"]),
        "returns": str(bucket["returns"]),
        "net": str(bucket["gross"] - bucket["returns"]),
        "orders": len(bucket["orders"]),
        "return_count": len(bucket["return_docs"]),
    }
