from datetime import date

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.modules.attendance.schemas import (
    AttendanceDailyRow,
    AttendanceMonthlyRow,
    AttendanceProfileRead,
    AttendanceProfileUpdate,
    AttendancePunchInRequest,
    AttendancePunchOutRequest,
    AttendanceRecordRead,
    AttendanceRecordUpsert,
)
from app.modules.attendance.service import AttendanceService, local_now
from app.modules.auth.dependencies import get_current_user, require_permission

router = APIRouter(prefix="/attendance", tags=["attendance"], dependencies=[Depends(get_current_user)])


@router.get("/profiles", response_model=list[AttendanceProfileRead], dependencies=[Depends(require_permission("attendance.view"))])
async def profiles(db: AsyncSession = Depends(get_db)):
    return await AttendanceService(db).list_profiles()


@router.patch("/profiles/{user_id}", response_model=AttendanceProfileRead, dependencies=[Depends(require_permission("attendance.manage"))])
async def update_profile(
    user_id: int,
    payload: AttendanceProfileUpdate,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    return await AttendanceService(db).update_profile(user_id, payload, user.id)


@router.get("/daily", response_model=list[AttendanceDailyRow], dependencies=[Depends(require_permission("attendance.view"))])
async def daily(
    work_date: date = Query(default_factory=lambda: local_now().date(), alias="date"),
    db: AsyncSession = Depends(get_db),
):
    return await AttendanceService(db).daily(work_date)


@router.put("/records/{user_id}/{work_date}", response_model=AttendanceRecordRead, dependencies=[Depends(require_permission("attendance.manage"))])
async def upsert_record(
    user_id: int,
    work_date: date,
    payload: AttendanceRecordUpsert,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    return await AttendanceService(db).upsert_record(user_id, work_date, payload, user.id)


@router.post("/records/{user_id}/check-in", response_model=AttendanceRecordRead, dependencies=[Depends(require_permission("attendance.manage"))])
async def check_in(
    user_id: int,
    payload: AttendancePunchInRequest | None = None,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    return await AttendanceService(db).punch_in(
        user_id,
        user.id,
        work_date=payload.work_date if payload else None,
        check_in_time=payload.check_in_time if payload else None,
    )


@router.post("/records/{user_id}/check-out", response_model=AttendanceRecordRead, dependencies=[Depends(require_permission("attendance.manage"))])
async def check_out(
    user_id: int,
    payload: AttendancePunchOutRequest | None = None,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    return await AttendanceService(db).punch_out(
        user_id,
        user.id,
        work_date=payload.work_date if payload else None,
        check_out_time=payload.check_out_time if payload else None,
    )


@router.delete("/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_permission("attendance.manage"))])
async def delete_record(record_id: int, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    await AttendanceService(db).delete_record(record_id,user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/monthly", response_model=list[AttendanceMonthlyRow], dependencies=[Depends(require_permission("attendance.view"))])
async def monthly(
    month: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    db: AsyncSession = Depends(get_db),
):
    return await AttendanceService(db).monthly(month=month, start_date=start_date, end_date=end_date)
