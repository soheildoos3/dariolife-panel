from __future__ import annotations


def search_digit_variants(value: str) -> list[str]:
    """Return Latin, Persian and Arabic digit variants for robust order lookup."""
    latin = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    normalized = value.translate(latin)
    persian = normalized.translate(str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹"))
    arabic = normalized.translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
    return list(dict.fromkeys(x for x in (value, normalized, persian, arabic) if x))
