import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useMemo,useState,type FormEvent} from 'react';
import {Check,CheckCheck,QrCode,Search,Trash2,Warehouse} from 'lucide-react';
import {inventoryApi,type OutboundDisposition} from '../api/inventory';
import type {ProductItem, StockMovement} from '../api/types';
import {adminApi} from '../api/admin';
import {useAuth} from '../auth/AuthProvider';
import {useAllLocations,useProducts,useVariants} from '../hooks/useReferenceData';
import {Button} from '../components/ui/Button';
import {Field,Input,Select,Textarea} from '../components/ui/Field';
import {PersianDateTimeField,currentTehranDateTime,tehranDateTimeIso} from '../components/ui/PersianDateTimeField';
import {SearchableSelect} from '../components/ui/SearchableSelect';
import {RemoteVariantSelect} from '../components/ui/RemoteVariantSelect';
import {ServerPager} from '../components/ui/ServerPager';
import {Card,PageHeader} from '../components/ui/Page';
import {TableSearch} from '../components/ui/TableSearch';
import {useDebouncedValue} from '../hooks/useDebouncedValue';
import {useToast} from '../components/feedback/ToastProvider';
import {QrCameraScanner} from '../components/feedback/QrCameraScanner';
import {normalizeScanIdentifier} from '../lib/scan';
import {exactDateTimeFa,moneyFa,numberFa} from '../lib/format';

const emptyForm={variant_id:0,location_id:0,quantity:1,item_id:null as number|null,reservation_id:null as number|null,disposition:'other' as OutboundDisposition,channel_id:null as number|null,external_reference:'',reason:''};

export function OutboundPage(){
  const {can}=useAuth(); const canWarehouse=can('warehouse.view'); const canCatalog=can('catalog.view');
  const toast=useToast(); const qc=useQueryClient(); const variants=useVariants(canCatalog); const products=useProducts(canCatalog); const locations=useAllLocations(canWarehouse);
  const channels=useQuery({queryKey:['channels'],queryFn:adminApi.channels});
  const [serialOffset,setSerialOffset]=useState(0);

  const stock=useQuery({queryKey:['inventory','stock'],queryFn:()=>inventoryApi.stock()});
  const reservations=useQuery({queryKey:['inventory','reservations'],queryFn:inventoryApi.reservations});
  const[historySearch,setHistorySearch]=useState('');
  const[historyOffset,setHistoryOffset]=useState(0);
  const debouncedHistorySearch=useDebouncedValue(historySearch.trim());
  const history=useQuery({queryKey:['inventory','outbound','page',debouncedHistorySearch,historyOffset],queryFn:()=>inventoryApi.movementsPage(historyOffset,40,debouncedHistorySearch,true)});
  const[f,setF]=useState(emptyForm);
  const[eventDateTime,setEventDateTime]=useState(()=>currentTehranDateTime());
  const[eventDateValid,setEventDateValid]=useState(true);
  const[scan,setScan]=useState('');
  const[bulkMode,setBulkMode]=useState(false);
  const[batchIdentifiers,setBatchIdentifiers]=useState<string[]>([]);
  const[batchPaste,setBatchPaste]=useState('');
  const[serialSearch,setSerialSearch]=useState('');
  const debouncedSerialSearch=useDebouncedValue(serialSearch.trim());
  const selectableItemsQuery=useQuery({queryKey:['inventory','available-items','page',f.variant_id,f.location_id,serialOffset,debouncedSerialSearch],queryFn:()=>inventoryApi.availableItemsPage(f.variant_id,f.location_id,serialOffset,40,debouncedSerialSearch),enabled:!!f.variant_id&&!!f.location_id});
  const variantLabel=(id:number)=>{const v=variants.data?.find(x=>x.id===id);if(!v)return history.data?.labels?.[String(id)]||`تنوع #${id}`;const product=products.data?.find(p=>p.id===v.product_id)?.name||'محصول';if(v.is_default)return product;const detail=v.resolved_attributes?.map(a=>a.value).join(' / ')||v.sku||'تنوع پایه';return `${product} · ${detail}`};
  const activeReservations=useMemo(()=>reservations.data?.filter(r=>r.status==='active')||[],[reservations.data]);
  const availableItems=useMemo(()=>selectableItemsQuery.data?.items||[],[selectableItemsQuery.data]);
  const bulkAvailableItems=useMemo(()=>selectableItemsQuery.data?.items||[],[selectableItemsQuery.data]);
  const itemIdentifier=(item:ProductItem)=>normalizeScanIdentifier(item.warranty_serial||item.serial_number||'');
  const selectableBatchItems=useMemo(()=>bulkAvailableItems.filter(item=>!!itemIdentifier(item)),[bulkAvailableItems]);
  const visibleBatchItems=selectableBatchItems;
  const stockRow=useMemo(()=>stock.data?.find(x=>x.variant_id===f.variant_id&&x.location_id===f.location_id),[stock.data,f.variant_id,f.location_id]);
  const variantStocks=useMemo(()=>stock.data?.filter(x=>x.variant_id===f.variant_id)||[],[stock.data,f.variant_id]);
  const knownVariantIds=useMemo(()=>[...new Set([...(stock.data||[]).map(x=>x.variant_id),...(selectableItemsQuery.data?.items||[]).map(x=>x.variant_id)])],[stock.data,selectableItemsQuery.data]);
  const knownLocationIds=useMemo(()=>[...new Set([...(stock.data||[]).map(x=>x.location_id),...(selectableItemsQuery.data?.items||[]).map(x=>x.location_id).filter((id):id is number=>!!id)])],[stock.data,selectableItemsQuery.data]);
  const locationName=(id:number)=>locations.data?.find(l=>l.id===id)?.path||locations.data?.find(l=>l.id===id)?.name||`مکان #${id}`;
  const availableQty=stockRow?.quantity??0; const reservedQty=stockRow?.reserved??0; const physicalQty=availableQty+reservedQty;

  function clearBatch(){setBatchIdentifiers([]);setBatchPaste('');setSerialSearch('');setSerialOffset(0);setScan('')}
  function selectItem(raw:string){const id=raw?Number(raw):null;const item=availableItems.find(x=>x.id===id)||selectableItemsQuery.data?.items.find(x=>x.id===id);const reservation=item?activeReservations.find(r=>r.item_id===item.id):undefined;setF(v=>({...v,item_id:id,quantity:id?1:v.quantity,reservation_id:reservation?.id??null}));}
  function selectReservation(raw:string){const id=raw?Number(raw):null;const r=activeReservations.find(x=>x.id===id);if(!r){setF(v=>({...v,reservation_id:null}));return;}setF(v=>({...v,reservation_id:r.id,variant_id:r.variant_id,location_id:r.location_id,item_id:r.item_id,quantity:r.quantity,external_reference:r.reference_code||v.external_reference}));}
  function setMode(next:boolean){setBulkMode(next);clearBatch();setF(v=>({...v,item_id:null,reservation_id:null,quantity:next?Math.max(v.quantity,2):1,disposition:next&&v.disposition==='other'?'damage':v.disposition}));}
  function changeVariant(id:number){clearBatch();setF(v=>({...v,variant_id:id,location_id:0,item_id:null,reservation_id:null}));}
  function changeLocation(id:number){clearBatch();setF(v=>({...v,location_id:id,item_id:null,reservation_id:null}));}
  function addBatchIdentifier(raw:string){
    const normalized=normalizeScanIdentifier(raw);
    if(!normalized){toast.error('سریال/گارانتی خالی است');return false}
    if(!f.variant_id||!f.location_id){toast.error('ابتدا تنوع محصول و قفس خروج را انتخاب کنید');return false}
    if(batchIdentifiers.includes(normalized)){toast.error('این سریال قبلاً به لیست اضافه شده است');return false}
    if(batchIdentifiers.length>=f.quantity){toast.error(`تعداد سریال‌های ثبت‌شده به ${numberFa(f.quantity)} رسیده است`);return false}
    setBatchIdentifiers(v=>[...v,normalized]);setScan('');return true;
  }
  function addPastedIdentifiers(){
    const values=batchPaste.split(/[\s,;]+/).map(normalizeScanIdentifier).filter(Boolean);
    if(!values.length){toast.error('لیست سریال/گارانتی خالی است');return}
    if(!f.variant_id||!f.location_id){toast.error('ابتدا تنوع محصول و قفس خروج را انتخاب کنید');return}
    const existing=new Set(batchIdentifiers); const next:string[]=[]; let duplicate=0;
    for(const value of values){if(existing.has(value)){duplicate++;continue}existing.add(value);next.push(value)}
    const room=Math.max(f.quantity-batchIdentifiers.length,0); const accepted=next.slice(0,room);
    setBatchIdentifiers(v=>[...v,...accepted]);setBatchPaste('');
    if(duplicate)toast.error(`${numberFa(duplicate)} سریال تکراری نادیده گرفته شد`);
    if(next.length>accepted.length)toast.error(`فقط تا تعداد تعیین‌شده (${numberFa(f.quantity)}) اضافه شد`);
  }
  function toggleBatchItem(item:ProductItem){
    const identifier=itemIdentifier(item);
    if(!identifier){toast.error('برای این واحد سریال/گارانتی ثبت نشده است');return}
    if(batchIdentifiers.includes(identifier)){setBatchIdentifiers(v=>v.filter(x=>x!==identifier));return}
    if(batchIdentifiers.length>=f.quantity){toast.error(`تعداد انتخاب‌شده به ${numberFa(f.quantity)} رسیده است`);return}
    setBatchIdentifiers(v=>[...v,identifier]);
  }
  function selectAvailableToQuantity(){
    if(!f.variant_id||!f.location_id){toast.error('ابتدا تنوع محصول و قفس خروج را انتخاب کنید');return}
    const selected=new Set(batchIdentifiers);
    const room=Math.max(f.quantity-batchIdentifiers.length,0);
    if(room===0)return;
    const additions=selectableBatchItems.map(itemIdentifier).filter(value=>value&&!selected.has(value)).slice(0,room);
    setBatchIdentifiers(v=>[...v,...additions]);
    if(additions.length<room)toast.error(`فقط ${numberFa(batchIdentifiers.length+additions.length)} واحد سریال‌دار قابل انتخاب در این قفس پیدا شد`);
  }

  const scanMutation=useMutation({
    mutationFn:async(raw:string)=>{const normalized=normalizeScanIdentifier(raw);if(!normalized)throw new Error('QR یا شماره گارانتی را وارد کنید');const item=await inventoryApi.scanItem(normalized);if(!item.location_id)throw new Error('این واحد کالا در حال حاضر داخل قفس انبار نیست');return item},
    onSuccess:(item)=>{setF(v=>({...v,variant_id:item.variant_id,location_id:item.location_id!,item_id:item.id,quantity:1,reservation_id:activeReservations.find(r=>r.item_id===item.id)?.id??null}));toast.success('کالا از روی QR پیدا شد')},
    onError:e=>toast.error('اسکن/جستجو ناموفق',e instanceof Error?e.message:'')
  });

  const m=useMutation<StockMovement | StockMovement[]>({mutationFn:async ():Promise<StockMovement | StockMovement[]>=>{
    if(!f.variant_id||!f.location_id)throw new Error('تنوع و قفس خروج را انتخاب کنید');
    if(f.disposition==='sale')throw new Error('فروش باید از طریق فاکتور فروش ثبت و ارسال شود.');
    if(bulkMode){
      if(f.disposition==='other')throw new Error('برای خروج گروهی سریال‌دار نوع خروج نهایی را انتخاب کنید');
      if(batchIdentifiers.length!==f.quantity)throw new Error(`برای خروج ${numberFa(f.quantity)} عدد باید دقیقاً ${numberFa(f.quantity)} سریال/گارانتی ثبت شود؛ اکنون ${numberFa(batchIdentifiers.length)} مورد ثبت شده است`);
      return await inventoryApi.createOutboundBatch({variant_id:f.variant_id,location_id:f.location_id,identifiers:batchIdentifiers,disposition:f.disposition,channel_id:null,unit_sale_price:null,external_reference:f.external_reference||null,reason:f.reason||null,event_at:tehranDateTimeIso(eventDateTime.date,eventDateTime.time)});
    }
    if(availableItems.length>0&&!f.item_id)throw new Error('این موجودی سریال‌دار است؛ QR یا شماره گارانتی واحد واقعی را انتخاب کنید');
    if(!f.item_id&&!f.reservation_id&&f.quantity>availableQty)throw new Error(`موجودی قابل خروج این قفس فقط ${numberFa(availableQty)} عدد است`);
    return await inventoryApi.createOutbound({...f,unit_sale_price:null,external_reference:f.external_reference||null,reason:f.reason||null,event_at:tehranDateTimeIso(eventDateTime.date,eventDateTime.time)});
  },onSuccess:async(result)=>{await Promise.all([qc.invalidateQueries({queryKey:['inventory']}),qc.invalidateQueries({queryKey:['inventory','reservations']}),qc.invalidateQueries({queryKey:['warranty']})]);const count=Array.isArray(result)?result.length:1;setEventDateTime(currentTehranDateTime());if(bulkMode){setF(v=>({...v,item_id:null,reservation_id:null,external_reference:'',reason:''}));clearBatch()}else{setF({...emptyForm});setScan('')}toast.success(count>1?`خروج گروهی ${numberFa(count)} واحد با موفقیت ثبت شد`:'خروج انبار ثبت شد')},onError:e=>toast.error('ثبت خروج ناموفق',e instanceof Error?e.message:'')});

  return <div className="space-y-6">
    <PageHeader title="خروج انبار" description="خروج‌های غیر‌فروشی و گروهی سریال‌دار. فروش کالا فقط از مسیر فاکتور فروش انجام می‌شود تا موجودی و حسابداری دوباره ثبت نشوند."/>
    <Card className="p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" onClick={()=>setMode(false)} className={`rounded-xl px-4 py-2 text-sm font-black transition ${!bulkMode?'bg-slate-900 text-white':'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>خروج عادی</button>
        <button type="button" onClick={()=>setMode(true)} className={`rounded-xl px-4 py-2 text-sm font-black transition ${bulkMode?'bg-emerald-600 text-white':'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>خروج گروهی سریال‌دار</button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] lg:items-start">
        <form onSubmit={(e)=>{e.preventDefault();bulkMode?addBatchIdentifier(scan):scanMutation.mutate(scan)}} className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
          <Field label={bulkMode?'ثبت سریع سریال / گارانتی':'اسکن QR / شماره گارانتی'} hint={bulkMode?'اختیاری؛ برای انتخاب دستی از لیست موجودی پایین استفاده کنید یا QR را اسکن کنید.':'QR محصول را با دوربین بخوانید یا شماره روی لیبل را وارد کنید؛ تنوع، قفس و واحد کالا خودکار انتخاب می‌شود.'}><div className="relative"><QrCode className="absolute right-3 top-3 h-4 w-4 text-slate-400"/><Input autoFocus dir="ltr" className="pr-9" value={scan} onChange={e=>setScan(e.target.value)} placeholder={bulkMode?`${batchIdentifiers.length}/${f.quantity} · سریال بعدی`:'شماره گارانتی یا لینک QR'}/></div></Field>
          <Button type="submit" loading={!bulkMode&&scanMutation.isPending}>{bulkMode?'افزودن به لیست':<><Search className="h-4 w-4"/>پیدا کردن کالا</>}</Button>
        </form>
        <QrCameraScanner disabled={!bulkMode&&scanMutation.isPending} onDetected={(value)=>{const normalized=normalizeScanIdentifier(value);setScan(normalized);if(bulkMode)addBatchIdentifier(normalized);else scanMutation.mutate(normalized)}}/>
      </div>
    </Card>
    <div className="grid gap-6 xl:grid-cols-[450px_1fr]">
      <Card className="p-4 sm:p-5"><form onSubmit={(e:FormEvent)=>{e.preventDefault();m.mutate()}} className="space-y-4">
        {!bulkMode&&<Field label="رزرو مرتبط (اختیاری)" hint="اگر خروج مربوط به سفارش رزروشده است، رزرو را انتخاب کنید."><Select value={f.reservation_id??''} onChange={e=>selectReservation(e.target.value)}><option value="">بدون رزرو</option>{activeReservations.map(r=><option key={r.id} value={r.id}>{r.reference_type}{r.reference_code?` · ${r.reference_code}`:''} · {variantLabel(r.variant_id)} · تعداد {r.quantity}</option>)}</Select></Field>}
        <Field label="تنوع محصول" required><RemoteVariantSelect disabled={!bulkMode&&!!f.reservation_id} value={f.variant_id} onChange={changeVariant}/></Field>
        {f.variant_id>0&&<div className="rounded-2xl border border-slate-200 bg-slate-50 p-3"><div className="mb-2 flex items-center gap-2 text-sm font-black"><Warehouse className="h-4 w-4"/>موجودی این تنوع در انبار</div>{variantStocks.length===0?<p className="text-xs text-rose-600">برای این تنوع هیچ موجودی ثبت نشده است.</p>:<div className="space-y-1.5">{variantStocks.map(s=><button type="button" key={s.id} onClick={()=>changeLocation(s.location_id)} className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs ${f.location_id===s.location_id?'bg-slate-900 text-white':'bg-white text-slate-700'}`}><span className="truncate pl-2">{locationName(s.location_id)}</span><span className="shrink-0 font-black">قابل خروج {numberFa(s.quantity)} · رزرو {numberFa(s.reserved)}</span></button>)}</div>}</div>}
        <Field label="قفس خروج" required><Select required disabled={!bulkMode&&!!f.reservation_id} value={f.location_id||''} onChange={e=>changeLocation(Number(e.target.value))}><option value="">انتخاب قفس</option>{(locations.data?.map(l=>l.id)||knownLocationIds).filter(id=>!f.variant_id||variantStocks.some(row=>row.location_id===id)).map(id=><option key={id} value={id}>{locationName(id)}</option>)}</Select></Field>
        {f.variant_id>0&&f.location_id>0&&<div className={`grid grid-cols-3 gap-2 rounded-2xl p-3 text-center text-xs ${physicalQty>0?'bg-emerald-50 text-emerald-900':'bg-rose-50 text-rose-900'}`}><div><span className="block opacity-70">قابل خروج</span><b className="text-lg">{numberFa(availableQty)}</b></div><div><span className="block opacity-70">رزرو</span><b className="text-lg">{numberFa(reservedQty)}</b></div><div><span className="block opacity-70">کل فیزیکی</span><b className="text-lg">{numberFa(physicalQty)}</b></div></div>}

        {bulkMode?<>
          <Field label="تعداد خروج گروهی" required hint="مثلاً ۲۰؛ سپس ۲۰ واحد واقعی را از فهرست موجودی انتخاب کنید."><Input min={1} max={Math.max(physicalQty,1)} type="number" value={f.quantity} onChange={e=>{const quantity=Math.max(1,Number(e.target.value)||1);setF(v=>({...v,quantity}));setBatchIdentifiers(v=>v.slice(0,quantity))}}/></Field>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div><b className="text-sm">انتخاب سریال‌های موجود این محصول</b><p className="mt-1 text-xs text-slate-500">روی هر سریال بزنید تا انتخاب/لغو شود. واحدهای خارج‌شده در این لیست نمایش داده نمی‌شوند.</p></div>
              <Button type="button" size="sm" variant="secondary" onClick={selectAvailableToQuantity} disabled={!selectableBatchItems.length||batchIdentifiers.length>=f.quantity}><CheckCheck className="h-4 w-4"/>انتخاب خودکار تا {numberFa(f.quantity)}</Button>
            </div>
            <div className="relative mb-2"><Search className="absolute right-3 top-3 h-4 w-4 text-slate-400"/><Input dir="ltr" className="pr-9" value={serialSearch} onChange={e=>{setSerialSearch(e.target.value);setSerialOffset(0)}} placeholder="جستجو بین تمام سریال‌های موجود…"/></div>
            {selectableItemsQuery.isLoading?<p className="rounded-xl bg-white p-3 text-xs text-slate-500">در حال دریافت سریال‌های موجود...</p>:selectableItemsQuery.isError?<p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">دریافت سریال‌های موجود ناموفق بود؛ مطمئن شوید فایل بک‌اند همراه این اصلاح جایگزین شده است.</p>:visibleBatchItems.length===0?<p className="rounded-xl bg-white p-3 text-xs text-rose-600">{serialSearch?'سریالی با این جستجو پیدا نشد.':'برای این محصول در قفس انتخاب‌شده، واحد سریال‌دار قابل خروج پیدا نشد.'}</p>:<div className="max-h-72 grid gap-2 overflow-auto sm:grid-cols-2">{visibleBatchItems.map(item=>{const value=itemIdentifier(item);const selected=batchIdentifiers.includes(value);return <button type="button" key={item.id} onClick={()=>toggleBatchItem(item)} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-right text-xs transition ${selected?'border-emerald-500 bg-emerald-50 text-emerald-900':'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}><span className="min-w-0"><span dir="ltr" className="block truncate font-mono font-bold">{value}</span><span className="mt-0.5 block text-[11px] opacity-70">{item.status==='reserved'?'رزروشده':'موجود و قابل خروج'}</span></span><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${selected?'border-emerald-600 bg-emerald-600 text-white':'border-slate-300 bg-white'}`}>{selected&&<Check className="h-4 w-4"/>}</span></button>})}</div>}
            <ServerPager offset={serialOffset} limit={40} total={selectableItemsQuery.data?.total||0} onChange={setSerialOffset}/>
          </div>
          <div className={`rounded-2xl border p-3 ${batchIdentifiers.length===f.quantity?'border-emerald-200 bg-emerald-50':'border-amber-200 bg-amber-50'}`}>
            <div className="mb-2 flex items-center justify-between text-sm"><b>واحدهای انتخاب‌شده</b><span className="font-black">{numberFa(batchIdentifiers.length)} / {numberFa(f.quantity)}</span></div>
            {batchIdentifiers.length===0?<p className="text-xs text-slate-600">هنوز واحدی انتخاب نشده؛ از فهرست بالا روی سریال‌ها بزنید.</p>:<div className="max-h-48 space-y-1 overflow-auto">{batchIdentifiers.map((value,index)=><div key={`${value}-${index}`} className="flex items-center justify-between gap-2 rounded-lg bg-white px-2 py-1.5 text-xs"><span dir="ltr" className="truncate font-mono">{value}</span><button type="button" onClick={()=>setBatchIdentifiers(v=>v.filter((_,i)=>i!==index))} className="shrink-0 rounded-md p-1 text-rose-600 hover:bg-rose-50" aria-label="حذف سریال"><Trash2 className="h-4 w-4"/></button></div>)}</div>}
          </div>
          <details className="rounded-2xl border border-slate-200 bg-white p-3">
            <summary className="cursor-pointer text-sm font-bold text-slate-700">ورود دستی/چسباندن سریال‌ها (اختیاری)</summary>
            <div className="mt-3 space-y-3"><Field label="چسباندن چند سریال با هم" hint="فقط برای مواقعی که می‌خواهید از لیست انتخاب نکنید؛ هر سریال را در یک خط بگذارید."><Textarea dir="ltr" value={batchPaste} onChange={e=>setBatchPaste(e.target.value)} placeholder={'SERIAL-001\nSERIAL-002\nSERIAL-003'}/></Field><Button type="button" className="w-full" onClick={addPastedIdentifiers} disabled={!batchPaste.trim()}>افزودن لیست سریال‌ها</Button></div>
          </details>
        </>:<>
          <Field label={availableItems.length?'واحد کالا / شماره گارانتی':'واحد کالا (اختیاری)'} required={availableItems.length>0} hint={availableItems.length?'برای موجودی سریال‌دار انتخاب واحد واقعی الزامی است.':'در موجودی غیرسریال‌دار می‌توان خروج تعدادی ثبت کرد.'}><SearchableSelect disabled={!!f.reservation_id&&!!f.item_id} required={availableItems.length>0} value={f.item_id??''} onChange={selectItem} placeholder="خروج تعدادی / جستجوی سریال" searchPlaceholder="جستجو با شماره گارانتی یا سریال…" options={availableItems.map(i=>({value:i.id,label:`${i.warranty_serial||i.serial_number||'واحد کالا'}${i.status==='reserved'?' · رزروشده':''}`,keywords:`${i.warranty_serial||''} ${i.serial_number||''}`}))}/></Field>
          <Field label="تعداد"><Input min={1} max={!f.item_id?Math.max(availableQty,1):1} type="number" disabled={!!f.item_id||!!f.reservation_id} value={f.quantity} onChange={e=>setF({...f,quantity:Math.max(1,Number(e.target.value)||1)})}/></Field>
        </>}

        <PersianDateTimeField label="تاریخ واقعی خروج محصول از انبار" date={eventDateTime.date} time={eventDateTime.time} onDateChange={date=>setEventDateTime(v=>({...v,date}))} onTimeChange={time=>setEventDateTime(v=>({...v,time}))} onValidityChange={setEventDateValid}/>
        <Field label="نوع خروج"><Select value={f.disposition} onChange={e=>{const disposition=e.target.value as OutboundDisposition;setF({...f,disposition})}}><option value="damage">خرابی/ضایعات</option><option value="loss">مفقودی</option><option value="return">مرجوعی</option>{!bulkMode&&!f.item_id&&<option value="other">سایر</option>}</Select></Field>
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm leading-7 text-sky-900">
          <b>خروج بابت فروش از این فرم انجام نمی‌شود.</b> برای جلوگیری از دوباره‌کسر شدن موجودی و ثبت تکراری درآمد، فروش را در بخش «فروش و موجودی» به‌صورت فاکتور ثبت کنید؛ پس از تأیید و ارسال فاکتور، خروج انبار، QR و بهای تمام‌شده به‌صورت یکپارچه ثبت می‌شوند. این فرم فقط برای خروج‌های غیر‌فروشی است.
        </div>
        {!bulkMode&&availableItems.length>0&&!f.item_id&&<div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">این قفس واحد سریال‌دار دارد؛ برای جلوگیری از مغایرت، QR همان واحدی که واقعاً خارج می‌شود را اسکن یا انتخاب کنید.</div>}
        {bulkMode&&<div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900">فقط واحدهای موجود همین محصول و قفس قابل انتخاب‌اند. ثبت نهایی همچنان اتمیک است؛ اگر وضعیت یکی از واحدها هم‌زمان تغییر کرده باشد، کل خروج رد می‌شود و موجودی نصفه کم نمی‌شود.</div>}
        <Field label="شماره سفارش یا مرجع خارجی"><Input value={f.external_reference} onChange={e=>setF({...f,external_reference:e.target.value})}/></Field><Field label="توضیحات"><Textarea value={f.reason} onChange={e=>setF({...f,reason:e.target.value})}/></Field><Button className="w-full" type="submit" loading={m.isPending} disabled={!eventDateValid||!f.variant_id||!f.location_id||(bulkMode?batchIdentifiers.length!==f.quantity:(!f.item_id&&!f.reservation_id&&availableQty<=0))}>{bulkMode?`ثبت خروج قطعی ${numberFa(f.quantity)} واحد`:'ثبت خروج قطعی'}</Button>
      </form></Card>
      <Card>
        <div className="border-b border-slate-100 p-4 sm:p-5">
          <h2 className="mb-3 font-black">سابقه خروج کالاها</h2>
          <TableSearch value={historySearch} onChange={value=>{setHistorySearch(value);setHistoryOffset(0)}} placeholder="جستجوی خروج با نام محصول، SKU، سریال یا شماره سفارش…"/>
          <p className="mt-2 text-xs text-slate-500">{historySearch.trim()!==debouncedHistorySearch?'در حال اعمال جستجو…':history.isLoading?'در حال دریافت سوابق…':`${numberFa(history.data?.total||0)} خروج یافت شد؛ هر صفحه ۴۰ مورد.`}</p>
        </div>
        {history.isLoading?<div className="p-5 text-sm text-slate-500">در حال دریافت سوابق خروج…</div>:history.isError?<div className="p-5 text-sm text-rose-700">دریافت سوابق خروج ناموفق بود. دوباره تلاش کنید.</div>:
        <div className="overflow-x-auto"><table className="w-full min-w-[1060px] text-sm">
          <thead className="bg-slate-50"><tr>{['تاریخ و ساعت خروج (تهران)','زمان ثبت در سیستم','محصول و تنوع','شماره گارانتی / سریال','تعداد','کانال','قیمت واقعی هر واحد','مرجع سفارش','مبلغ فروش'].map(h=><th key={h} className="p-3 text-right">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{history.data?.items.map(x=><tr key={x.id} className="hover:bg-slate-50/60">
            <td className="p-3 whitespace-nowrap" dir="auto">{exactDateTimeFa(x.event_at)}</td>
            <td className="p-3 whitespace-nowrap text-xs text-slate-400" dir="auto">{exactDateTimeFa(x.created_at)}</td>
            <td className="p-3">{variantLabel(x.variant_id)}</td>
            <td className="p-3 font-mono text-xs" dir="ltr">{x.item_serial||'خروج تعدادی'}</td>
            <td className="p-3 font-black">{numberFa(Math.abs(x.quantity))}</td>
            <td className="p-3">{channels.data?.find(c=>c.id===x.channel_id)?.name||'—'}</td>
            <td className="p-3 font-black">{x.unit_sale_price!=null?moneyFa(x.unit_sale_price):'—'}</td>
            <td className="p-3">{x.external_reference||'—'}</td>
            <td className="p-3 font-black">{x.line_total!=null?moneyFa(x.line_total):'—'}</td>
          </tr>)}
          {!history.data?.items.length&&<tr><td colSpan={9} className="p-10 text-center text-sm text-slate-500">{historySearch?'خروجی با این مشخصات پیدا نشد.':'هنوز خروجی ثبت نشده است.'}</td></tr>}
          </tbody>
        </table></div>}
        <ServerPager offset={historyOffset} limit={40} total={history.data?.total||0} onChange={setHistoryOffset}/>
      </Card>
    </div>
  </div>
}
