import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {MapPin,Warehouse as WarehouseIcon} from 'lucide-react';
import {inventoryApi} from '../../api/inventory';
import {operationsApi} from '../../api/operations';
import type {ProductItem} from '../../api/types';
import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import {useAuth} from '../../auth/AuthProvider';
import {useToast} from '../feedback/ToastProvider';
import {Input} from './Field';
import {ServerPager} from './ServerPager';

/** Search physical units live; legacy bulk-transfer location mismatches require verified serial correction. */
export function RemoteSaleItemPicker({onSelect,exclude=[],disabled=false}:{onSelect:(item:ProductItem,label:string)=>void;exclude?:number[];disabled?:boolean}){
  const [search,setSearch]=useState('');
  const term=useDebouncedValue(search.trim());
  const [offset,setOffset]=useState(0);
  const [targetByItem,setTargetByItem]=useState<Record<number,number>>({});
  const [repairingId,setRepairingId]=useState<number|null>(null);
  const [reviewItemId,setReviewItemId]=useState<number|null>(null);
  const {can}=useAuth();
  const toast=useToast();
  const client=useQueryClient();
  useEffect(()=>setOffset(0),[term]);
  const result=useQuery({
    queryKey:['inventory','invoice-search',term,offset],
    queryFn:()=>inventoryApi.invoiceItemSearch(term,offset,30),
    enabled:!disabled&&term.length>=2,
    staleTime:0,
    refetchOnMount:'always',
  });
  const repair=async(itemId:number,locationId:number)=>{
    if(!locationId)return;
    if(!window.confirm('سریال واقعی این کالا را بررسی کرده‌ای و از محل انتخاب‌شده مطمئنی؟ این اصلاح فقط مکان واحد کالا را تغییر می‌دهد.'))return;
    setRepairingId(itemId);
    try{
      await operationsApi.reconcileItemLocation(itemId,locationId,'اصلاح محل فیزیکی سریال بعد از انتقال تعدادی قدیمی و تأیید اپراتور');
      await client.invalidateQueries({queryKey:['inventory']});
      toast.success('مکان واحد کالا اصلاح شد؛ نتیجه جست‌وجو به‌روز شد');
    }catch(e){
      toast.error('اصلاح مکان ممکن نشد',e instanceof Error?e.message:'ابتدا موجودی و انتقال قدیمی را بررسی کن');
    }finally{setRepairingId(null)}
  };
  return <div className="space-y-2" dir="rtl">
    <Input value={search} disabled={disabled} placeholder="حداقل دو حرف از نام محصول، SKU، رنگ یا سریال…" onChange={e=>setSearch(e.target.value)} />
    {term.length<2?<p className="text-xs text-slate-500">نام کالا، تنوع یا سریال را جست‌وجو کن؛ انبار و مکان ثبت‌شدهٔ واحد نمایش داده می‌شود.</p>:
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <div className="max-h-80 overflow-y-auto">
          {result.isLoading?<p className="p-3 text-xs text-slate-500">در حال جستجوی کل انبار…</p>:
          result.isError?<p className="p-3 text-xs text-rose-600">جستجو ناموفق بود.</p>:
          result.data?.items.length?result.data.items.map(row=>{
            const variant=Object.values(row.attributes||{}).filter(Boolean).join(' / ');
            const label=`${row.product_name}${variant?` · ${variant}`:''}${row.variant_sku?` · ${row.variant_sku}`:''}`;
            const selected=exclude.includes(row.item.id);
            const warehouseLabel=row.warehouse_name||row.warehouse_code||'نام انبار ثبت نشده';
            const locationLabel=row.location_name||row.location_code||'نام محل ثبت نشده';
            const path=row.location_path||row.location_code;
            const options=row.location_repair_options||[];
            const available=row.stock_available_at_location;
            const canIssue=available===undefined||available>0;
            const chosenTarget=targetByItem[row.item.id]||options[0]?.location_id||0;
            return <div key={row.item.id} className="border-b border-slate-100 last:border-0">
              <button type="button" disabled={selected||!canIssue||disabled}
                onClick={()=>{onSelect(row.item,label);setSearch('')}}
                className="block w-full px-3 py-3 text-right transition-colors hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600 disabled:cursor-not-allowed disabled:opacity-60">
                <span className="block text-sm font-bold text-slate-800">{label}</span>
                <span className="mt-1 block text-xs text-slate-500">
                  {row.item.warranty_serial||row.item.serial_number||`واحد #${row.item.id}`}
                  {selected?' · قبلاً انتخاب شده':''}
                </span>
                <span className="mt-2 flex flex-wrap gap-2 text-xs leading-5">
                  <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-blue-900">
                    <WarehouseIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/>
                    <span className="font-semibold">انبار:</span> {warehouseLabel}
                  </span>
                  <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-emerald-900">
                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/>
                    <span className="shrink-0 font-semibold">محل ثبت‌شده:</span>
                    <span className="break-all">{locationLabel}{path&&path!==locationLabel?` · ${path}`:''}</span>
                  </span>
                </span>
              </button>
              {!canIssue&&<p className="mx-3 mb-3 rounded-lg bg-slate-50 p-2 text-xs leading-6 text-slate-600">
                در محل ثبت‌شده موجودی آزاد برای صدور فاکتور وجود ندارد. لطفاً سریال و مکان واقعی کالا را در انبار بررسی کن.
              </p>}
              {can('inventory.manage')&&options.length>0&&<div className="mx-3 mb-2 text-xs">
                <button type="button" className="text-slate-600 underline hover:text-slate-900"
                  onClick={()=>setReviewItemId(id=>id===row.item.id?null:row.item.id)}>
                  محل این سریال اشتباه ثبت شده است؟
                </button>
                {reviewItemId===row.item.id&&<div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 leading-6">
                  این‌ها فقط مقصدهای احتمالی یک انتقال تعدادی قدیمی‌اند؛ انتخاب آن‌ها اثبات نمی‌کند که همین سریال منتقل شده است. ابتدا سریال واقعی کالا را بررسی کن.
                  <div className="mt-2 flex flex-wrap gap-2">
                    <select className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white p-2" value={chosenTarget}
                      onChange={e=>setTargetByItem(v=>({...v,[row.item.id]:Number(e.target.value)}))}>
                      {options.map(o=><option key={o.location_id} value={o.location_id}>
                        {o.warehouse_name||o.warehouse_code||'انبار'} · {o.location_path||o.location_name||o.location_code||o.location_id}
                      </option>)}
                    </select>
                    <button type="button" disabled={repairingId!==null||disabled} onClick={()=>void repair(row.item.id,chosenTarget)}
                      className="rounded-md bg-slate-800 px-3 py-2 font-bold text-white disabled:opacity-50">
                      {repairingId===row.item.id?'در حال اصلاح…':'تأیید و اصلاح محل همین سریال'}
                    </button>
                  </div>
                </div>}
              </div>}
            </div>;
          }):<p className="p-3 text-xs text-slate-500">کالای موجودی با این مشخصات پیدا نشد.</p>}
        </div>
        <ServerPager offset={offset} limit={30} total={result.data?.total||0} onChange={setOffset}/>
      </div>}
  </div>;
}
