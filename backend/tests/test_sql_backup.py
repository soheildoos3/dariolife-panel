"""SQL-only backup regression checks: schema, rows, escaping, sequences, guards."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from sqlalchemy import BigInteger, Column, ForeignKey, Index, MetaData, String, Table, text
from sqlalchemy.dialects import postgresql

from app.modules.system_tools.sql_backup import (_literal, _schema_statements,
    _fk_statements, _batch_insert, create_sql_backup)


def test_sql_escaping_and_compilation():
    d = postgresql.dialect()
    m = MetaData()
    a = Table('users', m, Column('id', BigInteger, primary_key=True,
                server_default=text("nextval('users_id_seq'::regclass)")))
    b = Table('orders', m, Column('id', BigInteger, primary_key=True),
              Column('user_id', BigInteger, ForeignKey('users.id')))
    Index('ix_orders_user_id', b.c.user_id)
    ddl = '\n'.join(_schema_statements(m, d))
    assert 'CREATE TABLE users' in ddl
    assert 'CREATE TABLE orders' in ddl
    assert 'CREATE INDEX ix_orders_user_id' in ddl
    assert 'FOREIGN KEY' not in ddl
    assert 'BIGINT DEFAULT nextval' in ddl
    fks = '\n'.join(_fk_statements(m, d))
    assert 'ALTER TABLE orders ADD FOREIGN KEY' in fks
    data = _batch_insert('"public"."users"', [json.dumps({'id':1,'name':"O'Hara\\inside"})])
    assert "O''Hara" in data and 'json_populate_recordset' in data
    assert _literal("foo'; DROP TABLE users; --") == "'foo''; DROP TABLE users; --'"


def test_full_sql_export_one_file(tmp_path):
    m = MetaData()
    users = Table('users', m, Column('id', BigInteger, primary_key=True,
                     server_default=text("nextval('users_id_seq'::regclass)")),
                  Column('name', String(50)), schema='public')
    Table('alembic_version', m, Column('version_num', String(32), primary_key=True), schema='public')

    class MapResult:
        def __init__(self, values): self.values=values
        def mappings(self): return self
        def all(self): return self.values
        def one(self): return self.values[0]
        def scalar(self): return False

    class Conn:
        async def run_sync(self, fn): return ['alembic_version','users'], m

    class Rows:
        def __init__(self, sql): self.sql=sql
        def scalars(self):
            async def values():
                if 'users' in self.sql:
                    yield json.dumps({'id': 1, 'name': "داریو O'Hara"}, ensure_ascii=False)
                else:
                    yield json.dumps({'version_num': 'head'})
            return values()

    class DB:
        bind = SimpleNamespace(dialect=postgresql.dialect())
        async def connection(self): return Conn()
        async def stream(self, sql): return Rows(str(sql))
        async def execute(self, sql, params=None):
            s=str(sql)
            if 'FROM pg_sequences' in s:
                return MapResult([dict(sequencename='users_id_seq',start_value=1,min_value=1,
                          max_value=9223372036854775807,increment_by=1,cache_size=1,cycle=False)])
            if 'JOIN pg_depend' in s:
                return MapResult([dict(seq='users_id_seq',tbl='users',col='id',deptype='a')])
            if 'last_value, is_called' in s: return MapResult([dict(last_value=4,is_called=True)])
            return MapResult([])

    path, name = asyncio.run(create_sql_backup(DB(), strict=False))
    try:
        source = Path(path).read_text('utf8')
        assert name.endswith('.sql')
        assert source.count('CREATE TABLE') == 2
        assert 'CREATE SEQUENCE "public"."users_id_seq"' in source
        assert 'CREATE TABLE "public".users' in source or 'CREATE TABLE public.users' in source or 'CREATE TABLE "public"."users"' in source
        assert 'Dario SQL restore requires an EMPTY public schema' in source
        assert 'داریو' in source and "O''Hara" in source
        assert 'ALTER SEQUENCE "public"."users_id_seq" OWNED BY' in source
        assert "setval('" in source
        assert source.rstrip().endswith('COMMIT;')
        assert 'media/' not in source
    finally:
        Path(path).unlink(missing_ok=True)
