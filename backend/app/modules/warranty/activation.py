"""Separate non-enumerable proof printed on the physical warranty label.

A checksum serial identifies a unit but is NOT evidence of ownership. This
HMAC-derived code is stable across application restarts and unpredictable
without the deployment's independent durable secret. Never expose it in public GETs.
"""
import base64
import hashlib
import hmac
from app.core.config import settings


def activation_code(serial: str) -> str:
    key = settings.WARRANTY_ACTIVATION_SECRET or (settings.JWT_SECRET_KEY if settings.DEBUG else None)
    if key is None:
        raise RuntimeError("WARRANTY_ACTIVATION_SECRET is required")
    digest = hmac.new(key.encode("utf-8"), serial.encode("utf-8"), hashlib.sha256).digest()
    return base64.b32encode(digest[:10]).decode("ascii").rstrip("=")  # 80-bit (16 characters)


def validate_activation_code(serial: str, provided: str) -> bool:
    return hmac.compare_digest(activation_code(serial), (provided or "").strip().upper())
