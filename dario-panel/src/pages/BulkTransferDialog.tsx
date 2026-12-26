import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Package, Plus, ScanLine, Trash2, ArrowLeftRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { catalogApi } from '../api/catalog';
import { inventoryApi } from '../api/inventory';
import { operationsApi, MAX_BULK_TRANSFER_LINES, type BulkTransferLine, type BulkTransferPayload } from '../api/operations';
import type { Location, ProductItem, StockTransfer } from '../api/types';
import { useToast } from '../components/feedback/ToastProvider';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Textarea } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { RemoteVariantSelect } from '../components/ui/RemoteVariantSelect';
import { ServerPager } from '../components/ui/ServerPager';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { ApiError } from '../lib/api';
import { numberFa } from '../lib/format';
import { normalizeScanIdentifier } from '../lib/scan';

type DraftLine = BulkTransferLine & { label: string; serial?: string };
const LIMIT = MAX_BULK_TRANSFER_LINES;
const PAGE_SIZE = 40;

function token() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,'0')).join('');
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function BulkTransferDialog({open,close,locations,onCreated}:{
  open:boolean; close:()=>void; locations:Location[]; onCreated:(rows:StockTransfer[])=>void;
}) {
  const client=useQueryClient();
  const toast=useToast();
  const [from,setFrom]=useState(0);
  const [to,setTo]=useState(0);
  const [mode,setMode]=useState<'serial'|'quantity'>('serial');
  const [search,setSearch]=useState('');
  const [offset,setOffset]=useState(0);
  const [scan,setScan]=useState('');
  const [scanning,setScanning]=useState(false);
  const [draft,setDraft]=useState<DraftLine[]>([]);
  const [variant,setVariant]=useState(0);
  const [quantity,setQuantity]=useState(1);
  const [notes,setNotes]=useState('');
  const [uncertain,setUncertain]=useState(false);
  const [error,setError]=useState('');
  const attempt=useRef<{signature:string;payload:BulkTransferPayload}|null>(null);
  const draftRef=useRef<DraftLine[]>([]);
  const submitting=useRef(false);
  const scanningRef=useRef(false);
  const q=useDebouncedValue(search.trim(),350);
  const validRoute=from>0&&to>0&&from!==to;
  const source=locations.find(l=>l.id===from);
  const destination=locations.find(l=>l.id===to);
  const activeLocations=locations.filter(l=>l.is_active);
  const loc=(id:number)=>locations.find(l=>l.id===id)?.path||`مکان #${id}`;
  const items=useQuery({
    queryKey:['inventory','bulk-transfer-units',from,q,offset],
    queryFn:()=>inventoryApi.itemsPage(offset,PAGE_SIZE,q,undefined,from,true),
    enabled:open&&mode==='serial'&&from>0,
  });
  const stock=useQuery({
    queryKey:['inventory','stock',variant],
    queryFn:()=>inventoryApi.stock(variant),
    enabled:open&&mode==='quantity'&&variant>0&&from>0,
  });
  const tracked=useQuery({
    queryKey:['inventory','bulk-transfer-tracked',variant],
    queryFn:()=>inventoryApi.itemsPage(0,1,'',variant,undefined,false),
    enabled:open&&mode==='quantity'&&variant>0,
  });
  const lookup=useQuery({
    queryKey:['catalog','variant-lookup',variant],
    queryFn:()=>catalogApi.variantLookup(variant),
    enabled:open&&mode==='quantity'&&variant>0,
  });
  const transfer=useMutation({
    mutationFn:async(payload:BulkTransferPayload)=>{
      const result=await operationsApi.createTransfersBulk(payload);
      if(!Array.isArray(result)||result.length!==payload.lines.length||result.some(row=>!row.id||!row.request_token?.startsWith('bulk:'))) {
        throw new ApiError('پاسخ ثبت گروهی کامل نیست؛ برای اطمینان با همان درخواست دوباره تلاش کنید.',0);
      }
      return result;
    },
    onSuccess:async(rows)=>{
      submitting.current=false;
      attempt.current=null;
      setUncertain(false);
      updateDraft([]);
      setScan('');setNotes('');setError('');
      onCreated(rows);
      close();
      toast.success(rows.every(row=>row.status==='completed')?'همه اقلام انتقال یافتند':'درخواست گروهی ثبت شد',`${numberFa(rows.reduce((sum,row)=>sum+row.quantity,0))} عدد کالا در ${numberFa(rows.length)} ردیف`);
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
    },
    onError:async(e)=>{
      submitting.current=false;
      const definite=e instanceof ApiError&&[400,401,403,404,409,422].includes(e.status);
      const cannotConfirmPrevious=uncertain&&e instanceof ApiError&&[401,403,404].includes(e.status);
      // A lost response can follow a successful commit. Freeze the exact payload
      // until the server confirms the same idempotency token.
      setUncertain(!definite||cannotConfirmPrevious);
      const message=e instanceof Error?e.message:'ثبت انتقال ناموفق بود';
      setError(message);
      toast.error('ثبت گروهی ناموفق بود',message);
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
    },
  });
  const busy=transfer.isPending||scanning;
  const locked=busy||uncertain;
  const selectedIds=new Set(draft.filter(r=>r.item_id!==null).map(r=>r.item_id));
  const selectedQty=draft.filter(r=>r.variant_id===variant&&r.from_location_id===from).reduce((sum,r)=>sum+r.quantity,0);
  const freeQty=stock.data?.find(r=>r.location_id===from)?.quantity??0;
  const remaining=Math.max(0,freeQty-selectedQty);
  const total=draft.reduce((sum,r)=>sum+r.quantity,0);

  function updateDraft(rows:DraftLine[]) {
    draftRef.current=rows;
    setDraft(rows);
    setError('');
  }
  function addItems(units:ProductItem[], itemLabels:Record<string,string>={}) {
    if(!validRoute||!source?.is_active||!destination?.is_active) {toast.error('مبدأ و مقصد معتبر را انتخاب کنید');return;}
    const current=draftRef.current;
    const known=new Set(current.map(r=>r.item_id).filter(id=>id!==null));
    const additions:DraftLine[]=[];
    let skipped=0;
    for(const item of units) {
      if(item.location_id!==from||item.status!=='in_stock'||known.has(item.id)) {skipped++;continue;}
      if(current.length+additions.length>=LIMIT){skipped++;continue;}
      known.add(item.id);
      additions.push({item_id:item.id,variant_id:item.variant_id,from_location_id:from,to_location_id:to,quantity:1,
        label:itemLabels[String(item.variant_id)]||items.data?.labels?.[String(item.variant_id)]||`تنوع #${item.variant_id}`,serial:item.warranty_serial||item.serial_number||`#${item.id}`});
    }
    if(additions.length) updateDraft([...current,...additions]);
    if(skipped) toast.error('برخی واحدها اضافه نشدند',`${numberFa(skipped)} مورد تکراری، خارج از مبدأ، ناموجود یا بیش از سقف گروه بود.`);
  }
  async function addScans() {
    if(scanningRef.current||locked||!validRoute)return;
    const codes=[...new Set(scan.split(/[\n\r\t,،;]+/).map(v=>normalizeScanIdentifier(v.trim())).filter(Boolean))];
    if(!codes.length)return;
    if(codes.length>LIMIT||codes.some(code=>code.length>100)){toast.error(`حداکثر ${numberFa(LIMIT)} کد معتبر در هر بار`);return;}
    scanningRef.current=true;setScanning(true);
    try {
      const result=await operationsApi.lookupTransferItems(from,codes);
      const seen=new Set(draftRef.current.map(row=>row.item_id));
      const eligible=result.items.filter(item=>!seen.has(item.id));
      // Do not drop scanned codes silently when the current basket is full.
      if(eligible.length+draftRef.current.length>LIMIT){
        toast.error('ظرفیت سبد کافی نیست','کدها در ورودی حفظ شدند؛ تعداد کمتری وارد کنید.');return;
      }
      addItems(eligible,result.labels);
      setScan(result.rejected.map(row=>row.identifier).join('\n'));
      if(result.rejected.length) {
        setError(result.rejected.map(row=>`${row.identifier}: ${row.reason}`).join('؛ '));
        toast.error('برخی QRها معتبر یا آزاد نبودند','کدهای ناموفق در ورودی باقی ماندند.');
      } else if(result.items.length!==eligible.length) {
        toast.error('برخی واحدها از قبل در سبد بودند');
      }
    } catch(e) {
      toast.error('بررسی کدها ناموفق بود',e instanceof Error?e.message:undefined);
    } finally {
      scanningRef.current=false;setScanning(false);
    }
  }
  function addQuantity() {
    if(locked||!validRoute||!source?.is_active||!destination?.is_active||!variant||!Number.isSafeInteger(quantity)||quantity<=0||
      !stock.isSuccess||!tracked.isSuccess||tracked.data.total>0||quantity>remaining)return;
    const i=draftRef.current.findIndex(r=>r.item_id===null&&r.variant_id===variant&&r.from_location_id===from&&r.to_location_id===to);
    if(i<0&&draftRef.current.length>=LIMIT){toast.error('سقف تعداد ردیف‌ها پر شده است');return;}
    const label=lookup.data?[lookup.data.product_name,lookup.data.sku].filter(Boolean).join(' · '):`تنوع #${variant}`;
    updateDraft(i>=0?draftRef.current.map((r,j)=>j===i?{...r,quantity:r.quantity+quantity}:r):
      [...draftRef.current,{item_id:null,variant_id:variant,from_location_id:from,to_location_id:to,quantity,label}]);
    setQuantity(1);
  }
  function submit(completeNow:boolean) {
    if(submitting.current||scanningRef.current||!draftRef.current.length)return;
    if(uncertain&&attempt.current) {
      submitting.current=true;transfer.mutate(attempt.current.payload);return;
    }
    if(scan.trim()&&!window.confirm('هنوز کدهایی در ورودی اسکن اضافه نشده‌اند. فقط اقلام موجود در سبد ثبت شوند؟'))return;
    if(completeNow&&!window.confirm(`هر ${numberFa(total)} عدد کالا طبق جدول به مقصدهای انتخاب‌شده منتقل شوند؟`))return;
    const lines=draftRef.current.map(({label:_label,serial:_serial,...row})=>({...row,notes:notes.trim()||null}));
    const signature=JSON.stringify({lines,complete_now:completeNow});
    if(!attempt.current||attempt.current.signature!==signature){
      attempt.current={signature,payload:{lines,complete_now:completeNow,request_token:token()}};
    }
    submitting.current=true;
    setError('');
    transfer.mutate(attempt.current.payload);
  }
  function dismiss() {
    if(busy||submitting.current||scanningRef.current)return;
    if(uncertain){toast.error('نتیجه درخواست هنوز مشخص نیست','سبد حفظ شد. دوباره همین پنجره را باز و تلاش مجدد کنید.');}
    // Preserve draft and token on close; do not accidentally start a second batch.
    close();
  }
  const visibleAvailable=(items.data?.items||[]).filter(r=>!selectedIds.has(r.id));
  const firstN=Math.min(LIMIT-draft.length,visibleAvailable.length);
  return <Modal open={open} onClose={dismiss} size="xl" title="انتقال گروهی کالا" description="کالاهای متفاوت و چند QR را در یک سبد ثبت کنید. برای هر گروه از اقلام می‌توانید مبدأ و مقصد جداگانه انتخاب کنید.">
    <div className="space-y-4">
      <div className="rounded-xl border border-sky-100 bg-sky-50 p-3 text-xs leading-6 text-sky-900">ثبت درخواست: رزرو موجودی مبدأ. ثبت و انتقال: رزرو و جابه‌جایی قطعی همه اقلام در یک مرحله. در صورت خطای یک ردیف، کل عملیات جدید برگشت داده می‌شود.</div>
      <fieldset disabled={locked} className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="مکان مبدأ اقلام جدید" required><Select value={from||''} onChange={e=>{const value=Number(e.target.value);setFrom(value);setOffset(0);if(to===value)setTo(0);}}><option value="">انتخاب مبدأ</option>{activeLocations.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field>
          <Field label="مکان مقصد اقلام جدید" required><Select value={to||''} onChange={e=>setTo(Number(e.target.value))}><option value="">انتخاب مقصد</option>{activeLocations.filter(l=>l.id!==from).map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field>
        </div>
        <p className="text-xs text-slate-500">تغییر مبدأ یا مقصد فقط روی اقلامی که از این به بعد اضافه می‌کنید اعمال می‌شود.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={mode==='serial'?'primary':'secondary'} onClick={()=>setMode('serial')}><ScanLine className="h-4 w-4"/>کالاهای سریال‌دار / QR</Button>
          <Button type="button" variant={mode==='quantity'?'primary':'secondary'} onClick={()=>setMode('quantity')}><Package className="h-4 w-4"/>کالای بدون سریال (تعدادی)</Button>
        </div>
        {!validRoute?<div className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-500">ابتدا مبدأ و مقصد را انتخاب کنید.</div>:mode==='serial'?<>
          <div className="rounded-xl border border-slate-200 p-3 space-y-2">
            <Field label="اسکن یا درج چند QR / سریال"><Textarea value={scan} rows={2} dir="ltr" placeholder="هر کد در یک خط" onChange={e=>setScan(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!scan.includes('\n')){e.preventDefault();void addScans();}}}/></Field>
            <Button type="button" variant="soft" size="sm" disabled={!scan.trim()} loading={scanning} onClick={()=>void addScans()}><Plus className="h-4 w-4"/>افزودن کدها به سبد</Button>
          </div>
          <div className="rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-2 p-3 border-b">
              <Input className="flex-1 min-w-[180px]" value={search} onChange={e=>{setSearch(e.target.value);setOffset(0);}} placeholder="جستجوی نام کالا، تنوع، SKU یا سریال در مبدأ…"/>
              <Button type="button" size="sm" variant="secondary" disabled={!firstN||items.isFetching||q!==search.trim()} onClick={()=>addItems(visibleAvailable.slice(0,firstN),items.data?.labels)}>افزودن همه موارد این صفحه ({numberFa(firstN)})</Button>
            </div>
            <div className="max-h-56 overflow-y-auto">
              {items.isFetching||q!==search.trim()?<p className="p-4 text-sm text-slate-500">در حال دریافت کالاهای آزاد…</p>:items.isError?<div className="p-4 text-sm text-rose-700">دریافت کالاها ناموفق بود. <button type="button" className="underline" onClick={()=>void items.refetch()}>تلاش دوباره</button></div>:!items.data?.items.length?<p className="p-4 text-sm text-slate-500">کالای آزادی در این مبدأ پیدا نشد.</p>:items.data.items.map(item=><button key={item.id} type="button" disabled={selectedIds.has(item.id)||draft.length>=LIMIT} onClick={()=>addItems([item],items.data?.labels)} className="flex w-full items-center gap-3 border-b px-3 py-2.5 text-right text-xs hover:bg-sky-50 disabled:bg-slate-50 disabled:text-slate-400">
                {selectedIds.has(item.id)?<Check className="h-4 w-4 text-emerald-600"/>:<Plus className="h-4 w-4 text-sky-600"/>}<span className="flex-1 font-bold">{items.data?.labels?.[String(item.variant_id)]||`تنوع #${item.variant_id}`}</span><span dir="ltr">{item.warranty_serial||item.serial_number||`#${item.id}`}</span>
              </button>)}
            </div>
            <ServerPager offset={offset} limit={PAGE_SIZE} total={items.data?.total||0} onChange={setOffset}/>
          </div>
        </>:<div className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
          <Field label="محصول / تنوع" required><RemoteVariantSelect value={variant} onChange={id=>{setVariant(id);setQuantity(1);}}/></Field>
          <div className="space-y-3">
            <Field label="تعداد" required><Input type="number" min={1} max={remaining} value={quantity} onChange={e=>setQuantity(Number(e.target.value))}/></Field>
            {variant>0&&<p className="text-xs leading-6 text-slate-600">{stock.isError||tracked.isError?'بررسی موجودی ناموفق بود.':!stock.isSuccess||!tracked.isSuccess?'در حال بررسی…':tracked.data.total>0?'این تنوع سریال‌دار است؛ از بخش QR انتخاب کنید.':`موجودی آزاد با احتساب سبد: ${numberFa(remaining)} عدد`}</p>}
            <Button type="button" variant="soft" disabled={!variant||!stock.isSuccess||!tracked.isSuccess||tracked.data.total>0||!Number.isSafeInteger(quantity)||quantity<1||quantity>remaining} onClick={addQuantity}><Plus className="h-4 w-4"/>افزودن تعداد به سبد</Button>
          </div>
        </div>}
        <div className="rounded-xl border border-slate-200 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 text-sm font-bold"><span>سبد انتقال · {numberFa(draft.length)} ردیف / {numberFa(total)} عدد / {numberFa(new Set(draft.map(r=>r.variant_id)).size)} تنوع</span><span className="text-xs font-normal text-slate-500">سقف {numberFa(LIMIT)} ردیف</span></div>
          {!draft.length?<p className="p-5 text-center text-sm text-slate-500">هنوز کالایی اضافه نشده است.</p>:<div className="max-h-72 overflow-auto"><table className="w-full min-w-[540px] text-xs"><thead className="bg-slate-50 sticky top-0 text-slate-500"><tr><th className="p-2 text-right">محصول / سریال</th><th className="p-2 text-right">مبدأ ← مقصد</th><th className="p-2">تعداد</th><th className="p-2">حذف</th></tr></thead><tbody className="divide-y">{draft.map((row,i)=><tr key={row.item_id?`i${row.item_id}`:`${row.variant_id}:${row.from_location_id}:${row.to_location_id}`}><td className="p-2"><b>{numberFa(i+1)}. {row.label}</b>{row.serial&&<div dir="ltr" className="text-slate-500 text-right">{row.serial}</div>}</td><td className="p-2">{loc(row.from_location_id)} <span className="text-slate-400">←</span> {loc(row.to_location_id)}</td><td className="p-2 text-center font-bold">{numberFa(row.quantity)}</td><td className="p-2 text-center"><button type="button" aria-label={`حذف ردیف ${i+1}`} className="text-rose-600" onClick={()=>updateDraft(draftRef.current.filter((_,j)=>j!==i))}><Trash2 className="h-4 w-4"/></button></td></tr>)}</tbody></table></div>}
          {!!draft.length&&<div className="border-t p-2"><Button type="button" size="sm" variant="ghost" onClick={()=>window.confirm('همه اقلام سبد حذف شوند؟')&&updateDraft([])}>پاک‌کردن سبد</Button></div>}
        </div>
        <Field label="یادداشت مشترک"><Textarea value={notes} maxLength={2000} rows={2} onChange={e=>setNotes(e.target.value)}/></Field>
      </fieldset>
      {error&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {uncertain?<div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2 text-xs leading-6 text-amber-900"><p>نتیجه ثبت مشخص نیست. برای جلوگیری از انتقال تکراری، درخواست و سبد قفل شده‌اند. دوباره همان درخواست را ارسال کنید.</p><Button disabled={busy} loading={transfer.isPending} onClick={()=>submit(false)}>تلاش دوباره با همان درخواست</Button></div>:
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3"><Button type="button" variant="secondary" disabled={busy||!draft.length} onClick={()=>submit(false)}>ثبت همه و رزرو موجودی</Button><Button type="button" loading={transfer.isPending} disabled={busy||!draft.length} onClick={()=>submit(true)}><ArrowLeftRight className="h-4 w-4"/>ثبت و انتقال قطعی همه ({numberFa(total)})</Button></div>}
    </div>
  </Modal>;
}
