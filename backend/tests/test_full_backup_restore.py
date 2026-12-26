"""Offline tests. Real pg_dump/restore integration must run against PostgreSQL."""
from __future__ import annotations

import io
import json
import sys
import types
import zipfile
from pathlib import Path

import pytest

from app.modules.system_tools import full_backup as b


def test_libpq_connection_environment_strips_password_from_arguments():
    env, db = b.postgres_environment("postgresql+asyncpg://alice:s%40cret@db.example.com:5433/mydb?ssl=require")
    assert db == "mydb"
    assert env["PGHOST"] == "db.example.com"
    assert env["PGPASSWORD"] == "s@cret"
    assert env["PGSSLMODE"] == "require"


def test_non_postgres_rejected():
    with pytest.raises(b.FullBackupError):
        b.postgres_environment("sqlite:///tmp/a.db")


def create_fake_backup(tmp_path: Path, monkeypatch):
    media = tmp_path / "media"
    (media / "products" / "12").mkdir(parents=True)
    (media / "products" / "12" / "test.jpg").write_bytes(b"valid-stored-image")
    def dummy_tool(name):
        return name
    calls = []
    def dummy_run(cmd, env, timeout=3600):
        calls.append(cmd)
        if "--file" in cmd:
            Path(cmd[cmd.index("--file") + 1]).write_bytes(b"PGDMP" + b"test-data" * 40)
        return types.SimpleNamespace(returncode=0,stdout="",stderr="")
    monkeypatch.setattr(b, "find_postgres_program", dummy_tool)
    monkeypatch.setattr(b, "_run", dummy_run)
    file, name = b.create_full_backup("postgresql+asyncpg://user:password@localhost/test", media)
    assert name.endswith(".zip")
    return Path(file), calls


def test_complete_backup_manifest_and_media(tmp_path, monkeypatch):
    file, calls = create_fake_backup(tmp_path, monkeypatch)
    assert calls[0][0] == "pg_dump"
    assert calls[1][0] == "pg_restore"
    with zipfile.ZipFile(file) as z:
        assert set(z.namelist()) == {"manifest.json", "database.dump", "media/products/12/test.jpg"}
        assert z.read("database.dump").startswith(b"PGDMP")
    result = b.validate_full_backup(file)
    assert result["media_count"] == 1


def test_changed_bytes_detected(tmp_path, monkeypatch):
    file, _ = create_fake_backup(tmp_path, monkeypatch)
    with zipfile.ZipFile(file) as old:
        entries = {name: old.read(name) for name in old.namelist()}
    entries["media/products/12/test.jpg"] = b"modified-image"
    with zipfile.ZipFile(file, "w") as z:
        for name, content in entries.items():
            z.writestr(name, content)
    with pytest.raises(b.FullBackupError, match="تغییر"):
        b.validate_full_backup(file)


def test_legacy_json_backup_cannot_be_treated_as_full(tmp_path):
    path = tmp_path / "old.json.gz"
    path.write_bytes(b"\\x1f\\x8b" + b"dummy")
    with pytest.raises(b.FullBackupError):
        b.validate_full_backup(path)


def test_media_path_traversal_rejected():
    for name in ("media/../../sensitive", "media/./x", "media/x\\evil", "media/a//b", "outside.txt"):
        with pytest.raises(b.FullBackupError):
            b._validate_media_path(name)


def test_restore_requires_correct_confirmation(tmp_path, monkeypatch):
    file, calls = create_fake_backup(tmp_path, monkeypatch)
    with pytest.raises(b.FullBackupError, match="نام دیتابیس"):
        b.restore_into_empty_database(file, "postgresql+asyncpg://a:b@localhost/restore_target",
                                      tmp_path/"target", confirmed_database="wrong")
    assert not any("--single-transaction" in cmd for cmd in calls)


def test_verify_only_does_not_contact_database(tmp_path, monkeypatch):
    file, calls = create_fake_backup(tmp_path, monkeypatch)
    result = b.restore_into_empty_database(file, "postgresql+asyncpg://a:b@localhost/restore_target",
                                           tmp_path/"target", confirmed_database="",verify_only=True)
    assert "بکاپ سالم" in result
    assert not any("--single-transaction" in cmd for cmd in calls)


def test_restore_refuses_nonempty_database(tmp_path, monkeypatch):
    file, calls = create_fake_backup(tmp_path, monkeypatch)
    class FakeCursor:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def execute(self, sql): pass
        def fetchone(self): return [12]
    class FakeDB:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def cursor(self): return FakeCursor()
    class FakePsycopgError(Exception): pass
    monkeypatch.setitem(sys.modules,"psycopg",types.SimpleNamespace(connect=lambda **k: FakeDB(),Error=FakePsycopgError))
    with pytest.raises(b.FullBackupError, match="خالی نیست"):
        b.restore_into_empty_database(file,"postgresql+asyncpg://a:b@localhost/restore_target",
                                      tmp_path/"target",confirmed_database="restore_target")
    assert not any("--single-transaction" in cmd for cmd in calls)


def test_restore_empty_database_and_media(tmp_path, monkeypatch):
    file, calls = create_fake_backup(tmp_path, monkeypatch)
    class FakeCursor:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def execute(self, sql): pass
        def fetchone(self): return [0]
    class FakeDB:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def cursor(self): return FakeCursor()
    class FakePsycopgError(Exception): pass
    monkeypatch.setitem(sys.modules,"psycopg",types.SimpleNamespace(connect=lambda **k:FakeDB(),Error=FakePsycopgError))
    target=tmp_path/"restored_media"
    msg=b.restore_into_empty_database(file,"postgresql+asyncpg://a:b@localhost/restore_target",
                                      target,confirmed_database="restore_target")
    assert "کامل شد" in msg
    assert (target/"products"/"12"/"test.jpg").read_bytes() == b"valid-stored-image"
    restore_calls=[c for c in calls if "--single-transaction" in c]
    assert len(restore_calls)==1 and "--exit-on-error" in restore_calls[0]
    assert "--no-owner" in restore_calls[0] and "--no-acl" in restore_calls[0]
