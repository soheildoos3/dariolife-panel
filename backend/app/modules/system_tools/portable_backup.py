"""Portable application backup and guarded recovery, without PostgreSQL CLI programs.

Intentionally limited to a Dario schema produced by this application's Alembic
migrations. This is *not* a drop-in replacement for a native pg_dump of arbitrary
PostgreSQL extensions, roles or custom server objects.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import zipfile
from datetime import date, datetime, time, timezone
from decimal import Decimal
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import MetaData, inspect, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession
from sqlalchemy.sql.sqltypes import Date, DateTime, JSON, LargeBinary, Numeric, Time

from app.modules.system_tools.service import (_json_value, _live_schema_metadata,
                                               _postgres_sequence_metadata)

logger = logging.getLogger(__name__)
FORMAT = 'dario-portable-full-v1'
CHUNK = 1024 * 1024
MAX_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
MAX_MEMBERS = 150_000
MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024 * 1024
SAFE_TABLE = re.compile(r'^[A-Za-z_][A-Za-z_0-9]*$')


class PortableBackupError(ValueError):
    pass


def _check_name(name: str) -> bool:
    parts = PurePosixPath(name).parts
    return (len(parts) >= 2 or name == 'manifest.json') and all(p not in ('', '.', '..') for p in parts) and '\\' not in name and ':' not in name and '\x00' not in name and not name.startswith('/') and PurePosixPath(name).as_posix() == name


def _media_paths(media_dir: Path) -> list[Path]:
    if not media_dir.exists():
        return []
    if media_dir.is_symlink():
        raise PortableBackupError('پوشه تصاویر لینک نمادین است')
    result = []
    for f in media_dir.rglob('*'):
        if f.is_symlink():
            raise PortableBackupError('پوشه تصاویر حاوی لینک نمادین است')
        if f.is_file() and not f.name.startswith('.dario-restore-'):
            result.append(f)
    return sorted(result)


def _file_member(z: zipfile.ZipFile, src: Path, name: str) -> dict:
    sha = hashlib.sha256()
    size = 0
    with src.open('rb') as reader, z.open(name, 'w', force_zip64=True) as writer:
        while block := reader.read(CHUNK):
            writer.write(block)
            size += len(block)
            sha.update(block)
    return {'name': name, 'sha256': sha.hexdigest(), 'size': size}


def _new_output() -> Path:
    fd, path = tempfile.mkstemp(prefix='dario-portable-', suffix='.zip')
    os.close(fd)
    return Path(path)


async def create_backup(session: AsyncSession, media_dir: Path, *, strict: bool = True,
                        include_media: bool = True) -> tuple[str, str]:
    """Snapshot all live PostgreSQL tables; optionally include locally stored media.

    Both modes produce ONE portable ZIP file. Database-only backups can be
    restored from the same empty-database panel flow as full backups.
    """
    if strict:
        await session.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'))
    conn = await session.connection()
    def live_schema(sync_conn):
        inspector = inspect(sync_conn)
        tables = sorted(inspector.get_table_names(schema=None))
        return tables, _live_schema_metadata(sync_conn, tables)
    tables, schema = await conn.run_sync(live_schema)
    if 'users' not in tables or 'alembic_version' not in tables:
        raise PortableBackupError('ساختار دیتابیس آماده نیست؛ جدول کاربران یا نسخه Migration وجود ندارد')
    sequences = await _postgres_sequence_metadata(session)
    revision = await session.scalar(text('SELECT version_num FROM alembic_version LIMIT 1'))
    if not revision:
        raise PortableBackupError('نسخه Migration دیتابیس مشخص نیست')
    target = _new_output()
    entries = []
    counts = {}
    try:
        with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as z:
            for table in tables:
                if not SAFE_TABLE.fullmatch(table):
                    raise PortableBackupError(f'نام جدول پشتیبانی نمی‌شود: {table}')
                name = f'tables/{table}.jsonl'
                sha = hashlib.sha256()
                count = 0
                size = 0
                quoted = session.bind.dialect.identifier_preparer.quote(table)
                with z.open(name, 'w', force_zip64=True) as writer:
                    rows = await session.stream(text(f'SELECT * FROM {quoted}'))
                    async for row in rows.mappings():
                        raw = (json.dumps({str(k): _json_value(v) for k, v in row.items()}, ensure_ascii=False,
                                          separators=(',', ':')) + '\n').encode('utf-8')
                        writer.write(raw)
                        sha.update(raw)
                        count += 1
                        size += len(raw)
                counts[table] = count
                entries.append({'name': name, 'sha256': sha.hexdigest(), 'size': size, 'count': count})
            for media in (_media_paths(media_dir) if include_media else []):
                name = 'media/' + media.relative_to(media_dir).as_posix()
                if not _check_name(name):
                    raise PortableBackupError('مسیر تصویر نامعتبر است')
                entries.append(_file_member(z, media, name))
            manifest = {
                'format': FORMAT,
                'created_at_utc': datetime.now(timezone.utc).isoformat(),
                'revision': str(revision),
                'database_dialect': session.bind.dialect.name,
                'schema': schema,
                'sequences': sequences,
                'tables': tables,
                'row_counts': counts,
                'entries': entries,
                'compatible_with': 'same Dario application / Alembic schema revision',
                'includes_media': include_media,
                'note': ('Database data and local media' if include_media else 'Database data only') + '; .env and server configuration not included',
            }
            z.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, separators=(',', ':')))
        validate_backup(target)
        prefix = 'dario-full-' if include_media else 'dario-database-only-'
        return str(target), prefix + datetime.now().strftime('%Y%m%d-%H%M%S') + '.zip'
    except Exception:
        target.unlink(missing_ok=True)
        raise


def validate_backup(path: Path) -> dict[str, Any]:
    """Validate all archive members, size and SHA256 before any database change."""
    if path.stat().st_size > MAX_ARCHIVE_BYTES or not zipfile.is_zipfile(path):
        raise PortableBackupError('حجم یا فرمت فایل پشتیبان معتبر نیست')
    with zipfile.ZipFile(path) as z:
        members = z.infolist()
        if len(members) > MAX_MEMBERS or len(members) != len({i.filename for i in members}):
            raise PortableBackupError('تعداد فایل‌ها زیاد یا نام‌های تکراری وجود دارد')
        if sum(i.file_size for i in members) > MAX_UNCOMPRESSED_BYTES:
            raise PortableBackupError('حجم اطلاعات بازشده بکاپ بیشتر از حد مجاز است')
        if 'manifest.json' not in z.namelist() or z.getinfo('manifest.json').file_size > MAX_MANIFEST_BYTES:
            raise PortableBackupError('فایل مشخصات پشتیبان موجود نیست یا بیش از حد بزرگ است')
        for info in members:
            file_type = (info.external_attr >> 16) & 0o170000
            if not _check_name(info.filename) or info.is_dir() or file_type == 0o120000:
                raise PortableBackupError('نام فایل نامعتبر یا لینک نمادین در بکاپ وجود دارد')
        try:
            manifest = json.loads(z.read('manifest.json'))
        except (ValueError, UnicodeError) as exc:
            raise PortableBackupError('فایل مشخصات بکاپ خوانده نشد') from exc
        if not isinstance(manifest, dict) or manifest.get('format') != FORMAT:
            raise PortableBackupError('این فایل با نسخه بکاپ قابل‌بازیابی داریو سازگار نیست؛ بکاپ جدید بگیرید')
        tables = manifest.get('tables')
        entries = manifest.get('entries')
        schema = manifest.get('schema')
        if not isinstance(tables, list) or not isinstance(entries, list) or not isinstance(schema, dict):
            raise PortableBackupError('مشخصات جدول‌ها و فایل‌ها ناقص است')
        if len(tables) != len(set(tables)) or any(not isinstance(t, str) or not SAFE_TABLE.fullmatch(t) for t in tables):
            raise PortableBackupError('لیست جدول‌ها معتبر نیست')
        if not {'users', 'alembic_version'}.issubset(set(tables)) or set(schema) != set(tables):
            raise PortableBackupError('فهرست جدول‌های ضروری یا ساختار ذخیره‌شده بکاپ ناقص است')
        if manifest.get('database_dialect') != 'postgresql':
            raise PortableBackupError('این فایل پشتیبان برای PostgreSQL ساخته نشده است')
        if not isinstance(manifest.get('includes_media'), bool):
            raise PortableBackupError('وضعیت فایل‌های رسانه‌ای در مشخصات بکاپ معتبر نیست')
        expected_names = {'manifest.json'}
        table_counts = {}
        for e in entries:
            if not isinstance(e, dict):
                raise PortableBackupError('فهرست فایل‌های بکاپ خراب است')
            name = e.get('name')
            if not isinstance(name, str) or name in expected_names or not _check_name(name):
                raise PortableBackupError('فایل تکراری یا مسیر نامعتبر وجود دارد')
            if not (name.startswith('media/') or (name.startswith('tables/') and name.endswith('.jsonl'))):
                raise PortableBackupError('فایل ناشناس در پشتیبان وجود دارد')
            if name.startswith('media/') and PurePosixPath(name).suffix.lower() not in {'.jpg', '.jpeg', '.png', '.webp'}:
                raise PortableBackupError('فرمت یکی از فایل‌های رسانه‌ای پشتیبان مجاز نیست')
            if name.startswith('media/') and not manifest['includes_media']:
                raise PortableBackupError('بکاپ دیتابیس‌محور نباید شامل فایل رسانه‌ای باشد')
            expected_names.add(name)
            if name not in z.namelist():
                raise PortableBackupError('یک فایل از بکاپ حذف شده است')
            info = z.getinfo(name)
            if not isinstance(e.get('size'), int) or info.file_size != e['size']:
                raise PortableBackupError('اندازه فایل در بکاپ مغایرت دارد')
            sha = hashlib.sha256()
            lines = 0
            with z.open(name) as src:
                if name.startswith('tables/'):
                    table = name[len('tables/'):-len('.jsonl')]
                    saved = manifest['schema'].get(table)
                    if not isinstance(saved, dict) or not isinstance(saved.get('columns'), list):
                        raise PortableBackupError('مشخصات ستون‌های بکاپ ناقص است')
                    keys = {col['name'] for col in saved['columns']}
                    for line in src:
                        sha.update(line)
                        lines += 1
                        try:
                            value = json.loads(line)
                        except (UnicodeError, ValueError) as exc:
                            raise PortableBackupError('یک ردیف از بکاپ معتبر نیست') from exc
                        if not isinstance(value, dict) or set(value) != keys:
                            raise PortableBackupError('ساختار یک ردیف از بکاپ معتبر نیست')
                else:
                    for block in iter(lambda: src.read(CHUNK), b''):
                        sha.update(block)
            if sha.hexdigest() != e.get('sha256'):
                raise PortableBackupError('فایل پشتیبان تغییر کرده یا آسیب دیده است')
            if name.startswith('tables/'):
                table = name[len('tables/'):-len('.jsonl')]
                if table not in tables or table in table_counts or not isinstance(e.get('count'), int) or e['count'] != lines:
                    raise PortableBackupError('تعداد رکوردهای جدول نامعتبر است')
                table_counts[table] = lines
        if set(z.namelist()) != expected_names or set(table_counts) != set(tables):
            raise PortableBackupError('برخی فایل‌های جدول وجود ندارند یا فایل اضافی است')
        if manifest.get('row_counts') != table_counts:
            raise PortableBackupError('تعداد رکوردها با مشخصات بکاپ مطابقت ندارد')
        if not isinstance(manifest.get('revision'), str) or not manifest['revision']:
            raise PortableBackupError('نسخه دیتابیس در بکاپ مشخص نیست')
        return manifest


def _convert_value(value: Any, column) -> Any:
    if value is None:
        return None
    typ = column.type
    if isinstance(typ, (JSON, JSONB)):
        return value
    if isinstance(typ, DateTime):
        return datetime.fromisoformat(value)
    if isinstance(typ, Date):
        return date.fromisoformat(value)
    if isinstance(typ, Time):
        return time.fromisoformat(value)
    if isinstance(typ, Numeric):
        return Decimal(str(value))
    if isinstance(typ, LargeBinary):
        if not isinstance(value, dict) or value.get('__type__') != 'bytes':
            raise PortableBackupError('فرمت داده باینری معتبر نیست')
        return bytes.fromhex(value['hex'])
    return value


def _schema_matches(actual: dict, saved: dict, tables: list[str]) -> None:
    if set(actual) != set(tables):
        raise PortableBackupError('فهرست جدول‌های نسخه مقصد با بکاپ یکسان نیست؛ نسخه نرم‌افزار را هماهنگ کنید')
    for name in tables:
        actual_cols = {c['name']: c for c in actual[name]['columns']}
        saved_cols = {c['name']: c for c in saved[name]['columns']}
        if set(actual_cols) != set(saved_cols):
            raise PortableBackupError(f'ستون‌های جدول {name} با نسخه پشتیبان یکسان نیستند')
        # Different column types can silently truncate or alter business amounts.
        for col in saved_cols:
            if str(actual_cols[col]['type']) != str(saved_cols[col]['type']):
                raise PortableBackupError(f'نوع ستون {name}.{col} با بکاپ متفاوت است')


def _read_table_rows(z: zipfile.ZipFile, table: str, columns: dict[str, Any]):
    with z.open(f'tables/{table}.jsonl') as src:
        for line in src:
            try:
                row = json.loads(line)
            except (UnicodeError, ValueError) as exc:
                raise PortableBackupError(f'اطلاعات جدول {table} معتبر نیست') from exc
            if not isinstance(row, dict) or set(row) != set(columns):
                raise PortableBackupError(f'ساختار ردیف جدول {table} با ستون‌ها مطابقت ندارد')
            yield {k: _convert_value(v, columns[k]) for k, v in row.items()}


def _self_fk_sort(rows: list[dict], table) -> list[dict]:
    """Restore roots before descendants in self-referential tables (e.g. accounts)."""
    self_fk = [fk for fk in table.foreign_key_constraints if fk.referred_table.name == table.name]
    if not self_fk:
        return rows
    pk = tuple(col.name for col in table.primary_key.columns)
    by_key = {tuple(r[k] for k in pk): r for r in rows}
    if len(by_key) != len(rows):
        raise PortableBackupError('شناسه تکراری در جدول وجود دارد')
    remaining = dict(by_key)
    result = []
    while remaining:
        progressed = False
        for key, row in list(remaining.items()):
            waiting = False
            for fk in self_fk:
                referenced = {ref.column.name: row[ref.parent.name] for ref in fk.elements}
                parent_key = tuple(referenced.get(k) for k in pk)
                if all(x is not None for x in parent_key) and parent_key in remaining:
                    waiting = True
                    break
            if not waiting:
                result.append(row)
                del remaining[key]
                progressed = True
        if not progressed:
            raise PortableBackupError(f'رابطه ارجاعی حلقوی در جدول {table.name} وجود دارد')
    return result


async def schema_is_empty(engine: AsyncEngine) -> bool:
    async with engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
        return not tables


async def restore_to_migrated_database(
    engine: AsyncEngine,
    backup_path: Path,
    media_dir: Path,
    manifest: dict,
    *,
    invalidate_sessions: bool = False,
) -> dict:
    """Replace rows in an already migrated Dario schema from a validated snapshot.

    Schema/revision checks happen before TRUNCATE. All database row replacement and
    sequence restoration are atomic in one PostgreSQL transaction. Media files are
    installed before table replacement so filesystem failures cannot leave a newly
    committed database pointing at files that were never restored. A failed DB
    transaction may leave harmless unreferenced media files, but never partial DB data.
    """
    tables = manifest['tables']
    with zipfile.ZipFile(backup_path) as z:
        # Never overwrite existing media files in an in-use folder.
        await asyncio.to_thread(check_media_target, backup_path, media_dir, manifest)
        async with engine.begin() as conn:
            def prepare(sync_conn):
                inspector = inspect(sync_conn)
                names = sorted(inspector.get_table_names())
                actual = _live_schema_metadata(sync_conn, names)
                _schema_matches(actual, manifest['schema'], tables)
                m = MetaData()
                m.reflect(bind=sync_conn)
                return m
            metadata = await conn.run_sync(prepare)
            revision = (await conn.execute(text('SELECT version_num FROM alembic_version LIMIT 1'))).scalar_one_or_none()
            if revision != manifest['revision']:
                raise PortableBackupError('نسخه Migration مقصد با فایل بکاپ یکسان نیست')
            # The archive has already been fully validated. Restore missing media
            # before touching table rows; conflicting same-name files were rejected
            # by check_media_target above.
            media_added = await asyncio.to_thread(_restore_media_files, z, manifest['entries'], media_dir)
            media_count = sum(1 for entry in manifest['entries'] if entry['name'].startswith('media/'))
            populated_tables = [t for t in metadata.sorted_tables if t.name != 'alembic_version']
            if populated_tables:
                quote = conn.dialect.identifier_preparer.quote
                targets = ', '.join(quote(t.name) for t in populated_tables)
                await conn.execute(text('TRUNCATE TABLE ' + targets + ' RESTART IDENTITY CASCADE'))
            count = 0
            for table in metadata.sorted_tables:
                name = table.name
                if name == 'alembic_version':
                    continue
                if name not in tables:
                    raise PortableBackupError(f'جدول ناشناخته: {name}')
                cols = {c.name: c for c in table.columns}
                batch = []
                if any(fk.referred_table.name == name for fk in table.foreign_key_constraints):
                    rows = _self_fk_sort(list(_read_table_rows(z, name, cols)), table)
                else:
                    rows = _read_table_rows(z, name, cols)
                for row in rows:
                    batch.append(row)
                    if len(batch) >= 300:
                        await conn.execute(table.insert(), batch)
                        count += len(batch)
                        batch.clear()
                if batch:
                    await conn.execute(table.insert(), batch)
                    count += len(batch)
                found = (await conn.execute(text(f'SELECT count(*) FROM {conn.dialect.identifier_preparer.quote(name)}'))).scalar_one()
                if found != manifest['row_counts'][name]:
                    raise PortableBackupError(f'تعداد رکوردهای بازیابی‌شده جدول {name} صحیح نیست')
            # Restore owned SERIAL/IDENTITY sequence state without assuming
            # pg_sequences.last_value is visible on every hosted PostgreSQL.
            for table in metadata.sorted_tables:
                for col in table.columns:
                    if not (col.primary_key or col.autoincrement is True):
                        continue
                    quote = conn.dialect.identifier_preparer.quote
                    qualified_table = quote(table.name)
                    owned_seq = (await conn.execute(
                        text('SELECT pg_get_serial_sequence(:table_name, :column_name)'),
                        {'table_name': qualified_table, 'column_name': col.name},
                    )).scalar_one_or_none()
                    if not owned_seq:
                        continue
                    # PostgreSQL may return a quoted schema-qualified regclass.
                    max_id = (await conn.execute(text(
                        'SELECT max(' + quote(col.name) + ') FROM ' + qualified_table
                    ))).scalar_one_or_none()
                    snapshot_seq = None
                    for row in manifest.get('sequences', []):
                        if not isinstance(row, dict):
                            continue
                        if owned_seq == ('"' + str(row.get('schemaname')).replace('"', '""') + '"."'
                                         + str(row.get('sequencename')).replace('"', '""') + '"') or owned_seq == (
                                             str(row.get('schemaname')) + '.' + str(row.get('sequencename'))):
                            snapshot_seq = row
                            break
                    last = snapshot_seq.get('last_value') if snapshot_seq else None
                    start = snapshot_seq.get('start_value', 1) if snapshot_seq else 1
                    values = [int(v) for v in (max_id, last) if v is not None]
                    new_value = max(values) if values else int(start)
                    await conn.execute(text('SELECT setval(CAST(:seq AS regclass), :value, :called)'),
                                       {'seq': owned_seq, 'value': new_value, 'called': bool(values)})
            if invalidate_sessions:
                await conn.execute(text('UPDATE users SET session_version = session_version + 1'))

        return {'rows': count, 'tables': len(tables), 'media': media_count, 'media_added': media_added}


def _restore_media_files(z: zipfile.ZipFile, entries: list[dict], media_dir: Path) -> int:
    """Atomically add validated backup media without overwriting existing files."""
    restored = 0
    for entry in entries:
        name = entry['name']
        if not name.startswith('media/'):
            continue
        target = _secure_media_destination(media_dir, name)
        if target.exists():
            if not target.is_file() or _sha_file(target) != entry['sha256']:
                raise PortableBackupError('فایل تصویری همنام اما متفاوت در مقصد وجود دارد')
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, temp_name = tempfile.mkstemp(prefix='.dario-restore-', dir=target.parent)
        temp_path = Path(temp_name)
        digest = hashlib.sha256()
        try:
            with os.fdopen(fd, 'wb') as destination, z.open(name) as source:
                while block := source.read(CHUNK):
                    destination.write(block)
                    digest.update(block)
                destination.flush()
                os.fsync(destination.fileno())
            if digest.hexdigest() != entry['sha256']:
                raise PortableBackupError('فایل رسانه‌ای هنگام بازیابی با هش بکاپ مطابقت ندارد')
            os.chmod(temp_path, 0o644)
            try:
                os.link(temp_path, target)
                restored += 1
            except FileExistsError:
                if not target.is_file() or _sha_file(target) != entry['sha256']:
                    raise PortableBackupError('فایل تصویری همنام اما متفاوت در مقصد وجود دارد')
            except OSError:
                # Fallback for filesystems without hard-link support. Exclusive
                # creation still prevents replacing a file created concurrently.
                try:
                    with temp_path.open('rb') as source, target.open('xb') as destination:
                        shutil.copyfileobj(source, destination, CHUNK)
                    restored += 1
                except FileExistsError:
                    if not target.is_file() or _sha_file(target) != entry['sha256']:
                        raise PortableBackupError('فایل تصویری همنام اما متفاوت در مقصد وجود دارد')
                except Exception:
                    target.unlink(missing_ok=True)
                    raise
        finally:
            temp_path.unlink(missing_ok=True)
    return restored


def _secure_media_destination(root: Path, name: str) -> Path:
    parts = PurePosixPath(name).parts
    if len(parts) < 2 or parts[0] != 'media' or not _check_name(name):
        raise PortableBackupError('مسیر فایل تصویری نامعتبر است')
    base = root.resolve()
    target = root.joinpath(*parts[1:])
    if not target.resolve().is_relative_to(base):
        raise PortableBackupError('مسیر تصویر خارج از پوشه رسانه است')
    cursor = target
    while cursor != root:
        if cursor.is_symlink():
            raise PortableBackupError('پوشه رسانه دارای لینک نمادین ناامن است')
        cursor = cursor.parent
    return target


def check_media_target(backup_path: Path, media_dir: Path, manifest: dict) -> None:
    if media_dir.is_symlink():
        raise PortableBackupError('پوشه ذخیره عکس‌ها نباید لینک نمادین باشد')
    for entry in manifest['entries']:
        name = entry['name']
        if name.startswith('media/'):
            target = _secure_media_destination(media_dir, name)
            if target.exists() and (not target.is_file() or _sha_file(target) != entry['sha256']):
                raise PortableBackupError('فایل تصویری همنام اما متفاوت در مقصد وجود دارد')


def _sha_file(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open('rb') as reader:
        while block := reader.read(CHUNK):
            sha.update(block)
    return sha.hexdigest()


def migrate_empty_db() -> None:
    """Run the installed Alembic migrations programmatically, not a CLI script."""
    from alembic import command
    from alembic.config import Config
    backend = Path(__file__).resolve().parents[3]
    cfg = Config(str(backend / 'alembic.ini'))
    command.upgrade(cfg, 'head')
