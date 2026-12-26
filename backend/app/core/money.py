"""Single monetary rounding policy: two decimal places, ROUND_HALF_UP.

All invoice line totals must be computed from the rounded unit sale price, and
all journal lines must agree with those persisted invoice lines.
"""
from decimal import Decimal, ROUND_HALF_UP

MONEY_QUANTUM = Decimal("0.01")


def quantize_money(value: Decimal | str | int) -> Decimal:
    return Decimal(value).quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)
