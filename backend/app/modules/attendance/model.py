from __future__ import annotations

from datetime import date, datetime, time

from sqlalchemy import BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, String, Text, Time, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AttendanceProfile(Base):
    __tablename__ = "attendance_profiles"
    __table_args__ = (
        CheckConstraint("grace_minutes >= 0", name="ck_attendance_profile_grace_nonnegative"),
        CheckConstraint("break_minutes >= 0", name="ck_attendance_profile_break_nonnegative"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false", index=True)
    work_start: Mapped[time] = mapped_column(Time, nullable=False, default=time(8, 0), server_default="08:00:00")
    work_end: Mapped[time] = mapped_column(Time, nullable=False, default=time(17, 0), server_default="17:00:00")
    grace_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=10, server_default="10")
    break_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Python weekday numbers: Monday=0 ... Sunday=6. Default is Saturday through Thursday (Friday off).
    work_days: Mapped[str] = mapped_column(String(20), nullable=False, default="0,1,2,3,5,6", server_default="0,1,2,3,5,6")
    tracking_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class AttendanceRecord(Base):
    __tablename__ = "attendance_records"
    __table_args__ = (
        UniqueConstraint("user_id", "work_date", name="uq_attendance_record_user_date"),
        CheckConstraint("status IN ('present','absent','leave','mission','holiday')", name="ck_attendance_record_status"),
        CheckConstraint("check_out_at IS NULL OR check_in_at IS NULL OR check_out_at >= check_in_at", name="ck_attendance_record_time_order"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    work_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="present", server_default="present", index=True)
    check_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    check_out_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    leave_type: Mapped[str | None] = mapped_column(String(50), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    updated_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
