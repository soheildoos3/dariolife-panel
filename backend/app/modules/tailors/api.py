from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select, func, case, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload

from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, permission_codes, require_any_permission, require_permission
from app.modules.catalog.model import Product
from app.modules.accounting.service import AccountingService
from app.modules.tailors.model import TailorWork, TailorWorkEvent
from app.modules.tailors.schemas import MonthlyStats, TailorRead, TailorStats, WorkCreate, WorkRead, WorkReport, WorkUpdate, WorkEventRead, VoidWorkEvent
from app.modules.user.model import User
from app.modules.inventory_operations.numbers import next_document_number

router = APIRouter(prefix="/tailors", tags=["tailors"], dependencies=[Depends(get_current_user)])


@router.get("", response_model=list[TailorRead], dependencies=[Depends(require_permission("tailors.view"))])
async def list_tailors(user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query = select(User).where(User.user_type == "tailor", User.status == "active")
    if user.user_type == "tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser:
        query = query.where(User.id == user.id)
    users = list((await db.execute(query.order_by(User.full_name))).scalars().all())
    return [{"id":u.id,"full_name":u.full_name,"phone":u.phone,"status":u.status,"panel_access":u.panel_access,"role_id":u.role_id} for u in users]


@router.get("/works", response_model=list[WorkRead], dependencies=[Depends(require_permission("tailors.view"))])
async def list_works(tailor_user_id: int | None = None, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query = select(TailorWork).order_by(TailorWork.id.desc())
    if user.user_type == "tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser:
        tailor_user_id = user.id
    if tailor_user_id is not None:
        query = query.where(TailorWork.tailor_user_id == tailor_user_id)
    return list((await db.execute(query)).scalars().all())


@router.get("/works/paged", dependencies=[Depends(require_permission("tailors.view"))])
async def paged_works(tailor_user_id:int|None=None,q:str|None=None,status:str|None=None,offset:int=0,limit:int=30,
                      user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    if offset < 0 or limit < 1 or limit > 100: raise HTTPException(422,"شماره یا اندازه صفحه معتبر نیست")
    stmt=select(TailorWork)
    if user.user_type=="tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser:
        tailor_user_id=user.id
    if tailor_user_id is not None: stmt=stmt.where(TailorWork.tailor_user_id==tailor_user_id)
    if status: stmt=stmt.where(TailorWork.status==status)
    if q and q.strip(): stmt=stmt.where(TailorWork.work_no.ilike(f"%{q.strip()[:100]}%"))
    total=await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows=(await db.scalars(stmt.order_by(TailorWork.id.desc()).offset(offset).limit(limit))).all()
    return {"items":[WorkRead.model_validate(x).model_dump(mode="json") for x in rows],"total":total,"offset":offset,"limit":limit}


@router.get("/works/{work_id}/events",response_model=list[WorkEventRead],dependencies=[Depends(require_permission("tailors.view"))])
async def work_events(work_id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    work=await db.get(TailorWork,work_id)
    if work is None: raise HTTPException(404,"کار پیدا نشد")
    if user.user_type=="tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser and work.tailor_user_id!=user.id:
        raise HTTPException(403,"دسترسی به این کار مجاز نیست")
    return (await db.scalars(select(TailorWorkEvent).where(TailorWorkEvent.work_id==work_id).order_by(TailorWorkEvent.id.desc()).limit(250))).all()


@router.post("/works/{work_id}/events/{event_id}/void",response_model=WorkRead,dependencies=[Depends(require_permission("tailors.manage"))])
async def void_work_event(work_id:int,event_id:int,p:VoidWorkEvent,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    work=await db.scalar(select(TailorWork).where(TailorWork.id==work_id).with_for_update())
    if not work: raise HTTPException(404,"کار پیدا نشد")
    event=await db.scalar(select(TailorWorkEvent).where(TailorWorkEvent.id==event_id,TailorWorkEvent.work_id==work_id).with_for_update())
    if not event: raise HTTPException(404,"ثبت تحویل پیدا نشد")
    if event.voided_at: raise HTTPException(409,"این ثبت قبلاً اصلاح و باطل شده است")
    if work.delivered_good < event.delivered_good or work.returned_for_fix < event.returned_for_fix or work.damaged < event.damaged:
        raise HTTPException(409,"جمع تحویل با سابقه موجود سازگار نیست؛ اصلاح خودکار ممکن نیست")
    before={"delivered_good":work.delivered_good,"returned_for_fix":work.returned_for_fix,"damaged":work.damaged}
    work.delivered_good-=event.delivered_good
    work.returned_for_fix-=event.returned_for_fix
    work.damaged-=event.damaged
    event.voided_at=datetime.now(timezone.utc)
    event.voided_by=user.id
    event.void_reason=p.reason
    if work.quantity is not None and work.delivered_good >= work.quantity:
        work.status="completed"
        work.completed_at=work.completed_at or date.today()
    else:
        work.status="open"
        work.completed_at=None
    await AccountingService(db).log_audit(user_id=user.id,action="tailor.delivery.void",entity_type="tailor_work_event",
        entity_id=event.id,source_ref=work.work_no,before_data=before,after_data={"reason":p.reason,"event_id":event.id})
    await db.commit();await db.refresh(work);return work


@router.post("/works", response_model=WorkRead, status_code=201, dependencies=[Depends(require_permission("tailors.manage"))])
async def create_work(payload: WorkCreate, db: AsyncSession = Depends(get_db)):
    tailor = await db.get(User, payload.tailor_user_id)
    if not tailor or tailor.user_type != "tailor":
        raise HTTPException(404, "خیاط انتخاب‌شده پیدا نشد")
    if tailor.status != "active":
        raise HTTPException(409, "حساب خیاط فعال نیست")
    if payload.product_id is not None and await db.get(Product, payload.product_id) is None:
        raise HTTPException(404, "محصول پیدا نشد")
    data = payload.model_dump(exclude_none=True)
    if not data.get("work_no"):
        data["work_no"] = await next_document_number(db, "TW")
    obj = TailorWork(**data)
    db.add(obj)
    try:
        await db.commit(); await db.refresh(obj); return obj
    except IntegrityError as exc:
        await db.rollback(); raise HTTPException(409, "شماره کار تکراری است یا داده مرجع معتبر نیست") from exc


@router.patch("/works/{work_id}", response_model=WorkRead, dependencies=[Depends(require_permission("tailors.manage"))])
async def update_work(work_id: int, payload: WorkUpdate, db: AsyncSession = Depends(get_db)):
    obj = await db.get(TailorWork, work_id)
    if not obj:
        raise HTTPException(404, "کار پیدا نشد")
    values = payload.model_dump(exclude_unset=True)
    if "tailor_user_id" in values:
        tailor = await db.get(User, values["tailor_user_id"])
        if not tailor or tailor.user_type != "tailor" or tailor.status != "active":
            raise HTTPException(409, "خیاط انتخاب‌شده معتبر یا فعال نیست")
    if "product_id" in values and values["product_id"] is not None and await db.get(Product, values["product_id"]) is None:
        raise HTTPException(404, "محصول پیدا نشد")
    if "quantity" in values and values["quantity"] is not None and values["quantity"] < obj.delivered_good:
        raise HTTPException(409, "تعداد کار نمی‌تواند از تعداد سالم تحویل‌شده کمتر باشد")
    final_quantity = values.get("quantity", obj.quantity)
    if values.get("status") == "completed" and (final_quantity is None or obj.delivered_good < final_quantity):
        raise HTTPException(409, "کار تا قبل از تحویل تعداد سالم کامل، قابل تکمیل نیست")
    for k,v in values.items():
        setattr(obj,k,v)
    if obj.status == "completed" and obj.completed_at is None:
        obj.completed_at = date.today()
    elif obj.status != "completed" and "status" in values:
        obj.completed_at = None
    await db.commit(); await db.refresh(obj); return obj


@router.delete("/works/{work_id}", status_code=204, dependencies=[Depends(require_permission("tailors.manage"))])
async def delete_work(work_id: int, db: AsyncSession = Depends(get_db)):
    obj = await db.get(TailorWork, work_id)
    if not obj:
        raise HTTPException(404, "کار پیدا نشد")
    has_event = await db.scalar(select(TailorWorkEvent.id).where(TailorWorkEvent.work_id == work_id).limit(1))
    if has_event is not None:
        raise HTTPException(409, "این کار سابقه تحویل دارد و برای حفظ تاریخچه قابل حذف نیست؛ آن را لغو کنید")
    await db.delete(obj)
    await db.commit()
    return Response(status_code=204)


@router.post("/works/{work_id}/report", response_model=WorkRead, dependencies=[Depends(require_any_permission("tailors.manage", "tailors.report"))])
async def report_work(work_id: int, payload: WorkReport, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stmt = (
        select(TailorWork)
        .options(lazyload(TailorWork.tailor))
        .where(TailorWork.id == work_id)
        .with_for_update()
    )
    obj = (await db.execute(stmt)).scalar_one_or_none()
    if not obj:
        raise HTTPException(404, "کار پیدا نشد")
    if user.user_type == "tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser and obj.tailor_user_id != user.id:
        raise HTTPException(403, "فقط تحویل کارهای خودتان قابل ثبت است")
    if obj.status == "cancelled":
        raise HTTPException(409, "برای کار لغوشده نمی‌توان تحویل ثبت کرد")
    fixed_target = True
    remaining = max((obj.quantity or 0) - obj.delivered_good, 0) if fixed_target and obj.quantity is not None else None
    if remaining is not None and payload.delivered_good > remaining:
        raise HTTPException(409, "تعداد سالم تحویلی از باقیمانده تعهد بیشتر است")
    obj.delivered_good += payload.delivered_good
    obj.returned_for_fix += payload.returned_for_fix
    obj.damaged += payload.damaged
    db.add(TailorWorkEvent(work_id=work_id, recorded_by=user.id, **payload.model_dump()))
    if fixed_target and obj.quantity is not None and obj.delivered_good >= obj.quantity:
        obj.status="completed"; obj.completed_at=date.today()
    else:
        obj.status="open"; obj.completed_at=None
    await db.commit(); await db.refresh(obj); return obj


@router.get("/stats", response_model=list[TailorStats], dependencies=[Depends(require_permission("tailors.view"))])
async def stats(user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query=select(User).where(User.user_type=="tailor",User.status=="active")
    if user.user_type == "tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser:
        query=query.where(User.id==user.id)
    tailors=(await db.execute(query)).scalars().all(); today=date.today()
    if not tailors: return []
    # Single grouped query rather than one round trip per tailor.
    q=select(TailorWork.tailor_user_id,
        func.coalesce(func.sum(func.coalesce(TailorWork.quantity,0)),0),
        func.coalesce(func.sum(TailorWork.delivered_good),0),
        func.coalesce(func.sum(TailorWork.returned_for_fix),0),
        func.coalesce(func.sum(TailorWork.damaged),0),
        func.coalesce(func.sum(case((TailorWork.status!="cancelled",
             func.greatest(func.coalesce(TailorWork.quantity,0)-TailorWork.delivered_good,0)),else_=0)),0),
        func.coalesce(func.sum(case((TailorWork.status.not_in(["completed","cancelled"]) & (TailorWork.due_at<today),
             func.greatest(func.coalesce(TailorWork.quantity,0)-TailorWork.delivered_good,0)),else_=0)),0),
        func.coalesce(func.sum(case((TailorWork.status=="open",1),else_=0)),0),
        func.coalesce(func.sum(case((TailorWork.status=="open") & (TailorWork.due_at<today),1,else_=0)),0),
    ).where(TailorWork.tailor_user_id.in_([t.id for t in tailors])).group_by(TailorWork.tailor_user_id)
    aggregates={r[0]:r[1:] for r in (await db.execute(q)).all()}
    result=[]
    for t in tailors:
        assigned,good,returned,damaged,open_work,overdue,open_jobs,overdue_jobs=aggregates.get(t.id,(0,0,0,0,0,0,0,0))
        inspected=good+returned+damaged
        result.append(TailorStats(tailor_user_id=t.id,assigned=assigned,delivered_good=good,
            returned_for_fix=returned,damaged=damaged,
            defect_rate=round((returned+damaged)*100/inspected,2) if inspected else 0,
            open_work=open_work,overdue_work=overdue,open_jobs=open_jobs,overdue_jobs=overdue_jobs))
    return result


@router.get("/{tailor_user_id}/monthly", response_model=list[MonthlyStats], dependencies=[Depends(require_permission("tailors.view"))])
async def monthly(tailor_user_id:int,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    if user.user_type == "tailor" and "tailors.manage" not in permission_codes(user) and not user.is_superuser and tailor_user_id != user.id:
        raise HTTPException(403,"فقط اطلاعات خیاطی خودتان قابل مشاهده است")
    tailor=await db.get(User,tailor_user_id)
    if not tailor or tailor.user_type!="tailor": raise HTTPException(404,"خیاط پیدا نشد")
    rows=(await db.execute(select(TailorWorkEvent.recorded_at,TailorWorkEvent.delivered_good,TailorWorkEvent.returned_for_fix,TailorWorkEvent.damaged).join(TailorWork,TailorWork.id==TailorWorkEvent.work_id).where(TailorWork.tailor_user_id==tailor_user_id,TailorWorkEvent.voided_at.is_(None)).order_by(TailorWorkEvent.recorded_at))).all()
    buckets={}
    for at,g,r,d in rows:
        key=at.strftime("%Y-%m"); b=buckets.setdefault(key,[0,0,0]); b[0]+=g;b[1]+=r;b[2]+=d
    return [MonthlyStats(month=m,delivered_good=g,returned_for_fix=r,damaged=d,defect_rate=round((r+d)*100/(g+r+d),2) if g+r+d else 0) for m,(g,r,d) in sorted(buckets.items())]
