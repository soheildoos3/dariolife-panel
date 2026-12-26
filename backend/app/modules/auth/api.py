from datetime import datetime, timezone
import logging
import secrets
import asyncio
import os
import tempfile
import zipfile
from pathlib import Path
from fastapi import UploadFile, File
from starlette.concurrency import run_in_threadpool
from sqlalchemy import inspect
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import Header
from sqlalchemy import text

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import (
    create_access_token,
    get_password_hash,
    new_csrf_token,
    verify_password,
)
from app.db.session import get_db, engine
from app.modules.auth.dependencies import get_current_user, permission_codes
from app.modules.auth.schemas import AuthMe, BootstrapRequest, LoginRequest
from app.modules.user.constants import (
    DEFAULT_PERMISSION_DEFINITIONS,
    DEFAULT_ROLE_TEMPLATES,
)
from app.modules.user.model import Permission, Role, User
from app.modules.user.repository import UserRepository
from app.modules.user.service import UserService
from app.core.media_storage import media_root
from app.modules.system_tools.portable_backup import (MAX_ARCHIVE_BYTES, PortableBackupError,
    validate_backup, migrate_empty_db, restore_to_migrated_database, check_media_target)

router = APIRouter(prefix="/auth", tags=["auth"])
_restore_lock = asyncio.Lock()
logger = logging.getLogger(__name__)


def set_cookies(response: Response, user_id: int, session_version: int = 0):
    response.set_cookie(
        "dario_access",
        create_access_token(user_id, session_version),
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_MINUTES * 60,
        path="/",
    )
    csrf = new_csrf_token()
    response.set_cookie(
        "dario_csrf",
        csrf,
        httponly=False,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_MINUTES * 60,
        path="/",
    )


async def seed_rbac(db: AsyncSession):
    repo = UserRepository(db)

    permissions = {
        permission.code: permission for permission in await repo.list_permissions()
    }

    # Create missing permissions first
    for code, name in DEFAULT_PERMISSION_DEFINITIONS:
        if code not in permissions:
            permission = Permission(
                code=code,
                name=name,
            )
            db.add(permission)
            permissions[code] = permission

    # We need permission IDs before populating role_permissions
    await db.flush()

    for code, template in DEFAULT_ROLE_TEMPLATES.items():
        wanted = template["permissions"]

        selected_permissions = (
            list(permissions.values())
            if "*" in wanted
            else [
                permissions[permission_code]
                for permission_code in wanted
                if permission_code in permissions
            ]
        )

        role = await repo.get_role_by_code(code)

        if role is None:
            # Assign permissions while the role is still transient/new.
            # This avoids an async lazy-load.
            role = Role(
                code=code,
                name=template["name"],
                is_system=True,
                permissions=selected_permissions,
            )
            db.add(role)
        else:
            # Existing role was loaded with selectinload(Role.permissions)
            # by get_role_by_code(), so replacing the collection is safe.
            role.name = template["name"]
            role.is_system = True
            role.permissions = selected_permissions

    await db.flush()


@router.get("/bootstrap-status")
async def bootstrap_status(db: AsyncSession = Depends(get_db)):
    # The login screen must also work before Alembic creates its first table.
    connection = await db.connection()
    has_users = await connection.run_sync(lambda c: inspect(c).has_table("users"))
    return {
        "required": not has_users or await UserRepository(db).count_users() == 0,
        "setup_token_configured": bool(settings.BOOTSTRAP_TOKEN),
        "empty_database": not has_users,
    }


@router.post("/restore-empty-backup")
async def restore_empty_backup(
    file: UploadFile = File(...),
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    """Admin-less restoration is allowed ONLY with a setup secret and EMPTY database.

    Never expose this capability against a database containing any application
    table. No existing accounting, sales or users can be replaced via this URL.
    """
    if not settings.BOOTSTRAP_TOKEN:
        raise HTTPException(503, "برای بازیابی روی دیتابیس صفر، BOOTSTRAP_TOKEN را در backend/.env تنظیم کنید")
    if not x_setup_token or not secrets.compare_digest(x_setup_token.strip(), settings.BOOTSTRAP_TOKEN):
        raise HTTPException(403, "توکن راه‌اندازی معتبر نیست")
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise HTTPException(422, "فایل پشتیبان باید ZIP باشد")
    fd, temp = tempfile.mkstemp(prefix="dario-incoming-backup-", suffix=".zip")
    os.close(fd)
    path = Path(temp)
    try:
        size = 0
        with path.open("wb") as out:
            while block := await file.read(1024 * 1024):
                size += len(block)
                if size > MAX_ARCHIVE_BYTES:
                    raise HTTPException(413, "حجم فایل پشتیبان بیش از حد مجاز است")
                out.write(block)
        await file.close()
        try:
            manifest = await run_in_threadpool(validate_backup, path)
        except (PortableBackupError, zipfile.BadZipFile, OSError, ValueError) as exc:
            raise HTTPException(422, 'فایل پشتیبان خراب یا نامعتبر است: ' + str(exc)[:180]) from exc
        # Check the media target before running any schema migration.
        check_media_target(path, media_root(), manifest)
        backend = Path(__file__).resolve().parents[3]
        head = ScriptDirectory.from_config(Config(str(backend / "alembic.ini"))).get_current_head()
        if not head or head != manifest['revision']:
            raise HTTPException(409, "نسخه بکاپ با Migration نسخه فعلی داریو یکسان نیست؛ نسخه برنامه را هماهنگ کنید")
        async with _restore_lock:
            async with engine.connect() as gate:
                # Session-level advisory lock serializes concurrent restore requests
                # on different API workers on the same PostgreSQL database.
                await gate.execute(text("SELECT pg_advisory_lock(735631210)"))
                try:
                    tables = await gate.run_sync(lambda conn: inspect(conn).get_table_names())
                    if tables:
                        raise HTTPException(409, "بازیابی فقط روی دیتابیس کاملاً خالی انجام می‌شود؛ مقصد حاوی جدول است")
                    # Alembic creates every app table, key/index/check/trigger via
                    # installed migrations. No extra scripts or pg binaries.
                    await run_in_threadpool(migrate_empty_db)
                    result = await restore_to_migrated_database(engine, path, media_root(), manifest)
                finally:
                    await gate.execute(text("SELECT pg_advisory_unlock(735631210)"))
        return {"ok": True, **result, "message": "داده‌ها بازیابی شد. صفحه را تازه‌سازی و وارد شوید."}
    except HTTPException:
        raise
    except PortableBackupError as exc:
        logger.exception("Portable recovery rejected")
        raise HTTPException(409, str(exc)) from exc
    except Exception as exc:
        logger.exception("Portable recovery failed")
        raise HTTPException(500, "بازیابی کامل نشد؛ جزئیات در لاگ بک‌اند است. برای تلاش دوباره، یک دیتابیس خالی جدید بسازید") from exc
    finally:
        path.unlink(missing_ok=True)


@router.post("/bootstrap")
async def bootstrap(
    payload: BootstrapRequest, response: Response, db: AsyncSession = Depends(get_db),
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    # Header is the preferred transport. The body fallback supports an older
    # locally cached panel build while keeping the same server-side secret check.
    supplied_token = x_setup_token or payload.setup_token
    if not settings.BOOTSTRAP_TOKEN:
        logger.warning("Bootstrap rejected: BOOTSTRAP_TOKEN is not configured")
        raise HTTPException(
            status_code=503,
            detail="توکن راه‌اندازی در backend/.env تنظیم نشده است. بک‌اند را پس از تنظیم BOOTSTRAP_TOKEN دوباره اجرا کنید.",
        )
    if not supplied_token or not secrets.compare_digest(supplied_token.strip(), settings.BOOTSTRAP_TOKEN):
        logger.warning("Bootstrap rejected: setup token missing or invalid")
        raise HTTPException(status_code=403, detail="توکن راه‌اندازی ارسال‌شده معتبر نیست؛ مقدار BOOTSTRAP_TOKEN را بررسی کنید.")
    # Single installation gate even with concurrent requests to separate API workers.
    await db.execute(text("SELECT pg_advisory_xact_lock(734925101)"))
    repo = UserRepository(db)
    if await repo.count_users() != 0:
        raise HTTPException(409, "Bootstrap already completed")
    await seed_rbac(db)
    role = await repo.get_role_by_code("admin")
    user = User(
        username=payload.username,
        full_name=payload.full_name,
        email=payload.email,
        phone=payload.phone,
        password_hash=get_password_hash(payload.password),
        user_type="employee",
        panel_access=True,
        role_id=role.id if role else None,
        status="active",
        is_superuser=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    set_cookies(response, user.id, user.session_version)
    return {"ok": True}


@router.post("/login")
async def login(
    payload: LoginRequest, response: Response, db: AsyncSession = Depends(get_db)
):
    repo = UserRepository(db)
    user = await repo.get_by_identifier(payload.identifier.strip())
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "نام کاربری/ایمیل/تلفن یا رمز عبور نادرست است")
    if user.status != "active":
        raise HTTPException(403, "حساب کاربری فعال نیست")
    user.last_login_at = datetime.now(timezone.utc)
    await db.commit()
    set_cookies(response, user.id, user.session_version)
    return {"ok": True, "panel_access": user.panel_access or user.is_superuser}


@router.post("/logout")
async def logout(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    # Revoke all previously issued cookies/tokens for this user.
    user.session_version += 1
    await db.commit()
    response.delete_cookie("dario_access", path="/")
    response.delete_cookie("dario_csrf", path="/")
    return {"ok": True}


@router.get("/me", response_model=AuthMe)
async def me(user=Depends(get_current_user)):
    data = UserService(None)._serialize(user)
    return {"user": data, "permissions": sorted(permission_codes(user))}
