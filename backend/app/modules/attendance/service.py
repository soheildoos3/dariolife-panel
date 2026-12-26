from __future__ import annotations

from calendar import monthrange
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.modules.attendance.model import AttendanceProfile, AttendanceRecord
from app.modules.attendance.schemas import AttendanceProfileUpdate, AttendanceRecordUpsert
from app.modules.hr.model import EmployeeProfile
from app.modules.user.model import User


DEFAULT_WORK_START = time(8, 0)
DEFAULT_WORK_END = time(17, 0)
DEFAULT_WORK_DAYS = [0, 1, 2, 3, 5, 6]


def attendance_tz() -> ZoneInfo:
    try:
        return ZoneInfo(settings.ATTENDANCE_TIMEZONE)
    except Exception as exc:
        raise RuntimeError(f"Invalid ATTENDANCE_TIMEZONE: {settings.ATTENDANCE_TIMEZONE}") from exc


def parse_work_days(value: str | None) -> list[int]:
    if not value:
        return DEFAULT_WORK_DAYS.copy()
    result: list[int] = []
    for part in value.split(","):
        try:
            day = int(part)
        except ValueError:
            continue
        if 0 <= day <= 6 and day not in result:
            result.append(day)
    return sorted(result) or DEFAULT_WORK_DAYS.copy()


def encode_work_days(days: list[int]) -> str:
    return ",".join(str(day) for day in sorted(set(days)))


def local_datetime(work_date: date, clock: time, *, next_day: bool = False) -> datetime:
    target = work_date + (timedelta(days=1) if next_day else timedelta())
    return datetime.combine(target, clock, tzinfo=attendance_tz())


def local_clock_to_utc(work_date: date, clock: time, *, after: datetime | None = None) -> datetime:
    value = local_datetime(work_date, clock)
    if after is not None and value.astimezone(timezone.utc) < after.astimezone(timezone.utc):
        value += timedelta(days=1)
    return value.astimezone(timezone.utc)


def local_now() -> datetime:
    return datetime.now(timezone.utc).astimezone(attendance_tz())


@dataclass(frozen=True)
class AttendanceMetrics:
    worked_minutes: int = 0
    late_minutes: int = 0
    early_leave_minutes: int = 0
    overtime_minutes: int = 0


def _minutes(delta: timedelta) -> int:
    return max(0, int(delta.total_seconds() // 60))


def calculate_metrics(profile: AttendanceProfile, record: AttendanceRecord | None, segments=None) -> AttendanceMetrics:
    """Intervals are authoritative when present; old daily rows are legacy fallback."""
    segments = list(segments or [])
    if not segments and (record is None or record.status != "present"):
        return AttendanceMetrics()
    tz = attendance_tz()
    work_date = segments[0].work_date if segments else record.work_date
    expected_start = local_datetime(work_date, profile.work_start)
    expected_end = local_datetime(work_date, profile.work_end, next_day=profile.work_end <= profile.work_start)
    late = early = overtime = worked = 0
    if segments:
        finished_work = [s for s in segments if s.kind == "work" and s.end_at is not None]
        coverage = [s for s in segments if s.kind in {"work", "paid_leave", "mission"}]
        worked = sum(_minutes(s.end_at - s.start_at) for s in finished_work)
        # Migrated single-row work intervals already included an implicit break deduction.
        if any(s.notes == "Legacy attendance record migrated to interval" for s in finished_work):
            worked = max(0, worked-profile.break_minutes)
        starts = [x.start_at.astimezone(tz) for x in coverage]
        ends = [x.end_at.astimezone(tz) for x in coverage if x.end_at is not None]
        if starts:
            late = _minutes(min(starts) - expected_start - timedelta(minutes=profile.grace_minutes))
        if ends:
            early = _minutes(expected_end - max(ends))
        overtime = sum(_minutes(s.end_at.astimezone(tz) - max(s.start_at.astimezone(tz), expected_end)) for s in finished_work if s.end_at.astimezone(tz)>expected_end)
    else:
        check_in = record.check_in_at.astimezone(tz) if record.check_in_at else None
        check_out = record.check_out_at.astimezone(tz) if record.check_out_at else None
        if check_in:
            late = _minutes(check_in - expected_start - timedelta(minutes=profile.grace_minutes))
        if check_out:
            early = _minutes(expected_end - check_out)
            overtime = _minutes(check_out - expected_end)
        if check_in and check_out and check_out >= check_in:
            worked = max(0, _minutes(check_out - check_in) - profile.break_minutes)
    return AttendanceMetrics(worked,late,early,overtime)


def is_workday(profile: AttendanceProfile, work_date: date) -> bool:
    if profile.tracking_start_date and work_date < profile.tracking_start_date:
        return False
    return work_date.weekday() in parse_work_days(profile.work_days)


class AttendanceService:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def _user(self, user_id: int) -> User:
        user = await self.session.get(User, user_id)
        if user is None:
            raise HTTPException(404, "User not found")
        return user

    async def _profile(self, user_id: int, *, require_enabled: bool = False) -> AttendanceProfile:
        profile = (await self.session.execute(select(AttendanceProfile).where(AttendanceProfile.user_id == user_id))).scalar_one_or_none()
        if profile is None:
            raise HTTPException(404, "Attendance profile not found")
        if require_enabled and not profile.is_enabled:
            raise HTTPException(409, "Attendance is not enabled for this user")
        return profile

    async def list_profiles(self):
        from app.modules.workforce.model import WorkScheduleVersion
        from app.modules.workforce.service import active_at

        stmt = (
            select(User, AttendanceProfile, EmployeeProfile)
            .outerjoin(AttendanceProfile, AttendanceProfile.user_id == User.id)
            .outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
            .where(User.user_type.in_(['employee','tailor']))
            .order_by(User.full_name.asc(), User.id.asc())
        )
        rows = (await self.session.execute(stmt)).all()
        user_ids = [user.id for user, _, _ in rows]
        today = local_now().date()
        versions_by_user: dict[int, list[WorkScheduleVersion]] = {}
        if user_ids:
            versions = (await self.session.scalars(
                select(WorkScheduleVersion)
                .where(
                    WorkScheduleVersion.user_id.in_(user_ids),
                    WorkScheduleVersion.effective_from <= today,
                )
                .order_by(WorkScheduleVersion.user_id, WorkScheduleVersion.effective_from)
            )).all()
            for version in versions:
                versions_by_user.setdefault(version.user_id, []).append(version)

        result = []
        for user, profile, employee in rows:
            historical = active_at(versions_by_user.get(user.id, []), today) or profile
            result.append({
                "id": profile.id if profile else None,
                "user_id": user.id,
                "full_name": user.full_name,
                "user_type": user.user_type,
                "user_status": user.status,
                "department": employee.department if employee else None,
                "job_title": employee.job_title if employee else None,
                "is_enabled": bool(profile and profile.is_enabled),
                "work_start": historical.work_start if historical else DEFAULT_WORK_START,
                "work_end": historical.work_end if historical else DEFAULT_WORK_END,
                "grace_minutes": historical.grace_minutes if historical else 10,
                "break_minutes": historical.break_minutes if historical else 0,
                "work_days": parse_work_days(historical.work_days if historical else None),
                "tracking_start_date": profile.tracking_start_date if profile else None,
                "notes": profile.notes if profile else None,
            })
        return result

    async def update_profile(self, user_id: int, payload: AttendanceProfileUpdate, actor_id: int):
        user = await self._user(user_id)
        await self.session.scalar(select(User).where(User.id == user_id).with_for_update())
        profile = await self.session.scalar(
            select(AttendanceProfile)
            .where(AttendanceProfile.user_id == user_id)
            .with_for_update()
        )
        is_new = profile is None
        before = None if is_new else {
            'is_enabled': profile.is_enabled,
            'work_start': profile.work_start.isoformat(),
            'work_end': profile.work_end.isoformat(),
            'work_days': profile.work_days,
            'grace_minutes': profile.grace_minutes,
            'break_minutes': profile.break_minutes,
            'tracking_start_date': str(profile.tracking_start_date) if profile.tracking_start_date else None,
            'notes': profile.notes,
        }
        if profile is None:
            profile = AttendanceProfile(user_id=user_id)
            self.session.add(profile)
            await self.session.flush()

        values = payload.model_dump(exclude_unset=True)
        version_fields = {"work_start", "work_end", "work_days", "grace_minutes", "break_minutes"}
        updated_schedule = bool(version_fields.intersection(values))
        work_days = values.pop("work_days", None)
        if work_days is not None:
            profile.work_days = encode_work_days(work_days)

        enabling = values.get("is_enabled") is True and not profile.is_enabled
        if enabling and user.status != "active":
            raise HTTPException(409, "Attendance can only be enabled for an active user")
        if enabling and user.user_type not in {'employee', 'tailor'}:
            raise HTTPException(422, 'Attendance can only be enabled for employees or tailors')

        for key, value in values.items():
            setattr(profile, key, value)
        if enabling and profile.tracking_start_date is None:
            profile.tracking_start_date = local_now().date()

        if profile.work_start == profile.work_end:
            raise HTTPException(422, 'Shift start and end cannot be identical')
        length = ((profile.work_end.hour * 60 + profile.work_end.minute) - (profile.work_start.hour * 60 + profile.work_start.minute)) % 1440
        if profile.break_minutes >= length:
            raise HTTPException(422, 'Scheduled break must be shorter than the full shift')

        if updated_schedule or enabling:
            from app.modules.workforce.model import WorkScheduleVersion, PayrollRun, AttendanceSegment
            today = local_now().date()
            locked = await self.session.scalar(select(PayrollRun.id).where(
                PayrollRun.status.in_(['draft', 'approved']),
                PayrollRun.period_start <= today,
                PayrollRun.period_end >= today,
            ).limit(1))
            if locked:
                raise HTTPException(409, "Payroll period is calculated or approved; discard draft before changing today's schedule")

            latest = await self.session.scalar(select(WorkScheduleVersion).where(
                WorkScheduleVersion.user_id == user_id,
            ).order_by(WorkScheduleVersion.effective_from.desc()).with_for_update().limit(1))
            if latest and latest.effective_from > today:
                raise HTTPException(409, "A future schedule already exists; use the dated schedule editor to add a later version")
            has_record = await self.session.scalar(select(AttendanceRecord.id).where(
                AttendanceRecord.user_id == user_id,
                AttendanceRecord.work_date == today,
            ).limit(1))
            has_segment = await self.session.scalar(select(AttendanceSegment.id).where(
                AttendanceSegment.user_id == user_id,
                AttendanceSegment.work_date == today,
            ).limit(1))
            if has_record or has_segment:
                raise HTTPException(409, "Today's attendance is already recorded; use the dated schedule editor starting from the next day")

            if latest is None or latest.effective_from < today:
                snapshot = WorkScheduleVersion(
                    user_id=user_id,
                    effective_from=today,
                    work_start=profile.work_start,
                    work_end=profile.work_end,
                    work_days=profile.work_days,
                    grace_minutes=profile.grace_minutes,
                    break_minutes=profile.break_minutes,
                )
                self.session.add(snapshot)
            else:
                latest.work_start = profile.work_start
                latest.work_end = profile.work_end
                latest.work_days = profile.work_days
                latest.grace_minutes = profile.grace_minutes
                latest.break_minutes = profile.break_minutes

        await self.session.flush()
        from app.modules.accounting.service import AccountingService
        await AccountingService(self.session).log_audit(
            user_id=actor_id,
            action='attendance.profile.create' if is_new else 'attendance.profile.update',
            entity_type='attendance_profile',
            entity_id=profile.id,
            before_data=before,
            after_data={
                'user_id': user_id,
                'is_enabled': profile.is_enabled,
                'work_start': profile.work_start.isoformat(),
                'work_end': profile.work_end.isoformat(),
                'work_days': profile.work_days,
                'grace_minutes': profile.grace_minutes,
                'break_minutes': profile.break_minutes,
                'tracking_start_date': str(profile.tracking_start_date) if profile.tracking_start_date else None,
                'notes': profile.notes,
            },
        )
        await self.session.commit()
        return next(row for row in await self.list_profiles() if row["user_id"] == user_id)

    async def _enabled_rows(self):
        stmt = (
            select(User, AttendanceProfile, EmployeeProfile)
            .join(AttendanceProfile, AttendanceProfile.user_id == User.id)
            .outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
            .where(
                AttendanceProfile.is_enabled.is_(True),
                User.status == "active",
                User.user_type.in_(['employee', 'tailor']),
            )
            .order_by(User.full_name.asc(), User.id.asc())
        )
        return (await self.session.execute(stmt)).all()

    async def _historical(self, user_ids: list[int], start: date, end: date):
        from app.modules.workforce.model import WorkScheduleVersion, AttendanceSegment
        if not user_ids:
            return {}, {}
        versions = (await self.session.scalars(select(WorkScheduleVersion).where(
            WorkScheduleVersion.user_id.in_(user_ids), WorkScheduleVersion.effective_from <= end,
        ).order_by(WorkScheduleVersion.user_id, WorkScheduleVersion.effective_from))).all()
        schedule_map = {}
        for v in versions:
            schedule_map.setdefault(v.user_id, []).append(v)
        segments = (await self.session.scalars(select(AttendanceSegment).where(
            AttendanceSegment.user_id.in_(user_ids),AttendanceSegment.work_date>=start,AttendanceSegment.work_date<=end,
        ))).all()
        interval_map = {}
        for segment in segments:
            interval_map.setdefault((segment.user_id,segment.work_date), []).append(segment)
        return schedule_map, interval_map

    @staticmethod
    def _effective(profile, versions, work_date):
        from app.modules.workforce.service import active_at
        return active_at(versions, work_date) or profile

    async def daily(self, work_date: date):
        people = await self._enabled_rows()
        user_ids = [user.id for user, _, _ in people]
        record_map: dict[int, AttendanceRecord] = {}
        if user_ids:
            records = (await self.session.execute(
                select(AttendanceRecord).where(
                    AttendanceRecord.work_date == work_date,
                    AttendanceRecord.user_id.in_(user_ids),
                )
            )).scalars().all()
            record_map = {record.user_id: record for record in records}

        schedule_map, interval_map = await self._historical(user_ids, work_date, work_date)
        from app.modules.workforce.service import day_minutes, schedule_length, leave_display_minutes
        result = []
        for user, profile, employee in people:
            record = record_map.get(user.id)
            intervals = interval_map.get((user.id, work_date), [])
            historical = self._effective(profile,schedule_map.get(user.id,[]),work_date)
            metrics = calculate_metrics(historical, record, intervals)
            tz = attendance_tz()
            workday = (not profile.tracking_start_date or work_date>=profile.tracking_start_date) and work_date.weekday() in parse_work_days(historical.work_days)
            summary_minutes = day_minutes(intervals,record,int(historical.break_minutes))
            expected_minutes = schedule_length(historical) if workday else 0
            covered = sum(summary_minutes.get(kind,0) for kind in ('work','paid_leave','unpaid_leave','mission'))
            paid_leave_minutes, unpaid_leave_minutes = leave_display_minutes(
                expected_minutes,
                summary_minutes.get('work', 0),
                summary_minutes.get('paid_leave', 0),
                summary_minutes.get('unpaid_leave', 0),
                summary_minutes.get('mission', 0),
            )
            incomplete = any(x.kind=='work' and x.end_at is None for x in intervals) or bool(record and record.check_in_at and not record.check_out_at)
            shortfall = max(0,expected_minutes-covered) if workday and not incomplete else 0
            result.append({
                "user_id": user.id,
                "full_name": user.full_name,
                "user_type": user.user_type,
                "department": employee.department if employee else None,
                "job_title": employee.job_title if employee else None,
                "is_workday": workday,
                "shift_start": historical.work_start.strftime('%H:%M'),
                "shift_end": historical.work_end.strftime('%H:%M'),
                "shortfall_minutes": shortfall,
                "record": record,
                "interval_count": len(intervals),
                "has_open_interval": any(x.end_at is None for x in intervals),
                "paid_leave_minutes": paid_leave_minutes,
                "unpaid_leave_minutes": unpaid_leave_minutes,
                "check_in_time": record.check_in_at.astimezone(tz).strftime("%H:%M") if record and record.check_in_at else None,
                "check_out_time": record.check_out_at.astimezone(tz).strftime("%H:%M") if record and record.check_out_at else None,
                **metrics.__dict__,
            })
        return result

    async def upsert_record(self, user_id: int, work_date: date, payload: AttendanceRecordUpsert, actor_id: int):
        from app.modules.workforce.model import AttendanceSegment, PayrollRun

        person = await self._user(user_id)
        if person.user_type not in {'employee', 'tailor'}:
            raise HTTPException(409, "Attendance can only be recorded for employees or tailors")

        profile = await self.session.scalar(
            select(AttendanceProfile)
            .where(AttendanceProfile.user_id == user_id)
            .with_for_update()
        )
        if profile is None or not profile.is_enabled:
            raise HTTPException(409, "Attendance is not enabled for this user")

        if work_date > local_now().date():
            raise HTTPException(422, "Attendance cannot be recorded for a future date")
        if await self.session.scalar(select(PayrollRun.id).where(
            PayrollRun.status.in_(['draft', 'approved']),
            PayrollRun.period_start <= work_date,
            PayrollRun.period_end >= work_date,
        ).limit(1)):
            raise HTTPException(409, "Payroll period is calculated or approved; discard draft before attendance corrections")

        if await self.session.scalar(select(AttendanceSegment.id).where(
            AttendanceSegment.user_id == user_id,
            AttendanceSegment.work_date == work_date,
        ).limit(1)):
            raise HTTPException(409, "This day has interval records; edit the intervals instead")

        if payload.status in {'leave', 'mission'}:
            raise HTTPException(422, 'Paid/unpaid leave and missions must be recorded as intervals, so payroll can calculate them correctly')

        now = datetime.now(timezone.utc)
        check_in = local_clock_to_utc(work_date, payload.check_in_time) if payload.check_in_time else None
        check_out = local_clock_to_utc(work_date, payload.check_out_time, after=check_in) if payload.check_out_time else None
        if check_out is not None and check_in is None:
            raise HTTPException(422, "Check-out time requires a check-in time")
        if check_out is not None and check_out <= check_in:
            raise HTTPException(422, "Check-out must be later than check-in")
        if check_in is not None and check_in > now:
            raise HTTPException(422, "Check-in time cannot be in the future")
        if check_out is not None and check_out > now:
            raise HTTPException(422, "Check-out time cannot be in the future")
        if check_in is not None and check_out is not None and check_out - check_in > timedelta(hours=24):
            raise HTTPException(422, "A work interval cannot exceed 24 hours")

        record = await self.session.scalar(
            select(AttendanceRecord)
            .where(
                AttendanceRecord.user_id == user_id,
                AttendanceRecord.work_date == work_date,
            )
            .with_for_update()
        )
        before = None
        if record is None:
            record = AttendanceRecord(
                user_id=user_id,
                work_date=work_date,
                recorded_by=actor_id,
                updated_by=actor_id,
            )
            self.session.add(record)
        else:
            before = {
                'status': record.status,
                'check_in_at': record.check_in_at.isoformat() if record.check_in_at else None,
                'check_out_at': record.check_out_at.isoformat() if record.check_out_at else None,
                'leave_type': record.leave_type,
                'notes': record.notes,
            }

        record.status = payload.status
        record.check_in_at = check_in
        record.check_out_at = check_out
        record.leave_type = payload.leave_type.strip() if payload.leave_type else None
        record.notes = payload.notes.strip() if payload.notes else None
        record.updated_by = actor_id
        await self.session.flush()

        from app.modules.accounting.service import AccountingService
        await AccountingService(self.session).log_audit(
            user_id=actor_id,
            action='attendance.day.create' if before is None else 'attendance.day.update',
            entity_type='attendance_record',
            entity_id=record.id,
            before_data=before,
            after_data={
                'user_id': user_id,
                'work_date': str(work_date),
                'status': record.status,
                'check_in_at': record.check_in_at.isoformat() if record.check_in_at else None,
                'check_out_at': record.check_out_at.isoformat() if record.check_out_at else None,
                'leave_type': record.leave_type,
                'notes': record.notes,
            },
        )
        await self.session.commit()
        await self.session.refresh(record)
        return record

    async def punch_in(
        self,
        user_id: int,
        actor_id: int,
        *,
        work_date: date | None = None,
        check_in_time: time | None = None,
    ):
        """Open a work interval, optionally using a manually supplied local date/time."""
        from app.modules.workforce.model import AttendanceSegment, PayrollRun

        person = await self._user(user_id)
        if person.user_type not in {'employee', 'tailor'}:
            raise HTTPException(409, "Attendance can only be recorded for employees or tailors")

        profile = await self.session.scalar(
            select(AttendanceProfile)
            .where(AttendanceProfile.user_id == user_id)
            .with_for_update()
        )
        if not profile or not profile.is_enabled:
            raise HTTPException(409, "Attendance is not enabled")

        current_local = local_now()
        day = work_date or current_local.date()
        if day > current_local.date():
            raise HTTPException(422, "Attendance cannot be recorded for a future date")
        clock = check_in_time or current_local.time().replace(second=0, microsecond=0)
        now = datetime.now(timezone.utc)
        start_at = local_clock_to_utc(day, clock)
        if start_at > now:
            raise HTTPException(422, "Check-in time cannot be in the future")

        locked = await self.session.scalar(
            select(PayrollRun.id)
            .where(
                PayrollRun.status.in_(['draft','approved']),
                PayrollRun.period_start <= day,
                PayrollRun.period_end >= day,
            )
            .limit(1)
        )
        if locked:
            raise HTTPException(409, "Payroll period is calculated or approved; discard draft before attendance corrections")

        open_shift = await self.session.scalar(
            select(AttendanceSegment)
            .where(
                AttendanceSegment.user_id == user_id,
                AttendanceSegment.kind == "work",
                AttendanceSegment.end_at.is_(None),
            )
            .with_for_update()
            .limit(1)
        )
        if open_shift:
            raise HTTPException(409, "Employee already checked in; close the open shift first")

        # A legacy daily record may predate interval-based attendance. Do not
        # silently open a second shift while one of those records is unfinished.
        legacy_open = await self.session.scalar(
            select(AttendanceRecord)
            .where(
                AttendanceRecord.user_id == user_id,
                AttendanceRecord.check_in_at.is_not(None),
                AttendanceRecord.check_out_at.is_(None),
            )
            .order_by(AttendanceRecord.work_date.desc())
            .with_for_update()
            .limit(1)
        )
        if legacy_open:
            raise HTTPException(409, "An earlier legacy check-in is still open; close it first")

        legacy = await self.session.scalar(
            select(AttendanceRecord)
            .where(AttendanceRecord.user_id == user_id, AttendanceRecord.work_date == day)
            .with_for_update()
        )
        existing_segments = await self.session.scalar(
            select(AttendanceSegment.id)
            .where(AttendanceSegment.user_id == user_id, AttendanceSegment.work_date == day)
            .limit(1)
        )

        # Preserve an older completed daily record as an interval before adding
        # another interval on that date. This keeps historical totals intact.
        if legacy and legacy.check_in_at and legacy.check_out_at and not existing_segments:
            if legacy.check_in_at <= start_at < legacy.check_out_at:
                raise HTTPException(409, "The selected check-in time overlaps an existing attendance record")
            self.session.add(
                AttendanceSegment(
                    user_id=user_id,
                    work_date=day,
                    start_at=legacy.check_in_at,
                    end_at=legacy.check_out_at,
                    kind="work",
                    notes="Legacy attendance record migrated to interval",
                    created_by=legacy.recorded_by or actor_id,
                )
            )

        # An open interval extends forward in time. Reject every existing
        # interval that has not ended before the proposed start, including
        # intervals that begin later (the old predicate missed that case).
        overlaps_future = await self.session.scalar(
            select(AttendanceSegment.id)
            .where(
                AttendanceSegment.user_id == user_id,
                or_(AttendanceSegment.end_at.is_(None), AttendanceSegment.end_at > start_at),
            )
            .limit(1)
        )
        if overlaps_future:
            raise HTTPException(409, "The selected check-in time overlaps an existing attendance interval")

        item = AttendanceSegment(
            user_id=user_id,
            work_date=day,
            start_at=start_at,
            end_at=None,
            kind="work",
            created_by=actor_id,
        )
        self.session.add(item)
        if legacy is None:
            legacy = AttendanceRecord(user_id=user_id, work_date=day, recorded_by=actor_id)
            self.session.add(legacy)
        legacy.status = "present"
        legacy.check_in_at = min(legacy.check_in_at, start_at) if legacy.check_in_at else start_at
        legacy.updated_by = actor_id
        await self.session.flush()
        from app.modules.accounting.service import AccountingService
        await AccountingService(self.session).log_audit(
            user_id=actor_id,
            action='attendance.segment.open',
            entity_type='attendance_segment',
            entity_id=item.id,
            after_data={'user_id': user_id, 'work_date': str(day), 'start_at': start_at.isoformat(), 'kind': 'work'},
        )
        await self.session.commit()
        await self.session.refresh(legacy)
        return legacy

    async def punch_out(
        self,
        user_id: int,
        actor_id: int,
        *,
        work_date: date | None = None,
        check_out_time: time | None = None,
    ):
        """Close an open work interval, optionally using a manually supplied local date/time."""
        from app.modules.workforce.model import AttendanceSegment, PayrollRun

        person = await self._user(user_id)
        if person.user_type not in {'employee', 'tailor'}:
            raise HTTPException(409, "Attendance can only be recorded for employees or tailors")

        profile = await self.session.scalar(
            select(AttendanceProfile)
            .where(AttendanceProfile.user_id == user_id)
            .with_for_update()
        )
        if not profile or not profile.is_enabled:
            raise HTTPException(409, "Attendance is not enabled")

        current_local = local_now()
        if work_date is not None and work_date > current_local.date():
            raise HTTPException(422, "Attendance cannot be recorded for a future date")
        now = datetime.now(timezone.utc)

        segment_stmt = select(AttendanceSegment).where(
            AttendanceSegment.user_id == user_id,
            AttendanceSegment.kind == "work",
            AttendanceSegment.end_at.is_(None),
        )
        if work_date is not None:
            segment_stmt = segment_stmt.where(AttendanceSegment.work_date == work_date)
        segment = await self.session.scalar(
            segment_stmt.order_by(AttendanceSegment.start_at.desc()).with_for_update().limit(1)
        )

        if segment is not None:
            day = segment.work_date
            clock = check_out_time or current_local.time().replace(second=0, microsecond=0)
            end_at = local_clock_to_utc(day, clock, after=segment.start_at)
            if end_at <= segment.start_at:
                raise HTTPException(422, "Check-out must be after check-in")
            if end_at > now:
                raise HTTPException(422, "Check-out time cannot be in the future")
            if end_at - segment.start_at > timedelta(hours=24):
                raise HTTPException(422, "A work interval cannot exceed 24 hours")

            locked = await self.session.scalar(
                select(PayrollRun.id)
                .where(
                    PayrollRun.status.in_(['draft','approved']),
                    PayrollRun.period_start <= day,
                    PayrollRun.period_end >= day,
                )
                .limit(1)
            )
            if locked:
                raise HTTPException(409, "Payroll period is calculated or approved; discard draft before attendance corrections")

            overlaps = await self.session.scalar(
                select(AttendanceSegment.id)
                .where(
                    AttendanceSegment.user_id == user_id,
                    AttendanceSegment.id != segment.id,
                    AttendanceSegment.start_at < end_at,
                    or_(AttendanceSegment.end_at.is_(None), AttendanceSegment.end_at > segment.start_at),
                )
                .limit(1)
            )
            if overlaps:
                raise HTTPException(409, "The selected check-out time overlaps another attendance interval")

            before_segment = {
                'work_date': str(segment.work_date),
                'start_at': segment.start_at.isoformat(),
                'end_at': None,
                'kind': segment.kind,
            }
            segment.end_at = end_at
            record = await self.session.scalar(
                select(AttendanceRecord)
                .where(AttendanceRecord.user_id == user_id, AttendanceRecord.work_date == day)
                .with_for_update()
            )
            if record is None:
                record = AttendanceRecord(user_id=user_id, work_date=day, recorded_by=actor_id)
                self.session.add(record)
            record.status = "present"
            record.check_in_at = min(record.check_in_at, segment.start_at) if record.check_in_at else segment.start_at
            record.check_out_at = max(record.check_out_at, end_at) if record.check_out_at else end_at
            record.updated_by = actor_id
            await self.session.flush()
            from app.modules.accounting.service import AccountingService
            await AccountingService(self.session).log_audit(
                user_id=actor_id,
                action='attendance.segment.close',
                entity_type='attendance_segment',
                entity_id=segment.id,
                before_data=before_segment,
                after_data={**before_segment, 'end_at': end_at.isoformat()},
            )
            await self.session.commit()
            await self.session.refresh(record)
            return record

        # Backward compatibility for open check-ins created before interval tracking.
        candidates = [work_date] if work_date is not None else [current_local.date(), current_local.date() - timedelta(days=1)]
        record = await self.session.scalar(
            select(AttendanceRecord)
            .where(
                AttendanceRecord.user_id == user_id,
                AttendanceRecord.work_date.in_(candidates),
                AttendanceRecord.check_in_at.is_not(None),
                AttendanceRecord.check_out_at.is_(None),
            )
            .order_by(AttendanceRecord.work_date.desc())
            .with_for_update()
            .limit(1)
        )
        if record is None:
            raise HTTPException(409, "No open work interval found for the selected date")

        day = record.work_date
        clock = check_out_time or current_local.time().replace(second=0, microsecond=0)
        end_at = local_clock_to_utc(day, clock, after=record.check_in_at)
        if end_at <= record.check_in_at:
            raise HTTPException(422, "Check-out must be after check-in")
        if end_at > now:
            raise HTTPException(422, "Check-out time cannot be in the future")
        if end_at - record.check_in_at > timedelta(hours=24):
            raise HTTPException(422, "A work interval cannot exceed 24 hours")

        locked = await self.session.scalar(
            select(PayrollRun.id)
            .where(
                PayrollRun.status.in_(['draft','approved']),
                PayrollRun.period_start <= day,
                PayrollRun.period_end >= day,
            )
            .limit(1)
        )
        if locked:
            raise HTTPException(409, "Payroll period is calculated or approved; discard draft before attendance corrections")

        overlaps = await self.session.scalar(
            select(AttendanceSegment.id)
            .where(
                AttendanceSegment.user_id == user_id,
                AttendanceSegment.work_date == day,
                AttendanceSegment.start_at < end_at,
                or_(AttendanceSegment.end_at.is_(None), AttendanceSegment.end_at > record.check_in_at),
            )
            .limit(1)
        )
        if overlaps:
            raise HTTPException(409, "The selected check-out time overlaps another attendance interval")

        record.check_out_at = end_at
        record.updated_by = actor_id
        migrated = AttendanceSegment(
            user_id=user_id,
            work_date=day,
            start_at=record.check_in_at,
            end_at=end_at,
            kind="work",
            created_by=actor_id,
            notes="Closed legacy open shift",
        )
        self.session.add(migrated)
        await self.session.flush()
        from app.modules.accounting.service import AccountingService
        await AccountingService(self.session).log_audit(
            user_id=actor_id,
            action='attendance.segment.close_legacy',
            entity_type='attendance_segment',
            entity_id=migrated.id,
            after_data={'user_id': user_id, 'work_date': str(day), 'start_at': record.check_in_at.isoformat(), 'end_at': end_at.isoformat(), 'kind': 'work'},
        )
        await self.session.commit()
        await self.session.refresh(record)
        return record

    async def delete_record(self, record_id: int, actor_id: int | None = None):
        from app.modules.workforce.model import AttendanceSegment, PayrollRun
        record = await self.session.get(AttendanceRecord, record_id)
        if record and await self.session.scalar(select(PayrollRun.id).where(PayrollRun.status.in_(['draft','approved']),PayrollRun.period_start<=record.work_date,PayrollRun.period_end>=record.work_date).limit(1)):
            raise HTTPException(409,"Payroll period is calculated or approved; discard draft before attendance corrections")
        if record and await self.session.scalar(select(AttendanceSegment.id).where(AttendanceSegment.user_id==record.user_id,AttendanceSegment.work_date==record.work_date).limit(1)):
            raise HTTPException(409,"Delete the intervals explicitly before deleting the day")
        if record is None:
            raise HTTPException(404, "Attendance record not found")
        from app.modules.accounting.service import AccountingService
        await AccountingService(self.session).log_audit(user_id=actor_id,action='attendance.day.delete',entity_type='attendance_record',entity_id=record.id,
            before_data={'user_id':record.user_id,'work_date':str(record.work_date),'status':record.status,'check_in_at':record.check_in_at.isoformat() if record.check_in_at else None,'check_out_at':record.check_out_at.isoformat() if record.check_out_at else None})
        await self.session.delete(record)
        await self.session.commit()

    async def monthly(self, month: str | None = None, start_date: date | None = None, end_date: date | None = None):
        if start_date is not None or end_date is not None:
            if start_date is None or end_date is None:raise HTTPException(422,"Both start and end required")
            if end_date<start_date or (end_date-start_date).days>62:raise HTTPException(422,"Invalid report date range")
            start,end=start_date,end_date
        else:
            if not month:raise HTTPException(422,"month or date range required")
            try:
                year,m=map(int,month.split('-',1));start=date(year,m,1);end=date(year,m,monthrange(year,m)[1])
            except (ValueError,TypeError) as exc:raise HTTPException(422,"month must use YYYY-MM") from exc
        today=local_now().date()
        from app.modules.workforce.model import AttendanceSegment
        from app.modules.workforce.service import day_minutes, schedule_length, leave_display_minutes
        historical_user_ids=select(AttendanceRecord.user_id).where(AttendanceRecord.work_date>=start,AttendanceRecord.work_date<=end)
        interval_users=select(AttendanceSegment.user_id).where(AttendanceSegment.work_date>=start,AttendanceSegment.work_date<=end)
        people=(await self.session.execute(select(User,AttendanceProfile,EmployeeProfile).join(AttendanceProfile,AttendanceProfile.user_id==User.id).outerjoin(EmployeeProfile,EmployeeProfile.user_id==User.id).where(or_(AttendanceProfile.is_enabled.is_(True),User.id.in_(historical_user_ids),User.id.in_(interval_users))).order_by(User.full_name,User.id))).all()
        user_ids=[u.id for u,_,_ in people]
        schedule_map,segments_map=await self._historical(user_ids,start,end)
        records=(await self.session.scalars(select(AttendanceRecord).where(AttendanceRecord.user_id.in_(user_ids),AttendanceRecord.work_date>=start,AttendanceRecord.work_date<=end))).all() if user_ids else []
        rec_map={(r.user_id,r.work_date):r for r in records}
        result=[]
        for user,profile,employee in people:
            summary={'user_id':user.id,'full_name':user.full_name,'department':employee.department if employee else None,'job_title':employee.job_title if employee else None,'present_days':0,'absent_days':0,'leave_days':0,'mission_days':0,'holiday_days':0,'missing_workdays':0,'total_work_minutes':0,'total_late_minutes':0,'total_early_leave_minutes':0,'total_overtime_minutes':0,'paid_leave_minutes':0,'unpaid_leave_minutes':0}
            cursor=start
            while cursor<=min(end,today):
                record=rec_map.get((user.id,cursor));segments=segments_map.get((user.id,cursor),[])
                schedule=self._effective(profile,schedule_map.get(user.id,[]),cursor)
                if record or segments:
                    status=(record.status if record else ('present' if any(s.kind=='work' for s in segments) else 'leave' if any(s.kind.endswith('leave') for s in segments) else 'mission'))
                    key={'present':'present_days','absent':'absent_days','leave':'leave_days','mission':'mission_days','holiday':'holiday_days'}[status]
                    summary[key]+=1
                    m=calculate_metrics(schedule,record,segments)
                    summary['total_work_minutes']+=m.worked_minutes
                    summary['total_late_minutes']+=m.late_minutes
                    summary['total_early_leave_minutes']+=m.early_leave_minutes
                    summary['total_overtime_minutes']+=m.overtime_minutes
                    day_summary = day_minutes(segments, record, int(schedule.break_minutes))
                    expected_minutes = schedule_length(schedule) if cursor.weekday() in parse_work_days(schedule.work_days) else 0
                    paid_leave, unpaid_leave = leave_display_minutes(
                        expected_minutes,
                        day_summary.get('work', 0),
                        day_summary.get('paid_leave', 0),
                        day_summary.get('unpaid_leave', 0),
                        day_summary.get('mission', 0),
                    )
                    summary['paid_leave_minutes'] += paid_leave
                    summary['unpaid_leave_minutes'] += unpaid_leave
                elif profile.is_enabled and (profile.tracking_start_date is None or cursor>=profile.tracking_start_date) and cursor.weekday() in parse_work_days(schedule.work_days):
                    summary['missing_workdays']+=1
                cursor+=timedelta(days=1)
            result.append(summary)
        return result
