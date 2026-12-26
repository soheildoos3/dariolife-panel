from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.config import ENV_FILE, Settings
from app.modules.auth.schemas import BootstrapRequest


def test_backend_env_file_is_anchored_to_backend_directory():
    assert ENV_FILE == Path(__file__).resolve().parents[1] / ".env"


def test_empty_bootstrap_token_disables_setup_without_invalidating_settings():
    settings = Settings(
        DATABASE_URL="postgresql+asyncpg://user:pass@127.0.0.1/db",
        DEBUG=True,
        BOOTSTRAP_TOKEN="",
    )
    assert settings.BOOTSTRAP_TOKEN is None


def test_bootstrap_token_is_trimmed_and_requires_minimum_length():
    settings = Settings(
        DATABASE_URL="postgresql+asyncpg://user:pass@127.0.0.1/db",
        DEBUG=True,
        BOOTSTRAP_TOKEN=f"  {'x' * 48}  ",
    )
    assert settings.BOOTSTRAP_TOKEN == "x" * 48
    with pytest.raises(ValidationError):
        Settings(
            DATABASE_URL="postgresql+asyncpg://user:pass@127.0.0.1/db",
            DEBUG=True,
            BOOTSTRAP_TOKEN="too-short",
        )


def test_bootstrap_schema_accepts_legacy_body_token():
    payload = BootstrapRequest(
        username="admin",
        full_name="مدیر سیستم",
        password="strong-password",
        setup_token="x" * 48,
    )
    assert payload.setup_token == "x" * 48
