from datetime import date
from typing import Literal
from fastapi import APIRouter,Depends,HTTPException,Query,Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user,require_permission
from app.modules.workforce.schemas import *
from app.modules.workforce.model import (WorkScheduleVersion,AttendanceSegment,CompensationVersion,PersonnelIncident,PayrollAdjustment,PayrollRun,PayrollLine,PayrollPayment)
from app.modules.workforce.service import WorkforceService

router=APIRouter(prefix='/workforce',tags=['workforce'],dependencies=[Depends(get_current_user)])
async def safe(db,coro):
    try:return await coro
    except IntegrityError as exc:
        await db.rollback();raise HTTPException(409,'Duplicate effective date, period or payment reference') from exc

@router.get('/schedules/{user_id}',dependencies=[Depends(require_permission('attendance.view'))])
async def schedules(user_id:int,db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(WorkScheduleVersion).where(WorkScheduleVersion.user_id==user_id).order_by(WorkScheduleVersion.effective_from.desc()).limit(100))).all())

@router.post('/schedules/{user_id}',dependencies=[Depends(require_permission('attendance.manage'))])
async def schedule(user_id:int,p:ScheduleIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).schedule(user_id,p,user.id))

@router.get('/compensations/{user_id}',dependencies=[Depends(require_permission('payroll.view'))])
async def compensations(user_id:int,db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(CompensationVersion).where(CompensationVersion.user_id==user_id).order_by(CompensationVersion.effective_from.desc()).limit(100))).all())

@router.post('/compensations/{user_id}',dependencies=[Depends(require_permission('payroll.manage'))])
async def compensation(user_id:int,p:CompensationIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).compensation(user_id,p,user.id))

@router.get('/segments',dependencies=[Depends(require_permission('attendance.view'))])
async def segments(user_id:int,date_from:date,date_to:date,db:AsyncSession=Depends(get_db)):
    if date_to<date_from or (date_to-date_from).days>62:raise HTTPException(422,'Maximum range 63 days')
    return list((await db.scalars(select(AttendanceSegment).where(AttendanceSegment.user_id==user_id,AttendanceSegment.work_date>=date_from,AttendanceSegment.work_date<=date_to).order_by(AttendanceSegment.start_at).limit(500))).all())

@router.post('/segments/{user_id}',dependencies=[Depends(require_permission('attendance.manage'))])
async def segment(user_id:int,p:SegmentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).segment(user_id,p,user.id))

@router.post('/segments/{user_id}/local',dependencies=[Depends(require_permission('attendance.manage'))])
async def segment_local(user_id:int,p:SegmentClockIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    from app.modules.attendance.service import local_clock_to_utc
    start=local_clock_to_utc(p.work_date,p.start_time)
    end=local_clock_to_utc(p.work_date,p.end_time,after=start)
    return await safe(db,WorkforceService(db).segment(user_id,SegmentIn(work_date=p.work_date,start_at=start,end_at=end,kind=p.kind,notes=p.notes),user.id))

@router.patch('/segments/{segment_id}',dependencies=[Depends(require_permission('attendance.manage'))])
async def correct_segment(segment_id:int,p:SegmentClockCorrection,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).update_segment(segment_id,p,user.id))

@router.post('/segments/{segment_id}/void',status_code=204,dependencies=[Depends(require_permission('attendance.manage'))])
async def void_segment(segment_id:int,p:SegmentVoidReason,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    await safe(db,WorkforceService(db).delete_segment(segment_id,user.id,p.reason));return Response(status_code=204)

@router.delete('/segments/{segment_id}',status_code=204,dependencies=[Depends(require_permission('attendance.manage'))])
async def delete_segment(segment_id:int,reason:str=Query(min_length=8,max_length=1000),user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    await safe(db,WorkforceService(db).delete_segment(segment_id,user.id,reason));return Response(status_code=204)

@router.get('/incidents',dependencies=[Depends(require_permission('hr.manage'))])
async def incidents(user_id:int|None=None,limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    q=select(PersonnelIncident).order_by(PersonnelIncident.event_date.desc(),PersonnelIncident.id.desc()).limit(limit)
    if user_id:q=q.where(PersonnelIncident.user_id==user_id)
    return list((await db.scalars(q)).all())

@router.post('/incidents',dependencies=[Depends(require_permission('hr.manage'))])
async def incident(p:IncidentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).incident_create(p,user.id))

@router.post('/incidents/{id}/{decision}',dependencies=[Depends(require_permission('payroll.approve'))])
async def decide(id:int,decision:Literal['confirmed','rejected'],user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).incident_decide(id,decision,user.id))

@router.get('/adjustments',dependencies=[Depends(require_permission('payroll.view'))])
async def adjustments(user_id:int|None=None,limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    q=select(PayrollAdjustment).order_by(PayrollAdjustment.id.desc()).limit(limit)
    if user_id:q=q.where(PayrollAdjustment.user_id==user_id)
    return list((await db.scalars(q)).all())

@router.post('/adjustments',dependencies=[Depends(require_permission('payroll.manage'))])
async def adjustment(p:AdjustmentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).adjustment_create(p,user.id))

@router.post('/adjustments/{id}/approve',dependencies=[Depends(require_permission('payroll.approve'))])
async def approve_adjustment(id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).adjustment_approve(id,user.id))

@router.get('/finance-controls',dependencies=[Depends(require_permission('payroll.view'))])
async def finance_control_report(db:AsyncSession=Depends(get_db)):
    from app.modules.workforce.reconciliation import finance_controls
    return await finance_controls(db)

@router.get('/payroll',dependencies=[Depends(require_permission('payroll.view'))])
async def runs(limit:int=Query(100,ge=1,le=200),db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(PayrollRun).order_by(PayrollRun.period_end.desc()).limit(limit))).all())

@router.post('/payroll',dependencies=[Depends(require_permission('payroll.manage'))])
async def build(p:PayrollRunIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).build_run(p,user.id))

@router.get('/payroll/{id}/lines',dependencies=[Depends(require_permission('payroll.view'))])
async def lines(id:int,db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(PayrollLine).where(PayrollLine.run_id==id).order_by(PayrollLine.user_id).limit(500))).all())

@router.delete('/payroll/{id}',status_code=204,dependencies=[Depends(require_permission('payroll.manage'))])
async def discard_draft_payroll(id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    await safe(db,WorkforceService(db).discard_draft(id,user.id));return Response(status_code=204)

@router.post('/payroll/{id}/approve',dependencies=[Depends(require_permission('payroll.approve'))])
async def approve_payroll(id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).approve_run(id,user.id))

@router.post('/payroll/lines/{id}/payments',dependencies=[Depends(require_permission('payroll.pay'))])
async def pay(id:int,p:PayrollPaymentIn,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    return await safe(db,WorkforceService(db).pay(id,p,user.id))

@router.get('/payroll/lines/{id}/payments',dependencies=[Depends(require_permission('payroll.view'))])
async def payments(id:int,db:AsyncSession=Depends(get_db)):
    return list((await db.scalars(select(PayrollPayment).where(PayrollPayment.line_id==id).order_by(PayrollPayment.id).limit(200))).all())

