from __future__ import annotations

from sqlalchemy import or_

from app.modules.sales.model import SalesInvoice, SalesReturn
from app.modules.sales.search_utils import search_digit_variants


def _escaped_contains(value: str) -> str:
    """Build a literal substring LIKE pattern (escape user-supplied wildcards)."""
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def invoice_search_conditions(query: str):
    """AND between tokens; OR across invoice number, order ref and customer fields."""
    conditions = []
    for token in query.strip().split():
        alternatives = []
        for variant in search_digit_variants(token):
            pattern = _escaped_contains(variant)
            alternatives.extend([
                SalesInvoice.number.ilike(pattern, escape="\\"),
                SalesInvoice.external_reference.ilike(pattern, escape="\\"),
                SalesInvoice.customer_name.ilike(pattern, escape="\\"),
                SalesInvoice.customer_phone.ilike(pattern, escape="\\"),
                SalesInvoice.notes.ilike(pattern, escape="\\"),
            ])
        conditions.append(or_(*alternatives))
    return conditions


def return_search_conditions(query: str):
    """Search a return and its parent invoice metadata, before pagination."""
    conditions = []
    for token in query.strip().split():
        alternatives = []
        for variant in search_digit_variants(token):
            pattern = _escaped_contains(variant)
            alternatives.extend([
                SalesReturn.number.ilike(pattern, escape="\\"),
                SalesReturn.reason.ilike(pattern, escape="\\"),
                SalesInvoice.number.ilike(pattern, escape="\\"),
                SalesInvoice.external_reference.ilike(pattern, escape="\\"),
                SalesInvoice.customer_name.ilike(pattern, escape="\\"),
                SalesInvoice.customer_phone.ilike(pattern, escape="\\"),
            ])
        conditions.append(or_(*alternatives))
    return conditions
