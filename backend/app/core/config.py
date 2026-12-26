from pathlib import Path
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
ENV_FILE = BACKEND_DIR / ".env"

class Settings(BaseSettings):
    DATABASE_URL: str
    DEBUG: bool = False
    MEDIA_DIR: Path = Path("storage/media")
    MAX_IMAGE_SIZE_MB: int = 10
    JWT_SECRET_KEY: str = "change-me-in-production"
    BOOTSTRAP_TOKEN: str | None = None   # installer-only; remove after first admin is created
    WARRANTY_ACTIVATION_SECRET: str | None = None # durable separate HMAC key, never rotate without planning

    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_MINUTES: int = 60
    COOKIE_SECURE: bool = False
    CORS_ORIGINS: str = "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:5174,http://localhost:5174"
    WARRANTY_BASE_URL: str = "http://127.0.0.1:5174/warranty"
    PANEL_BASE_URL: str = "http://127.0.0.1:5173"
    WARRANTY_TIMEZONE: str = "Asia/Tehran"
    ATTENDANCE_TIMEZONE: str = "Asia/Tehran"
    WARRANTY_REFRESH_SECONDS: int = 3600
    REPORT_FONT_PATH: Path | None = None

    @field_validator("BOOTSTRAP_TOKEN", mode="before")
    @classmethod
    def normalize_bootstrap_token(cls, value):
        # An empty BOOTSTRAP_TOKEN= in .env means setup is disabled,
        # not an invalid one-character secret.
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_security(self):
        if not self.DEBUG and (self.JWT_SECRET_KEY == "change-me-in-production" or len(self.JWT_SECRET_KEY) < 32):
            raise ValueError("JWT_SECRET_KEY must be a strong value of at least 32 characters outside DEBUG mode")
        if not self.DEBUG and (not self.WARRANTY_ACTIVATION_SECRET or len(self.WARRANTY_ACTIVATION_SECRET) < 32):
            raise ValueError("WARRANTY_ACTIVATION_SECRET must be set to >=32 characters in production")
        if not self.DEBUG and self.WARRANTY_ACTIVATION_SECRET == self.JWT_SECRET_KEY:
            raise ValueError("JWT and warranty activation secrets must be different")
        if self.BOOTSTRAP_TOKEN is not None and len(self.BOOTSTRAP_TOKEN) < 32:
            raise ValueError("BOOTSTRAP_TOKEN must have at least 32 characters")
        if not self.DEBUG and not self.COOKIE_SECURE:
            raise ValueError("COOKIE_SECURE must be true in production (HTTPS required)")
        if self.ACCESS_TOKEN_MINUTES < 5 or self.ACCESS_TOKEN_MINUTES > 1440:
            raise ValueError("ACCESS_TOKEN_MINUTES must be between 5 and 1440")
        return self

    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")
settings = Settings()
