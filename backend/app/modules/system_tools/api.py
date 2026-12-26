from __future__ import annotations

import asyncio
import logging
import os
import tempfile
import zipfile
from pathlib import Path
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from fastapi.background import BackgroundTasks
from fastapi.responses import FileResponse

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import async_session_factory, engine, get_db
from app.modules.auth.dependencies import require_admin, require_panel_user, permission_codes
from app.modules.accounting.model import AuditEvent
from app.modules.user.model import User
from app.modules.system_tools.service import REPORT_TYPES, build_pdf, build_report, build_xlsx
from app.modules.system_tools.portable_backup import (
    MAX_ARCHIVE_BYTES, PortableBackupError, check_media_target, create_backup,
    restore_to_migrated_database, validate_backup,
)
from app.modules.system_tools.sql_backup import SQLBackupError, create_sql_backup
from app.core.media_storage import media_root

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/system", tags=["system"])
_restore_lock = asyncio.Lock()
_RESTORE_ADVISORY_LOCK = 735631210


def require_backup_permission(code: str):
    """Allow system admins plus users explicitly granted the requested backup permission."""
    async def dependency(user=Depends(require_panel_user)):
        permissions = permission_codes(user)
        is_system_admin = user.is_superuser or (user.role is not None and user.role.code == "admin")
        if not is_system_admin and "*" not in permissions and code not in permissions:
            raise HTTPException(403, "برای این عملیات مجوز پشتیبان دیتابیس ندارید")
        return user
    return dependency


@router.get("/backup/database", dependencies=[Depends(require_backup_permission("system.backup.create"))])
async def backup_database(background_tasks: BackgroundTasks):
    """Portable full backup: data and media, no PostgreSQL CLI tools required."""
    try:
        async with async_session_factory() as db:
            path, filename = await create_backup(db, media_root(), strict=True)
    except Exception as first_exc:
        logger.warning("Strict snapshot failed; retrying with fresh session", exc_info=first_exc)
        try:
            async with async_session_factory() as db:
                path, filename = await create_backup(db, media_root(), strict=False)
        except PortableBackupError as exc:
            logger.exception("Portable backup rejected")
            raise HTTPException(409, str(exc)) from exc
        except Exception as exc:
            logger.exception("Portable backup failed")
            raise HTTPException(500, "ساخت بکاپ ناموفق بود؛ جزئیات در لاگ بک‌اند ثبت شد") from exc
    background_tasks.add_task(_safe_unlink, path)
    return FileResponse(path, media_type="application/zip", filename=filename,
                        background=background_tasks,
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/backup/database-only", dependencies=[Depends(require_backup_permission("system.backup.create"))])
async def backup_database_only(background_tasks: BackgroundTasks):
    """One portable database-only backup; no local media or pg_dump dependency."""
    try:
        async with async_session_factory() as db:
            path, filename = await create_backup(db, media_root(), strict=True, include_media=False)
    except Exception as first_exc:
        logger.warning("Strict database-only snapshot failed; retrying", exc_info=first_exc)
        try:
            async with async_session_factory() as db:
                path, filename = await create_backup(db, media_root(), strict=False, include_media=False)
        except PortableBackupError as exc:
            logger.exception("Database-only backup rejected")
            raise HTTPException(409, str(exc)) from exc
        except Exception as exc:
            logger.exception("Database-only backup failed")
            raise HTTPException(500, "ساخت بکاپ دیتابیس ناموفق بود؛ جزئیات در لاگ بک‌اند ثبت شد") from exc
    background_tasks.add_task(_safe_unlink, path)
    return FileResponse(path, media_type="application/zip", filename=filename,
                        background=background_tasks,
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/backup/database-sql", dependencies=[Depends(require_backup_permission("system.backup.create"))])
async def backup_database_sql(background_tasks: BackgroundTasks):
    """One self-contained .sql schema+data export; no images and no pg_dump."""
    try:
        async with async_session_factory() as db:
            path, filename = await create_sql_backup(db, strict=True)
    except SQLBackupError as exc:
        logger.exception("SQL database export rejected")
        raise HTTPException(409, str(exc)) from exc
    except Exception as exc:
        logger.exception("SQL database export failed")
        raise HTTPException(500, "ساخت فایل SQL ناموفق بود؛ جزئیات در لاگ بک‌اند ثبت شد") from exc
    background_tasks.add_task(_safe_unlink, path)
    return FileResponse(path, media_type="application/sql", filename=filename,
                        background=background_tasks,
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


def _safe_unlink(path: str) -> None:
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


@router.post("/backup/restore")
async def restore_database_backup(
    response: Response,
    file: UploadFile = File(...),
    confirmation: str = Form(...),
    actor=Depends(require_backup_permission("system.backup.restore")),
    db: AsyncSession = Depends(get_db),
):
    """Replace the current Dario database from a validated portable ZIP backup.

    SQL exports are intentionally not accepted here. The operation is guarded by
    a dedicated permission, an explicit confirmation phrase, a PostgreSQL advisory
    lock, exact schema/revision checks, and one transaction for all table data.
    """
    if confirmation.strip() != "بازیابی کامل":
        raise HTTPException(422, "برای تأیید بازیابی، عبارت «بازیابی کامل» را دقیق وارد کنید")
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise HTTPException(422, "فقط فایل ZIP پشتیبان داریو قابل درون‌ریزی است؛ فایل SQL پشتیبانی نمی‌شود")

    fd, temp_name = tempfile.mkstemp(prefix="dario-panel-restore-", suffix=".zip")
    os.close(fd)
    backup_path = Path(temp_name)
    safe_filename = file.filename.replace("\\", "/").rsplit("/", 1)[-1][:100]
    try:
        size = 0
        with backup_path.open("wb") as output:
            while block := await file.read(1024 * 1024):
                size += len(block)
                if size > MAX_ARCHIVE_BYTES:
                    raise HTTPException(413, "حجم فایل پشتیبان از حد مجاز ۸ گیگابایت بیشتر است")
                output.write(block)
        await file.close()

        try:
            manifest = await run_in_threadpool(validate_backup, backup_path)
        except (PortableBackupError, zipfile.BadZipFile, OSError, ValueError) as exc:
            raise HTTPException(422, "فایل پشتیبان خراب یا نامعتبر است: " + str(exc)[:180]) from exc

        # Do not touch the database until the archive and all media targets pass checks.
        await run_in_threadpool(check_media_target, backup_path, media_root(), manifest)
        # Authentication read the current user through this request's shared DB
        # session. End that read transaction before TRUNCATE requests ACCESS EXCLUSIVE
        # locks on users and the other application tables; otherwise this request
        # could wait on its own authentication transaction until timeout.
        await db.commit()
        async with _restore_lock:
            async with engine.connect() as gate:
                # Same session-level lock as the empty-database recovery endpoint.
                await gate.execute(text("SELECT pg_advisory_lock(:lock_id)"), {"lock_id": _RESTORE_ADVISORY_LOCK})
                try:
                    result = await restore_to_migrated_database(
                        engine, backup_path, media_root(), manifest, invalidate_sessions=True
                    )
                finally:
                    await gate.execute(text("SELECT pg_advisory_unlock(:lock_id)"), {"lock_id": _RESTORE_ADVISORY_LOCK})

        # The restore replaces audit history too. Append a fresh event to the restored
        # database, retaining the actor when that user exists in the selected snapshot.
        try:
            async with async_session_factory() as audit_db:
                restored_actor_id = await audit_db.scalar(select(User.id).where(User.id == actor.id))
                audit_db.add(AuditEvent(
                    user_id=restored_actor_id,
                    action="system.backup.restore",
                    entity_type="database_backup",
                    entity_id=None,
                    source_ref=safe_filename,
                    after_data={
                        "revision": manifest["revision"],
                        "tables": len(manifest["tables"]),
                        "rows": sum(manifest["row_counts"].values()),
                        "media_files": result["media"],
                        "media_files_added": result.get("media_added", 0),
                        "includes_media": bool(manifest.get("includes_media")),
                    },
                ))
                await audit_db.commit()
        except Exception:
            logger.exception("Database restore completed but audit event could not be persisted")

        logger.warning(
            "Database backup restored by user_id=%s file=%s revision=%s tables=%s rows=%s",
            actor.id, safe_filename, manifest["revision"], len(manifest["tables"]),
            sum(manifest["row_counts"].values()),
        )
        response.delete_cookie("dario_access", path="/")
        response.delete_cookie("dario_csrf", path="/")
        return {
            "ok": True,
            **result,
            "revision": manifest["revision"],
            "row_count": sum(manifest["row_counts"].values()),
            "message": "بازیابی کامل شد. برای جلوگیری از استفاده از نشست‌های قبلی، همه کاربران باید دوباره وارد شوند.",
        }
    except HTTPException:
        raise
    except PortableBackupError as exc:
        logger.exception("Database backup restore rejected")
        raise HTTPException(409, str(exc)) from exc
    except Exception as exc:
        logger.exception("Database backup restore failed")
        raise HTTPException(500, "بازیابی انجام نشد؛ تغییرات دیتابیس در صورت خطا به‌صورت تراکنشی برگردانده می‌شوند. جزئیات در لاگ بک‌اند ثبت شد") from exc
    finally:
        await file.close()
        backup_path.unlink(missing_ok=True)


@router.get("/reports/inbound/summary", dependencies=[Depends(require_admin)])
async def inbound_report_summary(
    date_from: date = Query(..., description="شروع بازه به میلادی YYYY-MM-DD"),
    date_to: date = Query(..., description="پایان بازه به میلادی YYYY-MM-DD"),
):
    if date_from > date_to:
        raise HTTPException(422, "تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد")
    try:
        async with async_session_factory() as report_db:
            report = await build_report(
                report_db, "inbound", date_from=date_from, date_to=date_to
            )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        logger.exception("Inbound report summary failed: %s تا %s", date_from, date_to)
        raise HTTPException(500, "محاسبه گزارش ورود کالا ناموفق بود؛ جزئیات در لاگ بک‌اند ثبت شد") from exc

    def event_iso(value):
        if value is None:
            return None
        if value.tzinfo:
            return value.astimezone(timezone(timedelta(hours=3, minutes=30))).isoformat()
        return value.isoformat()

    product_items = []
    for row in report.rows:
        product_items.append({
            "name": row[1],
            "code_or_variant": row[2],
            "warehouse": row[3],
            "location": row[4],
            "source": row[5],
            "quantity": row[6],
            "unit": row[7],
            "events": row[8],
            "first_event_at": event_iso(row[9]),
            "last_event_at": event_iso(row[10]),
        })
    return {
        "date_from": date_from.isoformat(),
        "date_to": date_to.isoformat(),
        "summary": report.summary or {},
        "product_items": product_items,
    }


@router.get("/reports/{report_type}.{format}", dependencies=[Depends(require_admin)])
async def export_report(
    report_type: str,
    format: str,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
):
    if report_type not in REPORT_TYPES:
        raise HTTPException(404, "گزارش درخواستی پیدا نشد")
    if format not in {"xlsx", "pdf"}:
        raise HTTPException(400, "فرمت خروجی باید xlsx یا pdf باشد")
    if report_type == "inbound" and (date_from is None or date_to is None):
        raise HTTPException(422, "برای خروجی گزارش ورود کالا، تاریخ شروع و پایان را انتخاب کنید")
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد")

    # Use a session dedicated to the report. Authentication already performs DB
    # reads; keeping export work isolated makes failures/rollbacks predictable.
    try:
        async with async_session_factory() as report_db:
            report = await build_report(
                report_db,
                report_type,
                date_from=date_from if report_type == "inbound" else None,
                date_to=date_to if report_type == "inbound" else None,
            )
    except Exception as exc:
        logger.exception("Report data build failed: type=%s format=%s", report_type, format)
        raise HTTPException(
            500,
            "خواندن اطلاعات گزارش از دیتابیس ناموفق بود. ابتدا python -m alembic upgrade head را اجرا کنید؛ جزئیات در لاگ بک‌اند ثبت شد",
        ) from exc

    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    try:
        if format == "xlsx":
            content = build_xlsx(report)
            media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            if not content.startswith(b"PK"):
                raise RuntimeError("فایل Excel ساخته‌شده معتبر نیست")
        else:
            content = build_pdf(report)
            media_type = "application/pdf"
            # A valid PDF must start with the PDF signature and finish with an
            # EOF marker. Validate before sending so a broken/truncated payload
            # can never be downloaded with a .pdf extension.
            if not content.startswith(b"%PDF-") or b"%%EOF" not in content[-4096:]:
                raise RuntimeError("فایل PDF ساخته‌شده ناقص یا نامعتبر است")
    except RuntimeError as exc:
        logger.warning("Report renderer unavailable: type=%s format=%s error=%s", report_type, format, exc)
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        logger.exception("Report rendering failed: type=%s format=%s", report_type, format)
        raise HTTPException(500, "ساخت فایل گزارش ناموفق بود؛ جزئیات در لاگ بک‌اند ثبت شد") from exc

    period_suffix = f"-{date_from.isoformat()}-{date_to.isoformat()}" if report_type == "inbound" else ""
    filename = f"dario-{report_type}{period_suffix}-{stamp}.{format}"
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(content)),
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff",
        },
    )
