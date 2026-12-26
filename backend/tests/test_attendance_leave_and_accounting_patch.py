"""No live database or posting: executable invariants for new attendance/payroll controls."""
from datetime import date,datetime,time,timezone,timedelta
from decimal import Decimal
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from app.modules.attendance.service import calculate_metrics,local_clock_to_utc
from app.modules.workforce.schemas import SegmentClockCorrection,SegmentVoidReason,ScheduleIn
from app.modules.workforce.service import WorkforceService,credited_day_minutes,day_minutes,schedule_length,schedule_change_action,leave_display_minutes

DAY=date(2026,11,2)

def segment(kind,start,end):
    return SimpleNamespace(kind=kind,work_date=DAY,start_at=local_clock_to_utc(DAY,start),end_at=local_clock_to_utc(DAY,end),notes=None)

def test_two_work_periods_with_two_hour_unpaid_gap():
    intervals=[segment('work',time(8),time(10)),segment('unpaid_leave',time(10),time(12)),segment('work',time(12),time(17))]
    observed=day_minutes(intervals)
    assert observed['work']==420
    assert observed['unpaid_leave']==120
    assert credited_day_minutes(480,observed['work'],0)==(0,420)

def test_two_hour_paid_leave_counts_only_up_to_required_hours():
    observed=day_minutes([segment('work',time(8),time(10)),segment('paid_leave',time(10),time(12)),segment('work',time(12),time(17))])
    assert credited_day_minutes(480,observed['work'],observed['paid_leave'])==(60,480)

def test_full_day_paid_leave_with_one_hour_scheduled_break():
    leave=segment('paid_leave',time(8),time(17))
    assert day_minutes([leave])['paid_leave']==540  # physical interval
    assert credited_day_minutes(480,0,540)==(480,480)  # eligible payroll credit


def test_displayed_leave_is_capped_to_scheduled_time_after_breaks():
    assert leave_display_minutes(480, 0, 540, 0) == (480, 0)
    assert leave_display_minutes(480, 0, 0, 540) == (0, 480)
    assert leave_display_minutes(480, 240, 180, 180) == (180, 60)

def test_absence_and_mission_are_different_from_worked_minutes():
    observed=day_minutes([segment('work',time(8),time(12)),segment('mission',time(12),time(17))])
    assert observed['work']==240
    assert credited_day_minutes(480,observed['work'],observed['mission'])==(240,480)

def test_correction_requires_explicit_reason_and_timezone_safe_fields():
    payload={'start_time':'10:00','end_time':'12:00','kind':'paid_leave'}
    with pytest.raises(ValidationError):SegmentClockCorrection(**payload,reason='bad')
    with pytest.raises(ValidationError):SegmentVoidReason(reason='no')
    assert SegmentClockCorrection(**payload,reason='Corrected source form').kind=='paid_leave'

def test_invalid_shift_rejected_to_protect_payroll_denominators():
    with pytest.raises(ValidationError):ScheduleIn(effective_from=DAY,work_start=time(8),work_end=time(8),work_days=[0])
    with pytest.raises(ValidationError):ScheduleIn(effective_from=DAY,work_start=time(8),work_end=time(9),work_days=[0],break_minutes=60)


def test_schedule_can_replace_same_effective_date_only_before_attendance_is_recorded():
    assert schedule_change_action(DAY, DAY, DAY, False) == 'replace'
    assert schedule_change_action(DAY, DAY + timedelta(days=1), DAY, False) == 'create'
    with pytest.raises(HTTPException) as already_recorded:
        schedule_change_action(DAY, DAY, DAY, True)
    assert already_recorded.value.status_code == 409
    with pytest.raises(HTTPException) as new_snapshot_after_record:
        schedule_change_action(DAY - timedelta(days=1), DAY, DAY, True)
    assert new_snapshot_after_record.value.status_code == 409
    with pytest.raises(HTTPException) as historical:
        schedule_change_action(DAY, DAY - timedelta(days=1), DAY, False)
    assert historical.value.status_code == 409
    with pytest.raises(HTTPException) as out_of_order:
        schedule_change_action(DAY + timedelta(days=2), DAY + timedelta(days=1), DAY, False)
    assert out_of_order.value.status_code == 409

@pytest.mark.asyncio
async def test_draft_and_approved_payroll_both_lock_attendance():
    class DB:
        def __init__(self,status):self.status=status
        async def scalar(self,query):return SimpleNamespace(status=self.status)
    for status in ['draft','approved']:
        with pytest.raises(HTTPException) as e:
            await WorkforceService(DB(status)).unlocked(DAY)
        assert e.value.status_code==409

@pytest.mark.asyncio
async def test_correction_updates_interval_and_recomputes_day_without_duplicate():
    from app.modules.workforce.schemas import SegmentClockCorrection
    start=local_clock_to_utc(DAY,time(9))
    end=local_clock_to_utc(DAY,time(11))
    row=SimpleNamespace(id=22,user_id=41,work_date=DAY,start_at=start,end_at=end,kind='work',notes=None)
    class DB:
        def __init__(self):self.calls=0;self.committed=False
        async def get(self,model,identifier):return row
        async def scalar(self,stmt):
            self.calls+=1
            return [None,None,row,None][self.calls-1]
        async def commit(self):self.committed=True
        async def refresh(self,x):pass
    db=DB();svc=WorkforceService(db)
    seen=[]
    async def rebuilt(user,date,actor):seen.append((user,date,actor))
    async def audited(**kwargs):seen.append(kwargs)
    svc._rebuild_daily=rebuilt
    svc.ac.log_audit=audited
    change=SegmentClockCorrection(start_time='10:00',end_time='12:00',kind='unpaid_leave',reason='Correct entry from signed register')
    result=await svc.update_segment(22,change,7)
    assert result is row and row.kind=='unpaid_leave'
    assert row.start_at==local_clock_to_utc(DAY,time(10))
    assert seen[0]==(41,DAY,7)
    assert seen[1]['after_data']['reason']==change.reason
    assert db.committed

@pytest.mark.asyncio
async def test_void_segment_preserves_before_after_audit():
    row=SimpleNamespace(id=23,user_id=41,work_date=DAY,start_at=local_clock_to_utc(DAY,time(8)),
                        end_at=local_clock_to_utc(DAY,time(12)),kind='work',notes='wrong person')
    class DB:
        def __init__(self):self.calls=0;self.deleted=False;self.committed=False
        async def get(self,model,identifier):return row
        async def scalar(self,stmt):
            self.calls+=1
            return [None,None,row][self.calls-1]
        async def delete(self,x):self.deleted=True
        async def flush(self):pass
        async def commit(self):self.committed=True
    db=DB();svc=WorkforceService(db)
    audit=[]
    async def rebuild(*args):pass
    async def audited(**kwargs):audit.append(kwargs)
    svc._rebuild_daily=rebuild;svc.ac.log_audit=audited
    await svc.delete_segment(23,7,'Wrong attendance record')
    assert db.deleted and db.committed
    assert audit[0]['before_data']['kind']=='work'
    assert audit[0]['after_data']['reason']=='Wrong attendance record'
