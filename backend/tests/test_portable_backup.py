"""Small regression tests for safe portable archive handling."""
import hashlib
import json
import zipfile

import pytest
from sqlalchemy import BigInteger, Column, ForeignKey, MetaData, Table

from app.modules.system_tools.portable_backup import (
    FORMAT, PortableBackupError, _restore_media_files, _self_fk_sort, validate_backup,
)


def _archive(path, damaged=False):
    schema = {
        'alembic_version': {'columns': [{'name': 'version_num', 'type': 'VARCHAR(32)'}]},
        'users': {'columns': [{'name': 'id', 'type': 'BIGINT'}, {'name': 'name', 'type': 'TEXT'}]},
    }
    version_raw = (json.dumps({'version_num': 'test'}, ensure_ascii=False) + '\n').encode()
    user_raw = (json.dumps({'id': 1, 'name': 'داریو'}, ensure_ascii=False) + '\n').encode()
    version_info = {'name': 'tables/alembic_version.jsonl', 'sha256': hashlib.sha256(version_raw).hexdigest(),
                    'size': len(version_raw), 'count': 1}
    user_info = {'name': 'tables/users.jsonl', 'sha256': hashlib.sha256(user_raw).hexdigest(),
                 'size': len(user_raw), 'count': 1}
    manifest = {'format': FORMAT, 'revision': 'test', 'database_dialect': 'postgresql',
                'includes_media': False, 'tables': ['alembic_version', 'users'],
                'schema': schema, 'row_counts': {'alembic_version': 1, 'users': 1},
                'entries': [version_info, user_info]}
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(version_info['name'], version_raw)
        z.writestr(user_info['name'], user_raw.replace('داریو'.encode(), b'wrong') if damaged else user_raw)
        z.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False))


def test_validate_snapshot(tmp_path):
    p = tmp_path / 'valid.zip'
    _archive(p)
    assert validate_backup(p)['row_counts'] == {'alembic_version': 1, 'users': 1}


def test_reject_changed_snapshot(tmp_path):
    p = tmp_path / 'bad.zip'
    _archive(p, damaged=True)
    with pytest.raises(PortableBackupError):
        validate_backup(p)


def test_self_referential_rows_sorted():
    m = MetaData()
    table = Table('accounts', m, Column('id', BigInteger, primary_key=True),
                  Column('parent_id', BigInteger, ForeignKey('accounts.id')))
    rows = [{'id': 3, 'parent_id': 2}, {'id': 1, 'parent_id': None}, {'id': 2, 'parent_id': 1}]
    assert [r['id'] for r in _self_fk_sort(rows, table)] == [1, 2, 3]

@pytest.mark.asyncio
async def test_database_only_export_is_one_file_without_media(tmp_path, monkeypatch):
    """The optional backup remains restorable even if local media is unavailable."""
    from types import SimpleNamespace
    from sqlalchemy.dialects import postgresql
    from app.modules.system_tools import portable_backup as mod

    schema = {
        'alembic_version': {'columns': [{'name': 'version_num', 'type': 'VARCHAR(32)'}]},
        'users': {'columns': [{'name': 'id', 'type': 'BIGINT'}, {'name': 'name', 'type': 'TEXT'}]},
    }

    class FakeResult:
        def __init__(self, value): self.value = value
        def scalar_one_or_none(self): return self.value

    class FakeConn:
        async def run_sync(self, fn): return ['alembic_version', 'users'], schema

    class FakeStream:
        def __init__(self, name): self.name = name
        def mappings(self):
            async def rows():
                if self.name == 'users': yield {'id': 1, 'name': 'داریو'}
                else: yield {'version_num': 'test'}
            return rows()

    class FakeSession:
        def __init__(self): self.bind = SimpleNamespace(dialect=postgresql.dialect())
        async def connection(self): return FakeConn()
        async def scalar(self, query): return 'test'
        async def stream(self, query):
            return FakeStream('users' if 'users' in str(query) else 'alembic_version')

    async def no_sequences(session): return []
    def unexpected_media(path): raise AssertionError('media folder should not be accessed')
    monkeypatch.setattr(mod, '_postgres_sequence_metadata', no_sequences)
    monkeypatch.setattr(mod, '_media_paths', unexpected_media)
    path_string, filename = await mod.create_backup(FakeSession(), tmp_path / 'missing-media',
                                                    strict=False, include_media=False)
    try:
        path = __import__('pathlib').Path(path_string)
        assert filename.startswith('dario-database-only-')
        manifest = validate_backup(path)
        assert manifest['includes_media'] is False
        assert manifest['row_counts'] == {'alembic_version': 1, 'users': 1}
        with zipfile.ZipFile(path) as z:
            assert all(not name.startswith('media/') for name in z.namelist())
            assert z.namelist() == ['tables/alembic_version.jsonl', 'tables/users.jsonl', 'manifest.json']
    finally:
        __import__('pathlib').Path(path_string).unlink(missing_ok=True)


def test_restore_media_is_idempotent_and_never_overwrites(tmp_path):
    raw = b"validated-image-content"
    digest = hashlib.sha256(raw).hexdigest()
    archive_path = tmp_path / "media.zip"
    entry = {"name": "media/products/7/image.jpg", "sha256": digest, "size": len(raw)}
    with zipfile.ZipFile(archive_path, "w") as archive:
        archive.writestr(entry["name"], raw)

    media_root = tmp_path / "media-root"
    with zipfile.ZipFile(archive_path) as archive:
        assert _restore_media_files(archive, [entry], media_root) == 1
    target = media_root / "products" / "7" / "image.jpg"
    assert target.read_bytes() == raw

    with zipfile.ZipFile(archive_path) as archive:
        assert _restore_media_files(archive, [entry], media_root) == 0

    target.write_bytes(b"different-existing-image")
    with zipfile.ZipFile(archive_path) as archive:
        with pytest.raises(PortableBackupError, match="همنام"):
            _restore_media_files(archive, [entry], media_root)
    assert target.read_bytes() == b"different-existing-image"
