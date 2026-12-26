from datetime import datetime, timedelta, timezone
import secrets
import jwt
from pwdlib import PasswordHash
from app.core.config import settings

password_hash = PasswordHash.recommended()

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return password_hash.verify(plain_password, hashed_password)

def get_password_hash(password: str) -> str:
    return password_hash.hash(password)

def create_access_token(user_id: int, session_version: int = 0) -> str:
    now = datetime.now(timezone.utc)
    payload = {"sub": str(user_id), "ver": session_version, "iat": int(now.timestamp()), "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_MINUTES)).timestamp())}
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)

def decode_access_claims(token: str) -> tuple[int, int]:
    payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    return int(payload["sub"]), int(payload.get("ver", -1))


def decode_access_token(token: str) -> int:
    """Compatibility helper; authenticated paths MUST validate session_version."""
    return decode_access_claims(token)[0]

def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)
