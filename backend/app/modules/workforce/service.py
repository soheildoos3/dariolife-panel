"""Effective-dated attendance and payroll with explicit approval and ledger postings."""
from __future__ import annotations
import json
from calendar import monthrange
from collections import defaultdict
from datetime import date,datetime,timedelta,timezone,time
from decimal import Decimal, ROUND_HALF_UP
from fastapi import HTTPException
from sqlalchemy import select,func,or_
from sqlalchemy.ext.asyncio import AsyncSession
from app.modules.attendance.model import AttendanceProfile,AttendanceRecord
from app.modules.attendance.service import attendance_tz,parse_work_days,local_now,local_clock_to_utc
from app.modules.accounting.service import AccountingService
from app.modules.accounting.schemas import JournalCreate,JournalLineCreate
from app.modules.user.model import User
from app.modules.treasury.model import CashAccount
from app.modules.workforce.model import (WorkScheduleVersion,AttendanceSegment,CompensationVersion,PersonnelIncident,PayrollAdjustment,PayrollRun,PayrollLine,PayrollPayment)
from app.modules.workforce.schemas import *

CENT=Decimal('.01')
def money(value):return Decimal(value).quantize(CENT,rounding=ROUND_HALF_UP)
def err(s,code=409):raise HTTPException(code,s)
def nminutes(start,end):return max(0,int((end-start).total_seconds()//60))

def schedule_length(s:WorkScheduleVersion)->int:
    start=s.work_start.hour*60+s.work_start.minute
    end=s.work_end.hour*60+s.work_end.minute
    return max(0,(end-start)%1440-int(s.break_minutes))

def active_at(versions,on):
    """Return the last effective snapshot no later than the given date."""
    return next((v for v in reversed(versions) if v.effective_from<=on),None)


def schedule_change_action(latest_effective: date | None, effective: date, today: date, has_facts: bool) -> str:
    """Decide whether a schedule snapshot can be added or safely replaced."""
    if effective < today:
        raise HTTPException(409, 'Historical schedule changes require a controlled adjustment')
    if latest_effective is not None and effective < latest_effective:
        raise HTTPException(409, 'A new schedule cannot precede the latest effective schedule')
    if has_facts:
        raise HTTPException(409, 'Attendance is already recorded for this date; choose a later date for the new schedule')
    if latest_effective == effective:
        return 'replace'
    return 'create'

def calendar_expected(versions,month_start):
    last=date(month_start.year,month_start.month,monthrange(month_start.year,month_start.month)[1]);on=month_start;minutes=0
    while on<=last:
        s=active_at(versions,on)
        if s and on.weekday() in parse_work_days(s.work_days):minutes+=schedule_length(s)
        on+=timedelta(days=1)
    return minutes

def credited_day_minutes(expected:int, worked:int, paid_leave_or_mission:int)->tuple[int,int]:
    """Return (credited leave, payable regular coverage), capped by a day's expected minutes."""
    credited_leave=min(max(0,expected-worked),paid_leave_or_mission)
    return credited_leave,min(expected,worked+credited_leave)

def leave_display_minutes(expected:int, worked:int, paid_leave:int, unpaid_leave:int, mission:int=0)->tuple[int,int]:
    """Cap displayed leave to remaining scheduled time, excluding planned breaks."""
    remaining=max(0,expected-max(0,worked)-max(0,mission))
    paid=min(max(0,paid_leave),remaining)
    remaining-=paid
    unpaid=min(max(0,unpaid_leave),remaining)
    return paid,unpaid

def day_minutes(segments, record=None, break_minutes=0):
    if segments:
        result=defaultdict(int)
        for s in segments:
            if s.end_at is not None:result[s.kind]+=nminutes(s.start_at,s.end_at)
        if any(s.kind=='work' and s.notes=='Legacy attendance record migrated to interval' for s in segments):
            result['work']=max(0,result['work']-break_minutes)
        return dict(result)
    if record is not None and record.status=='present' and record.check_in_at and record.check_out_at:
        return {'work':max(0,nminutes(record.check_in_at,record.check_out_at)-break_minutes)}
    return {}

class WorkforceService:
    def __init__(self,db:AsyncSession):self.db=db;self.ac=AccountingService(db)
    async def unlocked(self,on:date):
        # A draft payroll also freezes its input snapshot. Discard it and recalculate
        # after correcting attendance, otherwise a stale draft could be approved.
        run=await self.db.scalar(select(PayrollRun).where(
            PayrollRun.status.in_(['draft','approved']),
            PayrollRun.period_start<=on,PayrollRun.period_end>=on).limit(1))
        if run:
            if run.status=='draft':err('Draft payroll covers this date; discard draft and recalculate after the correction')
            err('Approved payroll period is locked; post a controlled correction in a later period')

    async def employee(self,user_id,*,for_attendance=False):
        x=await self.db.get(User,user_id)
        allowed={'employee','tailor'} if for_attendance else {'employee'}
        if not x or x.user_type not in allowed:err('Eligible personnel user not found',404)
        return x

    async def schedule(self,user_id,p:ScheduleIn,actor):
        person = await self.employee(user_id, for_attendance=True)
        if person.status != 'active':
            err('برنامه کاری فقط برای نیروی فعال قابل تنظیم است', 409)

        # Serialize schedule changes for this employee before checking history.
        await self.db.scalar(select(User).where(User.id == user_id).with_for_update())
        await self.unlocked(p.effective_from)
        if await self.db.scalar(select(PayrollRun.id).where(
            PayrollRun.status.in_(['draft','approved']),
            PayrollRun.period_end >= p.effective_from,
        ).limit(1)):
            err('این تغییر روی یک دوره حقوقی موجود اثر می‌گذارد؛ ابتدا پیش‌نویس مرتبط را تعیین تکلیف کنید')

        today = local_now().date()
        if p.effective_from < today:
            err('تغییر برنامه برای تاریخ گذشته مجاز نیست؛ اصلاح سوابق باید از مسیر تعدیل رسمی انجام شود')

        profile = await self.db.scalar(select(AttendanceProfile).where(
            AttendanceProfile.user_id == user_id,
        ).with_for_update())
        if not profile or not profile.is_enabled:
            err('ابتدا حضور و غیاب این نیرو را فعال کنید')

        latest = await self.db.scalar(select(WorkScheduleVersion).where(
            WorkScheduleVersion.user_id == user_id,
        ).order_by(WorkScheduleVersion.effective_from.desc()).with_for_update().limit(1))

        has_record = await self.db.scalar(select(AttendanceRecord.id).where(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.work_date == p.effective_from,
        ).limit(1))
        has_segment = await self.db.scalar(select(AttendanceSegment.id).where(
            AttendanceSegment.user_id == user_id,
            AttendanceSegment.work_date == p.effective_from,
        ).limit(1))
        action = schedule_change_action(
            latest.effective_from if latest else None,
            p.effective_from,
            today,
            bool(has_record or has_segment),
        )

        schedule_values = {
            'work_start': p.work_start,
            'work_end': p.work_end,
            'work_days': ','.join(map(str, sorted(p.work_days))),
            'grace_minutes': p.grace_minutes,
            'break_minutes': p.break_minutes,
        }
        before = None
        if action == 'replace' and latest is not None:
            before = {
                'effective_from': str(latest.effective_from),
                'work_start': latest.work_start.isoformat(),
                'work_end': latest.work_end.isoformat(),
                'work_days': latest.work_days,
                'grace_minutes': latest.grace_minutes,
                'break_minutes': latest.break_minutes,
            }
            for key, value in schedule_values.items():
                setattr(latest, key, value)
            item = latest
        else:
            item = WorkScheduleVersion(
                user_id=user_id,
                created_by=actor,
                effective_from=p.effective_from,
                **schedule_values,
            )
            self.db.add(item)

        if p.effective_from <= today:
            profile.work_start = p.work_start
            profile.work_end = p.work_end
            profile.grace_minutes = p.grace_minutes
            profile.break_minutes = p.break_minutes
            profile.work_days = schedule_values['work_days']

        await self.db.flush()
        await self.ac.log_audit(
            user_id=actor,
            action='attendance.schedule.replace' if action == 'replace' else 'attendance.schedule.create',
            entity_type='work_schedule_version',
            entity_id=item.id,
            before_data=before,
            after_data={
                'user_id': user_id,
                'effective_from': str(p.effective_from),
                'work_start': p.work_start.isoformat(),
                'work_end': p.work_end.isoformat(),
                'work_days': schedule_values['work_days'],
                'grace_minutes': p.grace_minutes,
                'break_minutes': p.break_minutes,
            },
        )
        await self.db.commit()
        await self.db.refresh(item)
        return item

    async def compensation(self,user_id,p:CompensationIn,actor):
        await self.employee(user_id);await self.unlocked(p.effective_from)
        if await self.db.scalar(select(PayrollRun.id).where(PayrollRun.status.in_(['draft','approved']),
            PayrollRun.period_end>=p.effective_from).limit(1)):
            err('New compensation affects an existing payroll: discard the draft or use a separate adjustment')
        if p.effective_from<local_now().date():err('Backdated compensation requires a separately approved adjustment')
        # Lock employee to serialize concurrent version additions.
        await self.db.scalar(select(User).where(User.id==user_id).with_for_update())
        latest=await self.db.scalar(select(CompensationVersion).where(CompensationVersion.user_id==user_id).order_by(CompensationVersion.effective_from.desc()).limit(1))
        if latest and p.effective_from<=latest.effective_from:err('Compensation must become effective after prior version')
        x=CompensationVersion(user_id=user_id,created_by=actor,**p.model_dump())
        self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def segment(self,user_id,p:SegmentIn,actor):
        await self.employee(user_id,for_attendance=True);await self.unlocked(p.work_date)
        now_utc = datetime.now(timezone.utc)
        if p.work_date > local_now().date():
            err('ثبت کارکرد برای تاریخ آینده مجاز نیست', 422)
        if p.start_at > now_utc or p.end_at > now_utc:
            err('ساعت شروع یا پایان کارکرد نمی‌تواند در آینده باشد', 422)
        # Profile lock serializes all interval mutations for a worker (including concurrent admins).
        profile=await self.db.scalar(select(AttendanceProfile).where(AttendanceProfile.user_id==user_id).with_for_update())
        if not profile or not profile.is_enabled:err('Attendance not enabled')
        local_date=p.start_at.astimezone(attendance_tz()).date()
        if local_date!=p.work_date:err('Segment start must fall on its local work date',422)
        overlapping=await self.db.scalar(select(AttendanceSegment.id).where(AttendanceSegment.user_id==user_id,AttendanceSegment.start_at<p.end_at,or_(AttendanceSegment.end_at.is_(None), AttendanceSegment.end_at>p.start_at)).limit(1))
        if overlapping:err('Attendance segments for one person cannot overlap')
        # Legacy single-shift record that was not migrated is also a protected interval.
        legacy=await self.db.scalar(select(AttendanceRecord).where(AttendanceRecord.user_id==user_id,AttendanceRecord.work_date==p.work_date).with_for_update())
        has_segments=await self.db.scalar(select(AttendanceSegment.id).where(AttendanceSegment.user_id==user_id,AttendanceSegment.work_date==p.work_date).limit(1))
        if legacy and legacy.check_in_at and not legacy.check_out_at:
            err('Close the existing open shift before manually adding another interval')
        if legacy and legacy.check_in_at and legacy.check_out_at and not has_segments:
            if legacy.check_in_at<p.end_at and legacy.check_out_at>p.start_at:err('New interval overlaps legacy work interval')
            self.db.add(AttendanceSegment(user_id=user_id,work_date=p.work_date,start_at=legacy.check_in_at,end_at=legacy.check_out_at,kind='work',notes='Legacy attendance record migrated to interval',created_by=legacy.recorded_by or actor))
        x=AttendanceSegment(user_id=user_id,work_date=p.work_date,start_at=p.start_at,end_at=p.end_at,kind=p.kind,notes=p.notes,created_by=actor)
        self.db.add(x)
        if legacy is None:
            status='present' if p.kind=='work' else 'mission' if p.kind=='mission' else 'leave' if 'leave' in p.kind else 'present'
            legacy=AttendanceRecord(user_id=user_id,work_date=p.work_date,recorded_by=actor,updated_by=actor,status=status)
            self.db.add(legacy)
        if p.kind=='work':
            legacy.status='present';legacy.check_in_at=min(legacy.check_in_at,p.start_at) if legacy.check_in_at else p.start_at;legacy.check_out_at=max(legacy.check_out_at,p.end_at) if legacy.check_out_at else p.end_at
        legacy.updated_by=actor
        await self.db.flush()
        await self._rebuild_daily(user_id,p.work_date,actor)
        await self.ac.log_audit(user_id=actor,action='attendance.segment.create',entity_type='attendance_segment',entity_id=x.id,
            after_data={'work_date':str(x.work_date),'kind':x.kind,'start_at':x.start_at.isoformat(),'end_at':x.end_at.isoformat(),'notes':x.notes})
        await self.db.commit();await self.db.refresh(x);return x

    @staticmethod
    def _segment_snapshot(x):
        return {'user_id':x.user_id,'work_date':str(x.work_date),'start_at':x.start_at.isoformat(),
            'end_at':x.end_at.isoformat() if x.end_at else None,'kind':x.kind,'notes':x.notes}

    async def _rebuild_daily(self,user_id,work_date,actor):
        """Daily legacy row is a summary, not a second attendance fact."""
        intervals=(await self.db.scalars(select(AttendanceSegment).where(
            AttendanceSegment.user_id==user_id,AttendanceSegment.work_date==work_date)
            .order_by(AttendanceSegment.start_at))).all()
        row=await self.db.scalar(select(AttendanceRecord).where(
            AttendanceRecord.user_id==user_id,AttendanceRecord.work_date==work_date).with_for_update())
        if not intervals:
            if row is not None:
                await self.db.delete(row)
            return
        if row is None:
            row=AttendanceRecord(user_id=user_id,work_date=work_date,recorded_by=actor)
            self.db.add(row)
        works=[x for x in intervals if x.kind=='work']
        if works:
            row.status='present'
            row.check_in_at=min(x.start_at for x in works)
            closed=[x.end_at for x in works if x.end_at is not None]
            row.check_out_at=max(closed) if closed and len(closed)==len(works) else None
        else:
            row.status=('mission' if any(x.kind=='mission' for x in intervals) else
                'leave' if any('leave' in x.kind for x in intervals) else 'absent')
            row.check_in_at=None;row.check_out_at=None
        row.leave_type=('با حقوق' if any(x.kind=='paid_leave' for x in intervals) else
                        'بدون حقوق' if any(x.kind=='unpaid_leave' for x in intervals) else None)
        row.updated_by=actor

    async def update_segment(self,id,p,actor):
        x=await self.db.get(AttendanceSegment,id)
        if not x:err('Attendance interval not found',404)
        await self.unlocked(x.work_date)
        await self.db.scalar(select(AttendanceProfile).where(
            AttendanceProfile.user_id==x.user_id).with_for_update())
        x=await self.db.scalar(select(AttendanceSegment).where(AttendanceSegment.id==id).with_for_update())
        if x is None:err('Attendance interval not found',404)
        if x.end_at is None:err('Open shift: use check-out before correcting its times')
        if x.work_date > local_now().date():err('Future attendance cannot be corrected as a completed interval',422)
        from app.modules.workforce.schemas import SegmentClockCorrection
        assert isinstance(p,SegmentClockCorrection)
        start=local_clock_to_utc(x.work_date,p.start_time)
        end=local_clock_to_utc(x.work_date,p.end_time,after=start)
        if end<=start or end-start>timedelta(hours=24):err('Invalid interval duration',422)
        if end > datetime.now(timezone.utc):err('Attendance times cannot be in the future',422)
        conflict=await self.db.scalar(select(AttendanceSegment.id).where(
            AttendanceSegment.user_id==x.user_id,AttendanceSegment.id!=id,
            AttendanceSegment.start_at<end,
            or_(AttendanceSegment.end_at.is_(None),AttendanceSegment.end_at>start)).limit(1))
        if conflict:err('The changed interval overlaps another interval')
        before=self._segment_snapshot(x)
        x.start_at=start;x.end_at=end;x.kind=p.kind;x.notes=p.notes
        await self._rebuild_daily(x.user_id,x.work_date,actor)
        await self.ac.log_audit(user_id=actor,action='attendance.segment.correct',entity_type='attendance_segment',entity_id=id,
            before_data=before,after_data={**self._segment_snapshot(x),'reason':p.reason})
        await self.db.commit();await self.db.refresh(x);return x

    async def delete_segment(self,id,actor,reason):
        if len(reason.strip())<8:err('Correction reason must be at least 8 characters',422)
        x=await self.db.get(AttendanceSegment,id)
        if not x:err('Attendance interval not found',404)
        await self.unlocked(x.work_date)
        await self.db.scalar(select(AttendanceProfile).where(
            AttendanceProfile.user_id==x.user_id).with_for_update())
        x=await self.db.scalar(select(AttendanceSegment).where(AttendanceSegment.id==id).with_for_update())
        if x is None:err('Attendance interval not found',404)
        if x.end_at is None:err('Close open shift before removing it')
        before=self._segment_snapshot(x)
        await self.db.delete(x);await self.db.flush()
        await self._rebuild_daily(x.user_id,x.work_date,actor)
        await self.ac.log_audit(user_id=actor,action='attendance.segment.void',entity_type='attendance_segment',entity_id=id,
            before_data=before,after_data={'reason':reason.strip()})
        await self.db.commit()

    async def discard_draft(self,id,actor):
        run=await self.db.scalar(select(PayrollRun).where(PayrollRun.id==id).with_for_update())
        if run is None:err('Payroll run not found',404)
        if run.status!='draft' or run.journal_entry_id is not None:
            err('Only an unapproved, unposted payroll draft can be discarded')
        lines=(await self.db.scalars(select(PayrollLine).where(PayrollLine.run_id==run.id).with_for_update())).all()
        for line in lines:
            if line.paid_amount or await self.db.scalar(select(PayrollPayment.id).where(PayrollPayment.line_id==line.id).limit(1)):
                err('Draft has payments; it cannot be discarded')
        snapshot={'id':run.id,'start':str(run.period_start),'end':str(run.period_end),'lines':len(lines)}
        for line in lines:await self.db.delete(line)
        await self.db.delete(run)
        await self.ac.log_audit(user_id=actor,action='payroll.draft.discard',entity_type='payroll_run',entity_id=id,
            before_data=snapshot,after_data={'reason':'Recalculate payroll after attendance correction'})
        await self.db.commit()

    async def incident_create(self,p:IncidentIn,actor):
        await self.employee(p.user_id)
        x=PersonnelIncident(**p.model_dump(),reported_by=actor)
        self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def incident_decide(self,id,decision,actor):
        x=await self.db.scalar(select(PersonnelIncident).where(PersonnelIncident.id==id).with_for_update())
        if not x:err('Incident not found',404)
        if x.status!='reported':err('Incident already decided')
        if x.reported_by==actor:err('Reporter cannot approve their own incident')
        x.status=decision;x.decided_by=actor;x.decided_at=datetime.now(timezone.utc)
        await self.db.commit();return x

    async def adjustment_create(self,p:AdjustmentIn,actor):
        await self.employee(p.user_id);await self.unlocked(p.effective_date)
        x=PayrollAdjustment(**p.model_dump(),created_by=actor)
        self.db.add(x);await self.db.commit();await self.db.refresh(x);return x

    async def adjustment_approve(self,id,actor):
        x=await self.db.scalar(select(PayrollAdjustment).where(PayrollAdjustment.id==id).with_for_update())
        if not x:err('Adjustment not found',404)
        if x.status!='pending':err('Adjustment already decided')
        if x.created_by==actor:err('Creator may not approve own payroll adjustment')
        await self.unlocked(x.effective_date)
        x.status='approved';x.approved_by=actor
        await self.db.commit();return x

    async def build_run(self,p:PayrollRunIn,actor:int):
        if p.period_end>local_now().date():err('Payroll may not be closed for future periods')
        # SQL exclusion constraint is final protection against overlapping runs (including concurrent requests).
        overlapping=await self.db.scalar(select(PayrollRun.id).where(PayrollRun.period_start<=p.period_end,PayrollRun.period_end>=p.period_start).limit(1))
        if overlapping:err('Payroll period overlaps an existing run')
        run=PayrollRun(**p.model_dump(),created_by=actor)
        self.db.add(run);await self.db.flush()
        # Limit work to employees with an existing rate by period end.
        user_ids=(await self.db.scalars(select(CompensationVersion.user_id).where(CompensationVersion.effective_from<=p.period_end).distinct())).all()
        if not user_ids:err('No compensation versions effective for this period')
        schedules=(await self.db.scalars(select(WorkScheduleVersion).where(WorkScheduleVersion.user_id.in_(user_ids),WorkScheduleVersion.effective_from<=p.period_end).order_by(WorkScheduleVersion.user_id,WorkScheduleVersion.effective_from))).all()
        contracts=(await self.db.scalars(select(CompensationVersion).where(CompensationVersion.user_id.in_(user_ids),CompensationVersion.effective_from<=p.period_end).order_by(CompensationVersion.user_id,CompensationVersion.effective_from))).all()
        rows=(await self.db.scalars(select(AttendanceSegment).where(AttendanceSegment.user_id.in_(user_ids),AttendanceSegment.work_date>=p.period_start,AttendanceSegment.work_date<=p.period_end))).all()
        legacy=(await self.db.scalars(select(AttendanceRecord).where(AttendanceRecord.user_id.in_(user_ids),AttendanceRecord.work_date>=p.period_start,AttendanceRecord.work_date<=p.period_end))).all()
        adjustments=(await self.db.scalars(select(PayrollAdjustment).where(PayrollAdjustment.user_id.in_(user_ids),PayrollAdjustment.effective_date>=p.period_start,PayrollAdjustment.effective_date<=p.period_end,PayrollAdjustment.status=='approved'))).all()
        sch=defaultdict(list);ctr=defaultdict(list);segs=defaultdict(list);old={};adj=defaultdict(list)
        for x in schedules:sch[x.user_id].append(x)
        for x in contracts:ctr[x.user_id].append(x)
        for x in rows:segs[x.user_id,x.work_date].append(x)
        for x in legacy:old[x.user_id,x.work_date]=x
        for x in adjustments:adj[x.user_id].append(x)
        count=0
        for uid in user_ids:
            if not sch[uid] or not ctr[uid]:continue
            days=[];on=p.period_start;gross_base=Decimal('0');expected_sum=worked_sum=paid_sum=0
            while on<=p.period_end:
                s=active_at(sch[uid],on);c=active_at(ctr[uid],on)
                if s and c and c.basis!='piece_external':
                    expected=schedule_length(s) if on.weekday() in parse_work_days(s.work_days) else 0
                    d=day_minutes(segs[uid,on],old.get((uid,on)),int(s.break_minutes))
                    worked=d.get('work',0)
                    # A full-day leave interval may cover a non-paid scheduled break.
                    # Never credit more paid leave than the remaining scheduled hours.
                    paid,eligible=credited_day_minutes(expected,worked,d.get('paid_leave',0)+d.get('mission',0))
                    if c.basis=='monthly':
                        denominator=calendar_expected(sch[uid],date(on.year,on.month,1))
                        earned=Decimal(c.base_amount)*Decimal(eligible)/Decimal(denominator) if denominator>0 else Decimal('0')
                    else:
                        earned=Decimal(c.base_amount)*Decimal(eligible)/Decimal(60)
                    gross_base+=earned;expected_sum+=expected;worked_sum+=worked;paid_sum+=paid
                    days.append({'date':str(on),'schedule_id':s.id,'contract_id':c.id,'expected_minutes':expected,'worked_minutes':worked,'paid_leave_minutes':paid,'earned':str(money(earned))})
                on+=timedelta(days=1)
            if not days:continue
            rate=active_at(ctr[uid],p.period_end)
            if rate is None or rate.basis=='piece_external':continue
            amounts=defaultdict(lambda:Decimal('0'));ot_minutes=0;ot_amount=Decimal('0')
            for a in adj[uid]:
                if a.kind=='overtime_minutes':
                    ot_minutes+=a.minutes
                    dated_rate=active_at(ctr[uid],a.effective_date)
                    if not dated_rate or dated_rate.basis=='piece_external':err('Overtime adjustment has no eligible rate on its date')
                    month_total=calendar_expected(sch[uid],date(a.effective_date.year,a.effective_date.month,1))
                    if dated_rate.basis=='monthly' and month_total==0:err('Cannot calculate overtime without scheduled hours')
                    normal_hourly=(Decimal(dated_rate.base_amount)*Decimal(60)/Decimal(month_total)) if dated_rate.basis=='monthly' else Decimal(dated_rate.base_amount)
                    ot_amount+=normal_hourly*Decimal(a.minutes)/Decimal(60)*Decimal(dated_rate.overtime_multiplier)
                else:amounts[a.kind]+=Decimal(a.amount)
            # Never automatically pay unapproved overtime; use the approved adjustment minutes.
            overtime=money(ot_amount)
            base=money(gross_base);bonus=money(amounts['bonus']);allowance=money(amounts['allowance'])
            tax=money(amounts['tax_withheld']);ins=money(amounts['insurance_withheld']);other=money(amounts['other_withheld'])
            gross=base+overtime+bonus+allowance;net=gross-tax-ins-other
            if net<0:err('Payroll deductions exceed gross for employee %s'%uid)
            self.db.add(PayrollLine(run_id=run.id,user_id=uid,contract_id=rate.id,worked_minutes=worked_sum,paid_leave_minutes=paid_sum,expected_minutes=expected_sum,overtime_minutes=ot_minutes,base_earned=base,overtime_pay=overtime,bonus=bonus,allowance=allowance,tax_withheld=tax,insurance_withheld=ins,other_deduction=other,gross=gross,net=net,snapshot=json.dumps({'daily':days,'adjustments':[a.id for a in adj[uid]],'policy':'approved overtime only; no auto incident deductions'},ensure_ascii=False)))
            count+=1
        if count==0:err('No eligible payroll employees with valid schedules')
        await self.db.commit();await self.db.refresh(run)
        return {'id':run.id,'status':run.status,'employees':count}

    async def approve_run(self,id,actor):
        run=await self.db.scalar(select(PayrollRun).where(PayrollRun.id==id).with_for_update())
        if not run:err('Payroll run missing',404)
        if run.status!='draft':err('Payroll must be draft')
        if run.created_by==actor:err('Payroll creator cannot approve same run')
        lines=(await self.db.scalars(select(PayrollLine).where(PayrollLine.run_id==id).with_for_update())).all()
        gross=money(sum((x.gross for x in lines),Decimal('0')))
        net=money(sum((x.net for x in lines),Decimal('0')))
        tax=money(sum((x.tax_withheld for x in lines),Decimal('0')))
        ins=money(sum((x.insurance_withheld for x in lines),Decimal('0')))
        other=money(sum((x.other_deduction for x in lines),Decimal('0')))
        if gross != net+tax+ins+other:err('Unbalanced payroll aggregate')
        if gross==0:err('Payroll has no wages; no posting')
        codes=[('6400',gross),('2110',-net),('2130',-tax),('2140',-ins),('2160',-other)]
        journal_lines=[]
        for code,amount in codes:
            if not amount:continue
            ac=await self.ac.account_by_code(code)
            journal_lines.append(JournalLineCreate(account_id=ac.id,debit=amount if amount>0 else Decimal('0'),credit=-amount if amount<0 else Decimal('0')))
        j=await self.ac.post(JournalCreate(entry_date=run.period_end,description=f'Payroll {run.period_start}/{run.period_end}',source_type='payroll_run',source_id=run.id,lines=journal_lines),actor,commit=False)
        run.status='approved';run.approved_by=actor;run.approved_at=datetime.now(timezone.utc);run.journal_entry_id=j.id
        await self.ac.log_audit(user_id=actor,action='payroll.approve',entity_type='payroll_run',entity_id=run.id,
            after_data={'journal_entry_id':j.id,'gross':str(gross),'net':str(net),'employees':len(lines)})
        await self.db.commit();return run

    async def pay(self,line_id,p:PayrollPaymentIn,actor):
        line=await self.db.scalar(select(PayrollLine).where(PayrollLine.id==line_id).with_for_update())
        if not line:err('Payroll line not found',404)
        run=await self.db.get(PayrollRun,line.run_id)
        if run.status!='approved':err('Payroll not approved')
        cash=await self.db.get(CashAccount,p.bank_account_id)
        if not cash or not cash.is_active:err('Cash account not found')
        cash_ac=await self.ac.account_by_code(cash.account_code)
        if cash_ac.account_type!='asset':err('Cash account is not an asset')
        amount=money(p.amount)
        if amount>money(line.net)-money(line.paid_amount):err('Payment exceeds unpaid employee net')
        pay=PayrollPayment(line_id=line_id,bank_account_id=p.bank_account_id,amount=amount,paid_on=p.paid_on,external_reference=p.external_reference,journal_entry_id=0,created_by=actor)
        self.db.add(pay);await self.db.flush()
        liability=await self.ac.account_by_code('2110')
        j=await self.ac.post(JournalCreate(entry_date=p.paid_on,description=f'Employee {line.user_id} payroll payment',source_type='payroll_payment',source_id=pay.id,lines=[JournalLineCreate(account_id=liability.id,debit=amount),JournalLineCreate(account_id=cash_ac.id,credit=amount)]),actor,commit=False)
        pay.journal_entry_id=j.id;line.paid_amount=money(line.paid_amount)+amount
        await self.ac.log_audit(user_id=actor,action='payroll.salary.pay',entity_type='payroll_payment',entity_id=pay.id,
            after_data={'line_id':line_id,'amount':str(amount),'journal_entry_id':j.id})
        await self.db.commit();await self.db.refresh(pay);return pay
