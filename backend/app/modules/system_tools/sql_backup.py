"""SQL export of Dario's PostgreSQL public schema and its table data.

A single UTF-8 .sql file for an EMPTY PostgreSQL database. This is not a
replacement for pg_dump of arbitrary databases with custom database objects.
No external PostgreSQL CLI program is invoked.
"""
from __future__ import annotations

import logging
import os
import tempfile
from datetime import datetime
from pathlib import Path

from sqlalchemy import MetaData, inspect, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.schema import AddConstraint, CreateIndex, CreateTable

logger = logging.getLogger(__name__)
SCHEMA = 'public'
BATCH_SIZE = 150


class SQLBackupError(ValueError):
    pass


def _quote(dialect, name: str) -> str:
    return dialect.identifier_preparer.quote_identifier(name)


def _schema_name(dialect, name: str) -> str:
    return _quote(dialect, SCHEMA) + '.' + _quote(dialect, name)


def _literal(value: str) -> str:
    # standard_conforming_strings=on is set in the SQL file.
    return "'" + value.replace("'", "''") + "'"


def _schema_statements(metadata: MetaData, dialect):
    """Return tables, then indexes; defer FK constraints until AFTER the data.

    This permits cyclic/self-referential relations without suppressing constraints.
    """
    tables = sorted(metadata.tables.values(), key=lambda t: t.name)
    for table in tables:
        # Reflected serials normally have nextval(server_default) AND may be
        # rendered as SERIAL by SQLAlchemy. We explicitly create the sequences
        # before the tables, and avoid having CREATE TABLE create them again.
        changed = []
        try:
            for col in table.columns:
                if col.server_default is not None and 'nextval(' in str(col.server_default.arg).lower():
                    changed.append((col, col.autoincrement))
                    col.autoincrement = False
            yield str(CreateTable(table, include_foreign_key_constraints=[]).compile(dialect=dialect)).strip() + ';\n'
        finally:
            for col, auto in changed:
                col.autoincrement = auto
    for table in tables:
        for index in sorted(table.indexes, key=lambda idx: idx.name or ''):
            yield str(CreateIndex(index).compile(dialect=dialect)).strip() + ';\n'


def _fk_statements(metadata: MetaData, dialect):
    for table in sorted(metadata.tables.values(), key=lambda t: t.name):
        for fk in sorted(table.foreign_key_constraints, key=lambda x: x.name or str(x.columns)):
            yield str(AddConstraint(fk).compile(dialect=dialect)).strip() + ';\n'


def _sequence_statement(dialect, seq: dict) -> str:
    # Numeric options come from PostgreSQL pg_sequences, not user input.
    qname = _schema_name(dialect, seq['sequencename'])
    opts = (' START WITH ' + str(int(seq['start_value'])) +
            ' INCREMENT BY ' + str(int(seq['increment_by'])) +
            ' MINVALUE ' + str(int(seq['min_value'])) +
            ' MAXVALUE ' + str(int(seq['max_value'])) +
            ' CACHE ' + str(int(seq['cache_size'])) +
            (' CYCLE' if seq['cycle'] else ' NO CYCLE'))
    return 'CREATE SEQUENCE ' + qname + opts + ';\n'


async def create_sql_backup(db: AsyncSession, *, strict: bool = True) -> tuple[str, str]:
    """Export schema, table records and sequence states as ONE PostgreSQL SQL file.

    Deliberately rejects non-table DB objects that reflection cannot preserve.
    The generated SQL refuses a nonempty target database. It never exports roles,
    secrets in .env, or local media files.
    """
    if db.bind.dialect.name != 'postgresql':
        raise SQLBackupError('خروجی SQL تنها برای PostgreSQL پشتیبانی می‌شود')
    if strict:
        await db.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'))
    conn = await db.connection()

    def reflect(sync_conn):
        inspector = inspect(sync_conn)
        tables = sorted(inspector.get_table_names(schema=SCHEMA))
        if 'users' not in tables or 'alembic_version' not in tables:
            raise SQLBackupError('جدول کاربران یا نسخه دیتابیس موجود نیست')
        if inspector.get_view_names(schema=SCHEMA) or inspector.get_materialized_view_names(schema=SCHEMA):
            raise SQLBackupError('این دیتابیس View سفارشی دارد و خروجی SQL یک‌فایلی ایمن برای آن پشتیبانی نمی‌شود')
        meta = MetaData()
        meta.reflect(bind=sync_conn, schema=SCHEMA, views=False)
        if {t.name for t in meta.tables.values()} != set(tables):
            raise SQLBackupError('همه جدول‌ها قابل بازخوانی نبودند')
        return tables, meta

    tables, metadata = await conn.run_sync(reflect)
    extra_objects = await db.execute(text("""
        SELECT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
            JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname=:schema AND NOT t.tgisinternal)
            OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname=:schema) AS unsupported
    """), {'schema': SCHEMA})
    if extra_objects.scalar():
        raise SQLBackupError('توی دیتابیس Trigger یا Function سفارشی وجود دارد؛ برای خروجی SQL کامل از ابزار استاندارد PostgreSQL استفاده کنید')
    seq_rows = (await db.execute(text("""
        SELECT sequencename, start_value, min_value, max_value, increment_by, cycle, cache_size
        FROM pg_sequences WHERE schemaname=:schema ORDER BY sequencename
    """), {'schema': SCHEMA})).mappings().all()
    owners = (await db.execute(text("""
        SELECT s.relname AS seq, t.relname AS tbl, a.attname AS col, d.deptype
        FROM pg_class s JOIN pg_namespace n ON n.oid=s.relnamespace
        JOIN pg_depend d ON d.objid=s.oid AND d.deptype IN ('a','i')
        JOIN pg_class t ON t.oid=d.refobjid
        JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=d.refobjsubid
        WHERE n.nspname=:schema AND s.relkind='S'
    """), {'schema': SCHEMA})).mappings().all()
    owner_map = {r['seq']: dict(r) for r in owners}
    sequence_values = []
    for seq in seq_rows:
        qname = _schema_name(db.bind.dialect, seq['sequencename'])
        # Requires SELECT access to a sequence. Do not silently lose its state.
        state = (await db.execute(text('SELECT last_value, is_called FROM ' + qname))).mappings().one()
        sequence_values.append((dict(seq), dict(state)))

    fd, outfile = tempfile.mkstemp(prefix='dario-postgresql-', suffix='.sql')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as out:
            out.write('-- Dario complete PostgreSQL database-only backup\n')
            out.write('-- Contains database schema, all rows and sequence values. No media files.\n')
            out.write('-- Import ONLY into a freshly created, completely EMPTY PostgreSQL database.\n')
            out.write('-- The file refuses to overwrite existing tables; take your own safety copy.\n')
            out.write('BEGIN;\nSET LOCAL standard_conforming_strings = on;\n')
            out.write("DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') THEN RAISE EXCEPTION 'Dario SQL restore requires an EMPTY public schema'; END IF; END $$;\n")
            out.write('CREATE SCHEMA IF NOT EXISTS "public";\n')
            out.write('SET LOCAL search_path = "public", pg_catalog;\n')
            for seq, state in sequence_values:
                if owner_map.get(seq['sequencename'], {}).get('deptype') != 'i':
                    out.write(_sequence_statement(db.bind.dialect, seq))
            for statement in _schema_statements(metadata, db.bind.dialect):
                out.write(statement)
            for table in tables:
                table_name = _schema_name(db.bind.dialect, table)
                out.write('\n-- Data: ' + table + '\n')
                batch = []
                count = 0
                result = await db.stream(text('SELECT row_to_json(t)::text AS data FROM ' + table_name + ' AS t'))
                async for raw in result.scalars():
                    batch.append(raw)
                    if len(batch) >= BATCH_SIZE:
                        out.write(_batch_insert(table_name, batch))
                        count += len(batch)
                        batch.clear()
                if batch:
                    out.write(_batch_insert(table_name, batch))
                    count += len(batch)
                out.write('-- Rows: ' + str(count) + '\n')
            for statement in _fk_statements(metadata, db.bind.dialect):
                out.write(statement)
            for seq, state in sequence_values:
                seq_name = seq['sequencename']
                owner = owner_map.get(seq_name)
                if owner and owner['deptype'] == 'a':
                    out.write('ALTER SEQUENCE ' + _schema_name(db.bind.dialect, seq_name) +
                              ' OWNED BY ' + _schema_name(db.bind.dialect, owner['tbl']) + '.' +
                              _quote(db.bind.dialect, owner['col']) + ';\n')
                out.write('SELECT pg_catalog.setval(' + _literal(_schema_name(db.bind.dialect, seq_name)) +
                          '::regclass, ' + str(int(state['last_value'])) + ', ' +
                          ('true' if state['is_called'] else 'false') + ');\n')
            out.write('COMMIT;\n')
        if Path(outfile).stat().st_size < 500:
            raise SQLBackupError('فایل SQL ساخته‌شده ناقص است')
        return outfile, 'dario-database-' + datetime.now().strftime('%Y%m%d-%H%M%S') + '.sql'
    except Exception:
        Path(outfile).unlink(missing_ok=True)
        raise


def _batch_insert(table_name: str, json_rows: list[str]) -> str:
    # json_populate_recordset is PostgreSQL-native. Values are rendered by the
    # source database's row_to_json(), not by a hand-written per-type serializer.
    payload = '[' + ','.join(json_rows) + ']'
    return ('INSERT INTO ' + table_name + ' SELECT * FROM pg_catalog.json_populate_recordset('
            'NULL::' + table_name + ', ' + _literal(payload) + '::json);\n')
