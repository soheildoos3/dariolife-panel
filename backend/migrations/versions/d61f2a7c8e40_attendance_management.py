"""attendance management

Revision ID: d61f2a7c8e40
Revises: aa91d4e7c612
Create Date: 2026-10-31
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "d61f2a7c8e40"
down_revision: Union[str, Sequence[str], None] = "aa91d4e7c612"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "attendance_profiles",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("work_start", sa.Time(), server_default="08:00:00", nullable=False),
        sa.Column("work_end", sa.Time(), server_default="17:00:00", nullable=False),
        sa.Column("grace_minutes", sa.Integer(), server_default="10", nullable=False),
        sa.Column("break_minutes", sa.Integer(), server_default="0", nullable=False),
        sa.Column("work_days", sa.String(length=20), server_default="0,1,2,3,5,6", nullable=False),
        sa.Column("tracking_start_date", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("grace_minutes >= 0", name="ck_attendance_profile_grace_nonnegative"),
        sa.CheckConstraint("break_minutes >= 0", name="ck_attendance_profile_break_nonnegative"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )
    op.create_index("ix_attendance_profiles_is_enabled", "attendance_profiles", ["is_enabled"])

    op.create_table(
        "attendance_records",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("work_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="present", nullable=False),
        sa.Column("check_in_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("check_out_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("leave_type", sa.String(length=50), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("recorded_by", sa.BigInteger(), nullable=True),
        sa.Column("updated_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("status IN ('present','absent','leave','mission','holiday')", name="ck_attendance_record_status"),
        sa.CheckConstraint("check_out_at IS NULL OR check_in_at IS NULL OR check_out_at >= check_in_at", name="ck_attendance_record_time_order"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["recorded_by"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "work_date", name="uq_attendance_record_user_date"),
    )
    op.create_index("ix_attendance_records_user_id", "attendance_records", ["user_id"])
    op.create_index("ix_attendance_records_work_date", "attendance_records", ["work_date"])
    op.create_index("ix_attendance_records_status", "attendance_records", ["status"])
    op.create_index("ix_attendance_records_recorded_by", "attendance_records", ["recorded_by"])
    op.create_index("ix_attendance_records_updated_by", "attendance_records", ["updated_by"])

    op.execute("""
        INSERT INTO permissions(code, name, description) VALUES
          ('attendance.view', 'مشاهده حضور و غیاب', NULL),
          ('attendance.manage', 'مدیریت و ثبت حضور و غیاب', NULL)
        ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
    """)
    role_defaults = {
        "admin": ["attendance.view", "attendance.manage"],
        "manager": ["attendance.view"],
        "hr_manager": ["attendance.view", "attendance.manage"],
    }
    for role_code, permissions in role_defaults.items():
        codes = ",".join(f"'{code}'" for code in permissions)
        op.execute(f"""
            INSERT INTO role_permissions(role_id, permission_id)
            SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
            WHERE r.code = '{role_code}' AND p.code IN ({codes})
            ON CONFLICT DO NOTHING
        """)


def downgrade() -> None:
    op.execute("""
        DELETE FROM role_permissions rp
        USING permissions p
        WHERE rp.permission_id = p.id AND p.code IN ('attendance.view','attendance.manage')
    """)
    op.execute("DELETE FROM permissions WHERE code IN ('attendance.view','attendance.manage')")
    op.drop_index("ix_attendance_records_updated_by", table_name="attendance_records")
    op.drop_index("ix_attendance_records_recorded_by", table_name="attendance_records")
    op.drop_index("ix_attendance_records_status", table_name="attendance_records")
    op.drop_index("ix_attendance_records_work_date", table_name="attendance_records")
    op.drop_index("ix_attendance_records_user_id", table_name="attendance_records")
    op.drop_table("attendance_records")
    op.drop_index("ix_attendance_profiles_is_enabled", table_name="attendance_profiles")
    op.drop_table("attendance_profiles")
