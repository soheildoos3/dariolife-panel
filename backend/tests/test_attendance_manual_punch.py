from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.modules.attendance.schemas import AttendancePunchInRequest, AttendancePunchOutRequest
from app.modules.attendance.service import AttendanceService, local_clock_to_utc, local_now
from app.modules.workforce.model import AttendanceSegment


class FakeAsyncSession:
    def __init__(self, scalar_values=()):
        self.scalar_values = list(scalar_values)
        self.added = []
        self.committed = False

    async def scalar(self, _statement):
        if not self.scalar_values:
            raise AssertionError("Unexpected database scalar() call")
        return self.scalar_values.pop(0)

    def add(self, value):
        self.added.append(value)

    async def get(self, model, user_id):
        return SimpleNamespace(user_type='employee', status='active')

    async def flush(self):
        return None

    async def commit(self):
        self.committed = True

    async def refresh(self, _value):
        return None


@pytest.mark.parametrize(
    "payload,expected_date,expected_time",
    [
        ({"work_date": "2026-11-07", "check_in_time": "08:30"}, date(2026, 11, 7), time(8, 30)),
        ({"work_date": "2026-11-07", "check_in_time": "08:30:00"}, date(2026, 11, 7), time(8, 30)),
    ],
)
def test_manual_punch_in_payload_accepts_iso_date_and_24_hour_time(payload, expected_date, expected_time):
    parsed = AttendancePunchInRequest.model_validate(payload)
    assert parsed.work_date == expected_date
    assert parsed.check_in_time == expected_time


def test_manual_punch_out_payload_accepts_iso_date_and_24_hour_time():
    parsed = AttendancePunchOutRequest.model_validate(
        {"work_date": "2026-11-07", "check_out_time": "17:45"}
    )
    assert parsed.work_date == date(2026, 11, 7)
    assert parsed.check_out_time == time(17, 45)


def test_local_clock_conversion_keeps_historical_date_and_tehran_time():
    result = local_clock_to_utc(date(2026, 11, 7), time(8, 30))
    assert result == datetime(2026, 11, 7, 5, 0, tzinfo=timezone.utc)


def test_local_clock_conversion_moves_overnight_checkout_to_next_day():
    start = local_clock_to_utc(date(2026, 11, 7), time(22, 0))
    end = local_clock_to_utc(date(2026, 11, 7), time(6, 0), after=start)
    assert end == datetime(2026, 11, 8, 2, 30, tzinfo=timezone.utc)
    assert end > start


@pytest.mark.asyncio
async def test_punch_in_creates_historical_open_interval_with_supplied_time():
    profile = SimpleNamespace(is_enabled=True)
    session = FakeAsyncSession([profile, None, None, None, None, None, None])
    service = AttendanceService(session)

    result = await service.punch_in(
        user_id=41,
        actor_id=7,
        work_date=date(2026, 11, 7),
        check_in_time=time(8, 30),
    )

    interval = next(item for item in session.added if isinstance(item, AttendanceSegment))
    assert interval.work_date == date(2026, 11, 7)
    assert interval.start_at == datetime(2026, 11, 7, 5, 0, tzinfo=timezone.utc)
    assert interval.end_at is None
    assert result.check_in_at == interval.start_at
    assert result.status == "present"
    assert session.committed is True


@pytest.mark.asyncio
async def test_punch_out_closes_historical_open_interval_with_supplied_time():
    day = date(2026, 11, 7)
    start = local_clock_to_utc(day, time(8, 30))
    interval = SimpleNamespace(
        id=99,
        user_id=41,
        work_date=day,
        start_at=start,
        end_at=None,
        kind="work",
    )
    profile = SimpleNamespace(is_enabled=True)
    session = FakeAsyncSession([profile, interval, None, None, None])
    service = AttendanceService(session)

    result = await service.punch_out(
        user_id=41,
        actor_id=7,
        work_date=day,
        check_out_time=time(17, 0),
    )

    expected_end = local_clock_to_utc(day, time(17, 0))
    assert interval.end_at == expected_end
    assert result.check_in_at == start
    assert result.check_out_at == expected_end
    assert result.status == "present"
    assert session.committed is True


@pytest.mark.asyncio
async def test_punch_in_rejects_future_date():
    profile = SimpleNamespace(is_enabled=True)
    session = FakeAsyncSession([profile])
    service = AttendanceService(session)
    future_day = local_now().date() + timedelta(days=3)

    with pytest.raises(HTTPException) as exc:
        await service.punch_in(
            user_id=41,
            actor_id=7,
            work_date=future_day,
            check_in_time=time(9, 0),
        )

    assert exc.value.status_code == 422
    assert session.committed is False
