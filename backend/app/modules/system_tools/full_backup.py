"""Complete PostgreSQL + local media backup for Dario.

Uses PostgreSQL's native custom dump format rather than JSON metadata. Restore is
an OFFLINE command (must run while the web app is stopped), so an empty database
with no auth tables can be restored without logging into the application.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy.engine import make_url

FORMAT = "dario-postgres-and-media-v1"
CHUNK = 1024 * 1024


class FullBackupError(RuntimeError):
    pass


def find_postgres_program(name: str) -> str:
    explicit = os.getenv(f"DARIO_{name.upper()}_PATH")
    candidates = [explicit] if explicit else []
    bin_dir = os.getenv("PG_BIN_DIR")
    if bin_dir:
        candidates.append(str(Path(bin_dir) / (name + (".exe" if os.name == "nt" else ""))))
    found = shutil.which(name)
    if found:
        candidates.append(found)
    if os.name == "nt":
        base = Path(os.getenv("PROGRAMFILES", r"C:\Program Files")) / "PostgreSQL"
        if base.is_dir():
            for version in sorted(base.iterdir(), reverse=True):
                candidates.append(str(version / "bin" / f"{name}.exe"))
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    raise FullBackupError(
        f"ابزار {name} نصب نیست یا در PATH پیدا نشد. PostgreSQL Client Tools را نصب کنید "
        "یا مسیر فایل اجرایی را با PG_BIN_DIR مشخص کنید."
    )


def postgres_environment(url: str) -> tuple[dict[str, str], str]:
    """Return libpq connection environment; never pass a password in argv."""
    parsed = make_url(url)
    if not parsed.drivername.startswith("postgresql"):
        raise FullBackupError("پشتیبان کامل فقط برای دیتابیس PostgreSQL پشتیبانی می‌شود")
    if not parsed.database:
        raise FullBackupError("نام دیتابیس در DATABASE_URL مشخص نیست")
    env = os.environ.copy()
    for key in ("PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE", "PGOPTIONS"):
        env.pop(key, None)
    if parsed.host:
        env["PGHOST"] = parsed.host
    if parsed.port:
        env["PGPORT"] = str(parsed.port)
    if parsed.username:
        env["PGUSER"] = parsed.username
    if parsed.password is not None:
        env["PGPASSWORD"] = parsed.password
    env["PGDATABASE"] = parsed.database
    query = parsed.query
    sslmode = query.get("sslmode") or query.get("ssl")
    if isinstance(sslmode, str):
        env["PGSSLMODE"] = "require" if sslmode == "true" else "disable" if sslmode == "false" else sslmode
    if isinstance(query.get("options"), str):
        env["PGOPTIONS"] = str(query["options"])
    for key in ("sslrootcert", "sslcert", "sslkey"):
        value = query.get(key)
        if isinstance(value, str):
            env["PG" + key.upper()] = value
    return env, parsed.database


def _run(command: list[str], env: dict[str, str], *, timeout: int = 3600) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise FullBackupError(f"ابزار PostgreSQL اجرا نشد یا زمان اجرا تمام شد: {type(exc).__name__}") from exc
    if result.returncode:
        # PostgreSQL diagnostics can contain sensitive host/db details: log locally only.
        detail = (result.stderr or result.stdout).strip()[-1000:]
        raise FullBackupError(f"فرایند {Path(command[0]).name} ناموفق بود: {detail}")
    return result


def _file_prefix(path: Path, size: int) -> bytes:
    with path.open("rb") as fh:
        return fh.read(size)


def _hash_file(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    count = 0
    with path.open("rb") as fh:
        while chunk := fh.read(CHUNK):
            digest.update(chunk)
            count += len(chunk)
    return digest.hexdigest(), count


def _write_member(archive: zipfile.ZipFile, source: Path, member_name: str) -> dict[str, Any]:
    digest = hashlib.sha256()
    size = 0
    with source.open("rb") as src, archive.open(member_name, "w", force_zip64=True) as dst:
        while chunk := src.read(CHUNK):
            digest.update(chunk)
            size += len(chunk)
            dst.write(chunk)
    return {"path": member_name, "sha256": digest.hexdigest(), "size_bytes": size}


def _validate_media_path(path: str) -> Path:
    if not path.startswith("media/") or "\\" in path or ":" in path or "\x00" in path:
        raise FullBackupError("مسیر فایل تصویری داخل بکاپ نامعتبر است")
    parts = PurePosixPath(path).parts
    if PurePosixPath(path).as_posix() != path:
        raise FullBackupError("مسیر فایل تصویری داخل بکاپ استاندارد نیست")
    if len(parts) < 2 or any(part in ("..", ".", "") for part in parts):
        raise FullBackupError("مسیر فایل تصویری داخل بکاپ نامعتبر است")
    return Path(*parts[1:])


def _collect_media(media_dir: Path) -> list[Path]:
    if not media_dir.exists():
        return []
    if media_dir.is_symlink():
        raise FullBackupError("مسیر اصلی عکس‌ها نباید لینک نمادین باشد")
    files = []
    for path in media_dir.rglob("*"):
        if path.is_symlink():
            raise FullBackupError("فایل لینک‌شده در پوشه تصاویر پیدا شد؛ برای امنیت بکاپ متوقف شد")
        if path.is_file():
            files.append(path)
    return sorted(files)


def create_full_backup(database_url: str, media_dir: Path) -> tuple[str, str]:
    pg_dump = find_postgres_program("pg_dump")
    pg_restore = find_postgres_program("pg_restore")
    env, _ = postgres_environment(database_url)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    filename = f"dario-full-backup-{timestamp}.zip"
    fd, target = tempfile.mkstemp(prefix="dario-full-", suffix=".zip")
    os.close(fd)
    path = Path(target)
    try:
        with tempfile.TemporaryDirectory(prefix="dario-pgdump-") as temp:
            dump = Path(temp) / "database.dump"
            _run([pg_dump, "--format=custom", "--blobs", "--no-owner", "--no-acl", "--file", str(dump)], env)
            if not dump.is_file() or dump.stat().st_size < 32 or _file_prefix(dump, 5) != b"PGDMP":
                raise FullBackupError("فایل خروجی PostgreSQL معتبر نیست")
            _run([pg_restore, "--list", str(dump)], env, timeout=180)
            with zipfile.ZipFile(path, "w", allowZip64=True) as archive:
                # Custom pg_dump is already compressed internally.
                entry = _write_member(archive, dump, "database.dump")
                media_entries = []
                for asset in _collect_media(media_dir):
                    rel = asset.relative_to(media_dir).as_posix()
                    member = "media/" + rel
                    _validate_media_path(member)
                    media_entries.append(_write_member(archive, asset, member))
                manifest = {
                    "format": FORMAT,
                    "created_at_utc": datetime.now(timezone.utc).isoformat(),
                    "postgres_archive": entry,
                    "media_files": media_entries,
                    "media_count": len(media_entries),
                    "requirements": "PostgreSQL client tools (pg_restore); restore only into an EMPTY database",
                    "secrets_included": False,
                }
                archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        validate_full_backup(path)
        return str(path), filename
    except Exception:
        path.unlink(missing_ok=True)
        raise


def _members_valid(archive: zipfile.ZipFile) -> tuple[dict[str, Any], dict[str, zipfile.ZipInfo]]:
    members = archive.infolist()
    if len(members) != len({m.filename for m in members}):
        raise FullBackupError("فایل‌های تکراری در آرشیو پشتیبان وجود دارند")
    mapping = {m.filename: m for m in members}
    if "manifest.json" not in mapping or "database.dump" not in mapping:
        raise FullBackupError("بکاپ کامل نیست: فایل manifest یا database.dump پیدا نشد")
    if any(m.is_dir() or (m.external_attr >> 16) & 0o170000 == 0o120000 for m in members):
        raise FullBackupError("آرشیو دارای پوشه یا لینک نامعتبر است")
    if any(name not in {"manifest.json", "database.dump"} and not name.startswith("media/") for name in mapping):
        raise FullBackupError("فایل غیرمنتظره در بکاپ وجود دارد")
    try:
        manifest = json.loads(archive.read("manifest.json"))
    except (json.JSONDecodeError, UnicodeError, ValueError) as exc:
        raise FullBackupError("فایل مشخصات بکاپ معتبر نیست") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise FullBackupError("نسخه فایل پشتیبان پشتیبانی نمی‌شود؛ بکاپ‌های JSON قدیمی قابل بازیابی کامل نیستند")
    database = manifest.get("postgres_archive")
    medias = manifest.get("media_files")
    if not isinstance(database, dict) or database.get("path") != "database.dump" or not isinstance(medias, list):
        raise FullBackupError("مشخصات بکاپ ناقص است")
    expected = {"database.dump"}
    for entry in medias:
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
            raise FullBackupError("فهرست تصاویر بکاپ نامعتبر است")
        _validate_media_path(entry["path"])
        expected.add(entry["path"])
    if len(expected) != len(medias) + 1 or expected != set(mapping) - {"manifest.json"}:
        raise FullBackupError("فهرست فایل‌های بکاپ با محتوا هماهنگ نیست")
    for entry in [database, *medias]:
        if (not isinstance(entry.get("size_bytes"), int) or entry["size_bytes"] < 0
                or not isinstance(entry.get("sha256"), str) or len(entry["sha256"]) != 64):
            raise FullBackupError("هش فایل‌های بکاپ نامعتبر است")
    return manifest, mapping


def validate_full_backup(path: Path) -> dict[str, Any]:
    """Verify every byte, not only the zip header. Does not access the database."""
    try:
        with zipfile.ZipFile(path, "r") as archive:
            manifest, _ = _members_valid(archive)
            for entry in [manifest["postgres_archive"], *manifest["media_files"]]:
                sha = hashlib.sha256()
                size = 0
                with archive.open(entry["path"]) as src:
                    prefix = src.read(5) if entry["path"] == "database.dump" else b""
                    if prefix and prefix != b"PGDMP":
                        raise FullBackupError("فرمت دیتابیس PostgreSQL معتبر نیست")
                    sha.update(prefix)
                    size += len(prefix)
                    while chunk := src.read(CHUNK):
                        sha.update(chunk)
                        size += len(chunk)
                if sha.hexdigest() != entry["sha256"] or size != entry["size_bytes"]:
                    raise FullBackupError("فایل بکاپ ناقص یا تغییر داده شده است: " + entry["path"])
            return manifest
    except (OSError, EOFError, zipfile.BadZipFile, zipfile.LargeZipFile, RuntimeError) as exc:
        if isinstance(exc, FullBackupError):
            raise
        raise FullBackupError("آرشیو ZIP آسیب دیده یا خواندنی نیست") from exc


def restore_into_empty_database(backup: Path, database_url: str, media_dir: Path,
                                *, confirmed_database: str, verify_only: bool = False) -> str:
    """Restore database schema/data and local media. Never overwrite existing DB tables."""
    env, dbname = postgres_environment(database_url)
    if not verify_only and confirmed_database != dbname:
        raise FullBackupError("نام دیتابیس تأییدشده با مقصد یکسان نیست؛ بازیابی لغو شد")
    manifest = validate_full_backup(backup)
    if verify_only:
        return f"بکاپ سالم است: {len(manifest['media_files'])} تصویر / فایل رسانه‌ای"
    pg_restore = find_postgres_program("pg_restore")
    # psycopg is installed in the Dario backend. Restore needs no running app.
    import psycopg
    try:
        conn_kwargs = {"dbname": dbname, "connect_timeout": 15}
        for pg_key, libpq_key in (("PGHOST", "host"), ("PGPORT", "port"), ("PGUSER", "user"),
                                  ("PGPASSWORD", "password"), ("PGSSLMODE", "sslmode")):
            if env.get(pg_key):
                conn_kwargs[libpq_key] = env[pg_key]
        with psycopg.connect(**conn_kwargs) as conn:
            with conn.cursor() as cursor:
                cursor.execute("""SELECT COUNT(*) FROM pg_class AS c
                    JOIN pg_namespace AS n ON n.oid = c.relnamespace
                    WHERE c.relkind IN ('r','p','v','m','S','f')
                      AND n.nspname NOT IN ('pg_catalog','information_schema')
                      AND n.nspname NOT LIKE 'pg_toast%'""")
                count = cursor.fetchone()[0]
                if count:
                    raise FullBackupError(
                        f"دیتابیس مقصد خالی نیست ({count} شیء). برای حفاظت از داده‌ها عملیات لغو شد. "
                        "یک دیتابیس جدید و کاملاً خالی بسازید."
                    )
    except psycopg.Error as exc:
        raise FullBackupError("اتصال به دیتابیس مقصد ممکن نشد. آدرس، دسترسی و وجود دیتابیس را بررسی کنید") from exc

    # Verify collisions BEFORE touching target database.
    media_dir = media_dir.resolve()
    with zipfile.ZipFile(backup, "r") as archive:
        for file in manifest["media_files"]:
            rel = _validate_media_path(file["path"])
            dest = media_dir / rel
            if not dest.resolve().is_relative_to(media_dir) or dest.is_symlink():
                raise FullBackupError("مسیر فایل تصویری مقصد امن نیست")
            if dest.exists() and (not dest.is_file() or _hash_file(dest)[0] != file["sha256"]):
                raise FullBackupError("فایل تصویری متفاوتی در مقصد وجود دارد: " + str(rel))
        with tempfile.TemporaryDirectory(prefix="dario-restore-") as tmp:
            path = Path(tmp) / "database.dump"
            with archive.open("database.dump") as src, path.open("wb") as out:
                shutil.copyfileobj(src, out, CHUNK)
            _run([pg_restore, "--single-transaction", "--exit-on-error", "--no-owner", "--no-acl",
                  "--clean", "--if-exists", "--dbname", dbname, str(path)], env, timeout=3600)
            # DB committed only if pg_restore exited successfully. Media files now restored.
            for file in manifest["media_files"]:
                rel = _validate_media_path(file["path"])
                destination = media_dir / rel
                if not destination.resolve().is_relative_to(media_dir) or destination.is_symlink():
                    raise FullBackupError("مسیر فایل تصویری مقصد امن نیست")
                destination.parent.mkdir(parents=True, exist_ok=True)
                if destination.exists():
                    continue
                with archive.open(file["path"]) as src:
                    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=".restore-", delete=False) as tmp_file:
                        tmp_path = Path(tmp_file.name)
                        try:
                            shutil.copyfileobj(src, tmp_file, CHUNK)
                        except Exception:
                            tmp_path.unlink(missing_ok=True)
                            raise
                    os.replace(tmp_path, destination)
                if _hash_file(destination)[0] != file["sha256"]:
                    raise FullBackupError("فایل عکس پس از بازیابی با نسخه پشتیبان مطابقت ندارد")
    return (f"بازیابی دیتابیس {dbname} کامل شد. "
            f"{len(manifest['media_files'])} فایل رسانه‌ای بررسی و بازیابی شد. "
            "قبل از شروع پنل، تنظیمات .env و نسخه کد را با بکاپ هماهنگ کنید.")
