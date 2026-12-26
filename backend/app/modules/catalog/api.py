from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select, func, or_, cast, String
from sqlalchemy.ext.asyncio import AsyncSession
from urllib.parse import urlsplit

from app.core.media_storage import MediaStorageError, delete_local_media_url, save_product_image
from app.db.session import get_db
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.catalog.model import (
    Attribute, AttributeValue, Category, Product, ProductVariant, ProductAttribute, ProductAttributeValue, VariantAttributeValue, AttributeValue,
)
from app.modules.catalog.repository import CatalogRepository
from app.modules.catalog.schemas import (
    AttributeCreate, AttributeRead, AttributeUpdate, AttributeValueCreate, AttributeValueRead, AttributeValueUpdate,
    CategoryCreate, CategoryRead, CategoryUpdate, GenerateVariantsRequest, MediaCreate, MediaRead, MediaUpdate,
    ProductAttributesUpdate, ProductCreate, ProductDetail, ProductRead, ProductUpdate,
    ProductVariantCreate, ProductVariantRead, ProductVariantUpdate,
)
from app.modules.catalog.service import CatalogConflictError, CatalogNotFoundError, CatalogService

router = APIRouter(prefix="/catalog", tags=["catalog"], dependencies=[Depends(get_current_user), Depends(require_permission("catalog.view"))])


def svc(db: AsyncSession = Depends(get_db)) -> CatalogService: return CatalogService(db)

def handle(exc: Exception):
    if isinstance(exc, CatalogNotFoundError): raise HTTPException(404, str(exc))
    if isinstance(exc, (CatalogConflictError, MediaStorageError)): raise HTTPException(409 if isinstance(exc, CatalogConflictError) else 400, str(exc))
    raise exc


def variant_read(v):
    resolved=[]
    for row in v.attribute_values:
        av=row.attribute_value; a=av.attribute
        resolved.append({"attribute_id":a.id,"attribute_code":a.code,"attribute_name":a.name,"value_id":av.id,"value":av.value})
    return {**ProductVariantRead.model_validate(v).model_dump(exclude={"resolved_attributes"}), "resolved_attributes":resolved}


def config_read(rows):
    out=[]
    for pa in rows:
        out.append({"id":pa.id,"attribute":AttributeRead.model_validate(pa.attribute),"values":[AttributeValueRead.model_validate(x.attribute_value) for x in pa.values],"sort_order":pa.sort_order})
    return out


@router.get("/categories", response_model=list[CategoryRead])
async def list_categories(active_only: bool=False, db: AsyncSession=Depends(get_db)): return await CatalogRepository(db).list_categories(active_only=active_only)

@router.post("/categories", response_model=CategoryRead, status_code=201, dependencies=[Depends(require_permission("catalog.manage"))])
async def create_category(p:CategoryCreate,s:CatalogService=Depends(svc)):
    try:return await s.create_category(p)
    except Exception as e:handle(e)

@router.patch("/categories/{category_id}", response_model=CategoryRead, dependencies=[Depends(require_permission("catalog.manage"))])
async def update_category(category_id:int,p:CategoryUpdate,s:CatalogService=Depends(svc)):
    try:return await s.update_category(category_id,p)
    except Exception as e:handle(e)

@router.delete("/categories/{category_id}", status_code=204, dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_category(category_id:int, db:AsyncSession=Depends(get_db)):
    obj=await db.get(Category,category_id)
    if not obj: raise HTTPException(404,"Category not found")
    if await db.scalar(select(Category.id).where(Category.parent_id==category_id).limit(1)):
        raise HTTPException(409,"این دسته زیرمجموعه دارد؛ ابتدا زیرمجموعه‌ها را جابه‌جا یا حذف کنید")
    if await db.scalar(select(Product.id).where(Product.category_id==category_id).limit(1)):
        raise HTTPException(409,"این دسته به محصول متصل است؛ برای حفظ سابقه آن را غیرفعال کنید")
    await db.delete(obj);await db.commit();return Response(status_code=204)

@router.get("/products/page")
async def products_page(
    q: str = Query("", max_length=150), offset: int = Query(0, ge=0),
    limit: int = Query(40, ge=1, le=100), db: AsyncSession = Depends(get_db),
):
    """Page products in the database, not just the first 500 entries."""
    conditions = [Product.deleted_at.is_(None)]
    for term in q.strip().split():
        pattern = f"%{term}%"
        conditions.append(or_(Product.name.ilike(pattern), Product.sku.ilike(pattern)))
    stmt = select(Product).where(*conditions)
    total = await db.scalar(select(func.count(Product.id)).where(*conditions)) or 0
    rows = (await db.scalars(stmt.order_by(Product.id.desc()).offset(offset).limit(limit))).all()
    return {"items": [ProductRead.model_validate(row) for row in rows], "total": total, "offset": offset, "limit": limit}


@router.get("/variants/page")
async def variants_page(
    q: str = Query("", max_length=150), product_id: int | None = Query(None, gt=0),
    active_only: bool = False, offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    conditions = [Product.deleted_at.is_(None)]
    if product_id is not None: conditions.append(ProductVariant.product_id == product_id)
    if active_only: conditions.append(ProductVariant.is_active.is_(True))
    for term in q.strip().split():
        pattern = f"%{term}%"
        conditions.append(or_(Product.name.ilike(pattern), Product.sku.ilike(pattern),
            ProductVariant.sku.ilike(pattern), cast(ProductVariant.attributes, String).ilike(pattern),
            ProductVariant.id.in_(select(VariantAttributeValue.variant_id).join(AttributeValue,
                 AttributeValue.id == VariantAttributeValue.attribute_value_id).where(AttributeValue.value.ilike(pattern)))))
    base = select(ProductVariant).join(Product, Product.id == ProductVariant.product_id).where(*conditions)
    total = await db.scalar(select(func.count(ProductVariant.id)).select_from(ProductVariant).join(Product, Product.id == ProductVariant.product_id).where(*conditions)) or 0
    rows = (await db.execute(base.options(*CatalogRepository(db)._variant_load_options())
        .order_by(ProductVariant.id.desc()).offset(offset).limit(limit))).scalars().unique().all()
    names = dict((await db.execute(select(Product.id, Product.name).where(Product.id.in_([row.product_id for row in rows])))).all()) if rows else {}
    return {"items": [{**variant_read(row), "product_name": names.get(row.product_id, "")}
                      for row in rows], "total": total, "offset": offset, "limit": limit}


@router.get("/products", response_model=list[ProductRead])
async def list_products(offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=500),db:AsyncSession=Depends(get_db)): return await CatalogRepository(db).list_products(offset=offset,limit=limit)

@router.get("/products/{product_id}", response_model=ProductDetail)
async def product_detail(product_id:int,db:AsyncSession=Depends(get_db)):
    repo=CatalogRepository(db); p=await repo.get_product(product_id)
    if not p or p.deleted_at is not None: raise HTTPException(404,"Product not found")
    category=await repo.get_category(p.category_id) if p.category_id else None
    variants=[variant_read(v) for v in await repo.list_variants(product_id=product_id)]
    return {**ProductRead.model_validate(p).model_dump(),"category":category,"variants":variants,"media":await repo.list_media(product_id),"attribute_config":config_read(await repo.get_product_attribute_config(product_id))}

@router.post("/products", response_model=ProductRead,status_code=201,dependencies=[Depends(require_permission("catalog.manage"))])
async def create_product(p:ProductCreate,s:CatalogService=Depends(svc)):
    try:return await s.create_product(p)
    except Exception as e:handle(e)

@router.patch("/products/{product_id}", response_model=ProductRead,dependencies=[Depends(require_permission("catalog.manage"))])
async def update_product(product_id:int,p:ProductUpdate,s:CatalogService=Depends(svc)):
    try:return await s.update_product(product_id,p)
    except Exception as e:handle(e)

@router.delete("/products/{product_id}",status_code=204,dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_product(product_id:int,s:CatalogService=Depends(svc)):
    try:await s.soft_delete_product(product_id);return Response(status_code=204)
    except Exception as e:handle(e)

@router.get("/products/{product_id}/delete-check", dependencies=[Depends(require_permission("catalog.manage"))])
async def product_delete_check(product_id:int,s:CatalogService=Depends(svc)):
    try:return await s.product_delete_check(product_id)
    except Exception as e:handle(e)

@router.delete("/products/{product_id}/permanent",status_code=204,dependencies=[Depends(require_permission("catalog.manage"))])
async def permanently_delete_product(product_id:int,s:CatalogService=Depends(svc)):
    try:
        media_urls=await s.permanently_delete_product(product_id)
        for url in media_urls:
            await delete_local_media_url(url)
        return Response(status_code=204)
    except Exception as e:handle(e)

@router.get("/products/{product_id}/attributes")
async def product_attributes(product_id:int,db:AsyncSession=Depends(get_db)): return config_read(await CatalogRepository(db).get_product_attribute_config(product_id))

@router.put("/products/{product_id}/attributes",dependencies=[Depends(require_permission("catalog.manage"))])
async def set_product_attributes(product_id:int,p:ProductAttributesUpdate,s:CatalogService=Depends(svc)):
    try:return config_read(await s.set_product_attributes(product_id,p))
    except Exception as e:handle(e)

@router.post("/products/{product_id}/generate-variants",response_model=list[ProductVariantRead],dependencies=[Depends(require_permission("catalog.manage"))])
async def generate_variants(product_id:int,p:GenerateVariantsRequest,s:CatalogService=Depends(svc)):
    try:return [variant_read(v) for v in await s.generate_variants(product_id,p)]
    except Exception as e:handle(e)

@router.get("/variants/lookup/{variant_id}")
async def variant_lookup(variant_id: int, db: AsyncSession = Depends(get_db)):
    row = await CatalogRepository(db).get_variant(variant_id)
    if row is None: raise HTTPException(404, "تنوع موردنظر پیدا نشد")
    product = await db.get(Product, row.product_id)
    return {
        **variant_read(row),
        "product_name": product.name if product else "",
        "product_production_cost": product.production_cost if product else 0,
        "product_production_cost_items": product.production_cost_items if product else [],
        "effective_production_cost": row.production_cost if row.production_cost is not None else (product.production_cost if product else 0),
        "effective_production_cost_items": row.production_cost_items if row.production_cost_items is not None else ([] if row.production_cost is not None else (product.production_cost_items if product else [])),
    }


@router.get("/variants",response_model=list[ProductVariantRead])
async def list_variants(product_id:int|None=None,offset:int=0,limit:int=500,db:AsyncSession=Depends(get_db)): return [variant_read(v) for v in await CatalogRepository(db).list_variants(product_id=product_id,offset=offset,limit=min(limit,1000))]

@router.post("/variants",response_model=ProductVariantRead,status_code=201,dependencies=[Depends(require_permission("catalog.manage"))])
async def create_variant(p:ProductVariantCreate,s:CatalogService=Depends(svc)):
    try:return variant_read(await s.create_variant(p))
    except Exception as e:handle(e)

@router.patch("/variants/{variant_id}",response_model=ProductVariantRead,dependencies=[Depends(require_permission("catalog.manage"))])
async def update_variant(variant_id:int,p:ProductVariantUpdate,s:CatalogService=Depends(svc)):
    try:return variant_read(await s.update_variant(variant_id,p))
    except Exception as e:handle(e)

@router.delete("/variants/{variant_id}", status_code=204, dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_variant(variant_id:int, s:CatalogService=Depends(svc)):
    try:
        await s.delete_variant(variant_id)
        return Response(status_code=204)
    except Exception as e:
        handle(e)


@router.post("/media/upload",response_model=MediaRead,status_code=201,dependencies=[Depends(require_permission("catalog.manage"))])
async def upload_media(product_id:int=Form(...),variant_id:int|None=Form(None),is_primary:bool=Form(False),sort_order:int=Form(0),file:UploadFile=File(...),s:CatalogService=Depends(svc)):
    stored=None
    try:
        product=await s.repo.get_product(product_id)
        if not product or product.deleted_at is not None: raise CatalogNotFoundError("Product not found")
        if variant_id is not None:
            variant=await s.repo.get_variant(variant_id)
            if not variant or variant.product_id!=product_id: raise CatalogConflictError("تنوع به این محصول تعلق ندارد")
        stored=await save_product_image(file,product_id)
        return await s.create_media(MediaCreate(product_id=product_id,variant_id=variant_id,url=stored,is_primary=is_primary,sort_order=sort_order))
    except Exception as e:
        if stored: await delete_local_media_url(stored)
        handle(e)

@router.post("/media/url", response_model=MediaRead, status_code=201, dependencies=[Depends(require_permission("catalog.manage"))])
async def create_media_from_url(p: MediaCreate, s: CatalogService = Depends(svc)):
    # Store the remote URL only; the application does not fetch remote content.
    # Accept only absolute HTTP(S) URLs and reject embedded credentials.
    raw_url = p.url.strip()
    try:
        parsed = urlsplit(raw_url)
        valid_url = (
            len(raw_url) <= 500
            and parsed.scheme.lower() in {"http", "https"}
            and bool(parsed.hostname)
            and parsed.username is None
            and parsed.password is None
        )
    except ValueError:
        valid_url = False
    if not valid_url:
        raise HTTPException(status_code=422, detail="آدرس تصویر باید یک URL معتبر و عمومی با http یا https باشد.")
    try:
        return await s.create_media(p.model_copy(update={"url": raw_url}))
    except Exception as e:
        handle(e)


@router.get("/products/{product_id}/media",response_model=list[MediaRead])
async def list_media(product_id:int,db:AsyncSession=Depends(get_db)): return await CatalogRepository(db).list_media(product_id)

@router.patch("/media/{media_id}",response_model=MediaRead,dependencies=[Depends(require_permission("catalog.manage"))])
async def update_media(media_id:int,p:MediaUpdate,s:CatalogService=Depends(svc)):
    try:return await s.update_media(media_id,p)
    except Exception as e:handle(e)

@router.delete("/media/{media_id}",status_code=204,dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_media(media_id:int,s:CatalogService=Depends(svc)):
    try:
        m=await s.delete_media(media_id);await delete_local_media_url(m.url);return Response(status_code=204)
    except Exception as e:handle(e)

@router.get("/attributes",response_model=list[AttributeRead])
async def list_attributes(db:AsyncSession=Depends(get_db)): return await CatalogRepository(db).list_attributes()

@router.post("/attributes",response_model=AttributeRead,status_code=201,dependencies=[Depends(require_permission("catalog.manage"))])
async def create_attribute(p:AttributeCreate,s:CatalogService=Depends(svc)):
    try:return await s.create_attribute(p)
    except Exception as e:handle(e)

@router.patch("/attributes/{attribute_id}",response_model=AttributeRead,dependencies=[Depends(require_permission("catalog.manage"))])
async def update_attribute(attribute_id:int,p:AttributeUpdate,db:AsyncSession=Depends(get_db)):
    obj=await db.get(Attribute,attribute_id)
    if not obj: raise HTTPException(404,"Attribute not found")
    for k,v in p.model_dump(exclude_unset=True).items():setattr(obj,k,v)
    await db.commit();await db.refresh(obj);return obj

@router.delete("/attributes/{attribute_id}",status_code=204,dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_attribute(attribute_id:int,db:AsyncSession=Depends(get_db)):
    obj=await db.get(Attribute,attribute_id)
    if not obj: raise HTTPException(404,"Attribute not found")
    if await db.scalar(select(ProductAttribute.id).where(ProductAttribute.attribute_id==attribute_id).limit(1)):
        raise HTTPException(409,"این ویژگی در تنظیمات محصول استفاده شده و قابل حذف نیست")
    linked_variant=await db.scalar(
        select(VariantAttributeValue.id)
        .join(AttributeValue, AttributeValue.id==VariantAttributeValue.attribute_value_id)
        .where(AttributeValue.attribute_id==attribute_id).limit(1)
    )
    if linked_variant:
        raise HTTPException(409,"یکی از مقادیر این ویژگی در تنوع محصول استفاده شده و قابل حذف نیست")
    await db.delete(obj);await db.commit();return Response(status_code=204)

@router.get("/attribute-values",response_model=list[AttributeValueRead])
async def list_attribute_values(attribute_id:int|None=None,db:AsyncSession=Depends(get_db)): return await CatalogRepository(db).list_attribute_values(attribute_id=attribute_id)

@router.post("/attribute-values",response_model=AttributeValueRead,status_code=201,dependencies=[Depends(require_permission("catalog.manage"))])
async def create_attribute_value(p:AttributeValueCreate,s:CatalogService=Depends(svc)):
    try:return await s.create_attribute_value(p)
    except Exception as e:handle(e)

@router.patch("/attribute-values/{value_id}",response_model=AttributeValueRead,dependencies=[Depends(require_permission("catalog.manage"))])
async def update_attribute_value(value_id:int,p:AttributeValueUpdate,db:AsyncSession=Depends(get_db)):
    obj=await db.get(AttributeValue,value_id)
    if not obj:raise HTTPException(404,"Attribute value not found")
    for k,v in p.model_dump(exclude_unset=True).items():setattr(obj,k,v)
    await db.commit();await db.refresh(obj);return obj


@router.delete("/attribute-values/{value_id}",status_code=204,dependencies=[Depends(require_permission("catalog.manage"))])
async def delete_attribute_value(value_id:int,db:AsyncSession=Depends(get_db)):
    obj=await db.get(AttributeValue,value_id)
    if not obj: raise HTTPException(404,"Attribute value not found")
    if await db.scalar(select(ProductAttributeValue.id).where(ProductAttributeValue.attribute_value_id==value_id).limit(1)):
        raise HTTPException(409,"این مقدار در تنظیمات محصول استفاده شده و قابل حذف نیست")
    if await db.scalar(select(VariantAttributeValue.id).where(VariantAttributeValue.attribute_value_id==value_id).limit(1)):
        raise HTTPException(409,"این مقدار در یک تنوع محصول استفاده شده و قابل حذف نیست")
    await db.delete(obj);await db.commit();return Response(status_code=204)
