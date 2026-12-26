from __future__ import annotations

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

AttendanceStatus = Literal["present", "absent", "leave", "mission", "holiday"]


class AttendanceProfileUpdate(BaseModel):
    is_enabled: bool | None = None
    work_start: time | None = None
    work_end: time | None = None
    grace_minutes: int | None = Field(default=None, ge=0, le=240)
    break_minutes: int | None = Field(default=None, ge=0, le=480)
    work_days: list[int] | None = None
    tracking_start_date: date | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("work_days")
    @classmethod
    def validate_work_days(cls, value: list[int] | None):
        if value is None:
            return value
        normalized = sorted(set(value))
        if any(day < 0 or day > 6 for day in normalized):
            raise ValueError("work_days must contain weekday numbers from 0 to 6")
        if not normalized:
            raise ValueError("At least one working day is required")
        return normalized

    @model_validator(mode="after")
    def validate_non_null_schedule_fields(self):
        for name in ("work_start", "work_end", "grace_minutes", "break_minutes"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class AttendanceProfileRead(BaseModel):
    id: int | None
    user_id: int
    full_name: str
    user_type: str
    user_status: str
    department: str | None = None
    job_title: str | None = None
    is_enabled: bool
    work_start: time
    work_end: time
    grace_minutes: int
    break_minutes: int
    work_days: list[int]
    tracking_start_date: date | None
    notes: str | None


class AttendanceRecordUpsert(BaseModel):
    status: AttendanceStatus = "present"
    check_in_time: time | None = None
    check_out_time: time | None = None
    leave_type: str | None = Field(default=None, max_length=50)
    notes: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def normalize_for_status(self):
        if self.status != "present":
            self.check_in_time = None
            self.check_out_time = None
        if self.status != "leave":
            self.leave_type = None
        return self


class AttendancePunchInRequest(BaseModel):
    """Optional date/time for a manually entered check-in; omitted values use local now."""
    work_date: date | None = None
    check_in_time: time | None = None


class AttendancePunchOutRequest(BaseModel):
    """Optional date/time for a manually entered check-out; omitted values use local now."""
    work_date: date | None = None
    check_out_time: time | None = None


class AttendanceRecordRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    user_id: int
    work_date: date
    status: AttendanceStatus
    check_in_at: datetime | None
    check_out_at: datetime | None
    leave_type: str | None
    notes: str | None
    recorded_by: int | None
    updated_by: int | None
    created_at: datetime
    updated_at: datetime


class AttendanceDailyRow(BaseModel):
    user_id: int
    full_name: str
    user_type: str
    department: str | None = None
    job_title: str | None = None
    is_workday: bool
    record: AttendanceRecordRead | None = None
    check_in_time: str | None = None
    check_out_time: str | None = None
    interval_count: int = 0
    has_open_interval: bool = False
    paid_leave_minutes: int = 0
    unpaid_leave_minutes: int = 0
    worked_minutes: int = 0
    shortfall_minutes: int = 0
    shift_start: str | None = None
    shift_end: str | None = None
    late_minutes: int = 0
    early_leave_minutes: int = 0
    overtime_minutes: int = 0


class AttendanceMonthlyRow(BaseModel):
    user_id: int
    full_name: str
    department: str | None = None
    job_title: str | None = None
    present_days: int = 0
    absent_days: int = 0
    leave_days: int = 0
    mission_days: int = 0
    holiday_days: int = 0
    missing_workdays: int = 0
    total_work_minutes: int = 0
    total_late_minutes: int = 0
    total_early_leave_minutes: int = 0
    total_overtime_minutes: int = 0
    paid_leave_minutes: int = 0
    unpaid_leave_minutes: int = 0
