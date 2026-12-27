import {RemoteVariantSelect} from '../components/ui/RemoteVariantSelect';
import {RemoteInventoryItemSelect} from '../components/ui/RemoteInventoryItemSelect';
import type { PageResult } from '../api/paging';
import { ServerPager } from '../components/ui/ServerPager';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ArrowLeftRight, Calculator, ClipboardCheck, PackageOpen, Plus, Search, XCircle } from 'lucide-react';
import { useState } from 'react';
import { BulkTransferDialog } from './BulkTransferDialog';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { inventoryApi } from '../api/inventory';
import { operationsApi, type AdjustmentPayload, type CycleCountLinePayload, type CycleCountPayload, type OpeningPayload, MAX_BULK_TRANSFER_LINES } from '../api/operations';
import type { CycleCountLine, Product, ProductVariant, StockAdjustmentReason, StockAdjustmentType, StockOpening, StockTransfer } from '../api/types';
import { useAllLocations, useProducts, useVariants, useWarehouses } from '../hooks/useReferenceData';
import { useToast } from '../components/feedback/ToastProvider';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Textarea } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { Tabs } from '../components/ui/Tabs';
import { dateTimeFa, nullableNumber, numberFa } from '../lib/format';
import { labels } from '../lib/labels';
import { useAuth } from '../auth/AuthProvider';

type Tab = 'transfers' | 'adjustments' | 'counts' | 'openings';
type Dialog = 'transfer' | 'adjustment' | 'count' | 'line' | 'opening' | null;

const adjustmentEmpty: AdjustmentPayload = { item_id: null, variant_id: 0, location_id: 0, type: 'increase', quantity: 1, reason: 'correction', reference_type: '', reference_id: null };
const countEmpty: CycleCountPayload = { warehouse_id: 0, location_id: null, notes: '' };
const lineEmpty: CycleCountLinePayload = { cycle_count_id: 0, item_id: 0, variant_id: 0, location_id: 0, system_qty: 1, counted_qty: 1, notes: '' };
const openingEmpty: OpeningPayload = { variant_id: 0, location_id: 0, quantity: 0 };

function variantLabel(products: Product[] | undefined, variants: ProductVariant[] | undefined, id: number) {
  const variant = variants?.find((row) => row.id === id);
  if (!variant) return `تنوع #${id}`;
  const product = products?.find((row) => row.id === variant.product_id)?.name || 'محصول';
  if (variant.is_default) return product;
  const detail = variant.resolved_attributes?.map((attribute) => attribute.value).join(' / ') || variant.sku || 'تنوع پایه';
  return `${product} · ${detail}`;
}

export function OperationsPage() {
  const { can } = useAuth();
  const manage = can('inventory.manage');
  const canCatalog = can('catalog.view');
  const canWarehouse = can('warehouse.view');
  const manageUi = manage && canCatalog && canWarehouse;
  const [tab, setTab] = useState<Tab>('transfers');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [selectedCount, setSelectedCount] = useState<number | null>(null);
  const [transferOffset, setTransferOffset] = useState(0);
  const [selectedTransfers,setSelectedTransfers]=useState<number[]>([]);
  const [transferSearch, setTransferSearch] = useState('');
  const [transferStatus, setTransferStatus] = useState<'' | 'pending' | 'in_transit' | 'completed' | 'cancelled'>('');
  const debouncedTransferSearch = useDebouncedValue(transferSearch, 350);
  const [adjustmentOffset, setAdjustmentOffset] = useState(0);
  const [countOffset, setCountOffset] = useState(0);
  const [openingOffset, setOpeningOffset] = useState(0);
  const transfers = useQuery({ queryKey: ['operations','transfers',transferOffset,debouncedTransferSearch,transferStatus], queryFn: () => operationsApi.transfersPage(transferOffset,40,debouncedTransferSearch,transferStatus || undefined) });
  const adjustments = useQuery({ queryKey: ['operations','adjustments',adjustmentOffset], queryFn: () => operationsApi.adjustmentsPage(adjustmentOffset,40) });
  const counts = useQuery({ queryKey: ['operations','cycle-counts',countOffset], queryFn: () => operationsApi.cycleCountsPage(countOffset,40) });
  const openings = useQuery({ queryKey: ['operations','openings',openingOffset], queryFn: () => operationsApi.openingsPage(openingOffset,40) });
  const lines = useQuery({ queryKey: ['operations','cycle-counts',selectedCount,'lines'], queryFn: () => operationsApi.cycleLines(selectedCount!), enabled: !!selectedCount });

  return <div className="space-y-6">
    <PageHeader title="عملیات انبار" description="انتقال، اصلاح، انبارگردانی و موجودی اولیه. خروج قطعی کالا از صفحه اختصاصی «خروج انبار» انجام می‌شود." />
    {manage && !manageUi && <Card className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">برای ثبت انتقال جدید و ایجاد اصلاح یا انبارگردانی، دسترسی مشاهده کاتالوگ و انبار نیز لازم است. تأیید و لغو انتقال‌های موجود با دسترسی مدیریت موجودی فعال است.</Card>}
    <Tabs value={tab} onChange={setTab} items={[
      {id:'transfers',label:'انتقال‌ها',count:transfers.data?.total},
      {id:'adjustments',label:'اصلاح موجودی',count:adjustments.data?.total},
      {id:'counts',label:'انبارگردانی',count:counts.data?.total},
      {id:'openings',label:'موجودی اولیه',count:openings.data?.total},
    ]}/>
    {tab==='transfers'&&<Transfers manage={manage} canCreate={manageUi} query={transfers} offset={transferOffset} onOffset={setTransferOffset} onCreate={()=>setDialog('transfer')} search={transferSearch} onSearch={value=>{setSelectedTransfers([]);setTransferSearch(value);setTransferOffset(0);}} status={transferStatus} onStatusChange={value=>{setSelectedTransfers([]);setTransferStatus(value);setTransferOffset(0);}} selected={selectedTransfers} onSelect={setSelectedTransfers} />} 
    {tab==='adjustments'&&<Adjustments manage={manageUi} query={adjustments} offset={adjustmentOffset} onOffset={setAdjustmentOffset} onCreate={()=>setDialog('adjustment')}/>} 
    {tab==='counts'&&<Counts manage={manageUi} query={counts} offset={countOffset} onOffset={setCountOffset} selected={selectedCount} onSelect={setSelectedCount} lines={lines} onCreate={()=>setDialog('count')} onAddLine={()=>setDialog('line')}/>} 
    {tab==='openings'&&<Openings manage={manageUi} query={openings} offset={openingOffset} onOffset={setOpeningOffset} onCreate={()=>setDialog('opening')}/>} 
    {manageUi&&<OperationDialogs dialog={dialog} close={()=>setDialog(null)} selectedCount={selectedCount} onTransfersCreated={rows=>{
      setSelectedTransfers(rows.filter(r=>r.status==='pending'||r.status==='in_transit').map(r=>r.id));
      setTransferSearch(rows[0]?.request_token?.split(':').slice(0,2).join(':')||'');
      setTransferStatus('');setTransferOffset(0);
    }}/>}
  </div>;
}

function Transfers({manage,canCreate,query,offset,onOffset,onCreate,search,onSearch,status,onStatusChange,selected,onSelect}:{
  selected:number[];
  onSelect:(ids:number[])=>void;
  manage:boolean;
  canCreate:boolean;
  query:UseQueryResult<PageResult<StockTransfer>>;
  offset:number;
  onOffset:(v:number)=>void;
  onCreate:()=>void;
  search:string;
  onSearch:(value:string)=>void;
  status:''|'pending'|'in_transit'|'completed'|'cancelled';
  onStatusChange:(value:''|'pending'|'in_transit'|'completed'|'cancelled')=>void;
}) {
  const { can } = useAuth();
  const toast=useToast();
  const client=useQueryClient();
  const locations=useAllLocations(can('warehouse.view'));
  const variants=useVariants(can('catalog.view'));
  const products=useProducts(can('catalog.view'));
  const [cancelTarget,setCancelTarget]=useState<StockTransfer|null>(null);
  const [cancelReason,setCancelReason]=useState('');
  const complete=useMutation({
    mutationFn:(id:number)=>operationsApi.completeTransfer(id),
    onSuccess:async(_row,id)=>{
      onSelect(selected.filter(value=>value!==id));
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
      toast.success('انتقال تأیید شد و موجودی جابه‌جا شد');
    },
    onError:async(e)=>{await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);toast.error('تأیید انتقال ناموفق بود',e instanceof Error?e.message:undefined);},
  });
  const cancel=useMutation({
    mutationFn:(payload:{id:number;reason:string})=>operationsApi.cancelTransfer(payload.id,payload.reason),
    onSuccess:async(_row,payload)=>{
      onSelect(selected.filter(value=>value!==payload.id));
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
      toast.success('انتقال لغو شد و موجودی رزروشده آزاد شد');
      setCancelTarget(null);
      setCancelReason('');
    },
    onError:async(e)=>{await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);toast.error('لغو انتقال ناموفق بود',e instanceof Error?e.message:undefined);},
  });
  const bulkComplete=useMutation({
    mutationFn:(ids:number[])=>operationsApi.completeTransfersBulk(ids),
    onSuccess:async(rows,ids)=>{
      onSelect(selected.filter(id=>!ids.includes(id)));
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
      toast.success('انتقال‌های انتخاب‌شده تأیید شدند',`${numberFa(rows.length)} ردیف / ${numberFa(rows.reduce((sum,row)=>sum+row.quantity,0))} عدد`);
    },
    onError:async(e)=>{
      await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);
      toast.error('تأیید گروهی ناموفق بود',e instanceof Error?e.message:undefined);
    }
  });
  const busy=complete.isPending||cancel.isPending||bulkComplete.isPending;
  const selectable=(query.data?.items||[]).filter(r=>r.status==='pending'||r.status==='in_transit').map(r=>r.id);
  const allPage=selectable.length>0&&selectable.every(id=>selected.includes(id));
  const togglePage=()=>{
    if(allPage)onSelect(selected.filter(id=>!selectable.includes(id)));
    else {
      const next=[...new Set([...selected,...selectable])];
      if(next.length>MAX_BULK_TRANSFER_LINES){toast.error('حداکثر ۲۰۰ انتقال در هر تأیید گروهی');return;}
      onSelect(next);
    }
  };
  const toggleRow=(id:number)=>{
    if(selected.includes(id))onSelect(selected.filter(value=>value!==id));
    else if(selected.length<MAX_BULK_TRANSFER_LINES)onSelect([...selected,id]);
    else toast.error('حداکثر ۲۰۰ انتقال در هر تأیید گروهی');
  };
  const loc=(id:number)=>locations.data?.find(l=>l.id===id)?.path||`مکان #${id}`;
  const variant=(id:number)=>variantLabel(products.data,variants.data,id);
  if(query.isLoading)return <LoadingState/>;
  if(query.isError)return <ErrorState error={query.error}/>;
  return <>
    <Card>
      <CardHeader title="انتقال بین مکان‌ها" description="با ثبت درخواست، موجودی مبدأ رزرو می‌شود. ثبت و تأیید گروهی یا تکی، با کنترل رزرو موجودی." action={canCreate?<Button disabled={busy} onClick={onCreate}><ArrowLeftRight className="h-4 w-4"/>انتقال جدید / گروهی</Button>:undefined}/>
      <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-[minmax(220px,1fr)_220px]">
        <Field label="جست‌وجوی انتقال">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/>
            <Input disabled={busy} value={search} onChange={e=>onSearch(e.target.value)} placeholder="شماره انتقال، گروه، محصول، SKU، سریال یا مکان..." className="pr-9"/>
          </div>
        </Field>
        <Field label="فیلتر وضعیت">
          <Select disabled={busy} value={status} onChange={e=>onStatusChange(e.target.value as typeof status)}>
            <option value="">همه وضعیت‌ها</option>
            <option value="pending">در انتظار تأیید</option>
            <option value="in_transit">در حال انتقال</option>
            <option value="completed">تأیید و منتقل‌شده</option>
            <option value="cancelled">لغوشده</option>
          </Select>
        </Field>
      </div>
      {manage&&<div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-sky-50/50 p-3">
        <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={allPage} disabled={!selectable.length||busy} onChange={togglePage}/> انتخاب همه قابل‌تأییدهای این صفحه</label>
        <span className="text-xs text-slate-600">{numberFa(selected.length)} انتقال انتخاب‌شده (در همه صفحات)</span>
        <Button type="button" size="sm" variant="secondary" disabled={!selected.length||busy} onClick={()=>onSelect([])}>پاک‌کردن انتخاب</Button>
        <Button type="button" size="sm" loading={bulkComplete.isPending} disabled={!selected.length||busy} onClick={()=>window.confirm(`همه ${numberFa(selected.length)} انتقال انتخاب‌شده در صفحات مختلف تأیید شوند؟`)&&bulkComplete.mutate([...selected])}>تأیید گروهی انتخاب‌شده‌ها</Button>
      </div>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1120px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>
            {manage&&<th className="px-3 py-3 text-center">انتخاب</th>}
            <th className="px-5 py-3 text-right">شماره انتقال</th>
            <th className="px-5 py-3 text-right">محصول / سریال</th>
            <th className="px-5 py-3 text-right">مبدا ← مقصد</th>
            <th className="px-5 py-3 text-right">تعداد</th>
            <th className="px-5 py-3 text-right">تاریخ ثبت</th>
            <th className="px-5 py-3 text-right">وضعیت</th>
            <th className="px-5 py-3 text-left">عملیات</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {query.data?.items.map(r=><tr key={r.id} className="align-top hover:bg-slate-50/60">
              {manage&&<td className="px-3 py-4 text-center">{selectable.includes(r.id)&&<input type="checkbox" aria-label={`انتخاب انتقال ${r.transfer_number}`} checked={selected.includes(r.id)} disabled={busy} onChange={()=>toggleRow(r.id)}/>}</td>}
              <td className="px-5 py-4 font-bold"><span dir="ltr">{r.transfer_number}</span>{r.request_token?.startsWith('bulk:')&&<button type="button" disabled={busy} className="mt-1 block text-xs font-normal text-sky-700 underline" onClick={()=>onSearch(r.request_token!.split(':').slice(0,2).join(':'))}>گروه <span dir="ltr">{r.request_token.split(':')[1].slice(0,12)}</span></button>}</td>
              <td className="px-5 py-4 text-xs"><b dir="auto">{variant(r.variant_id)}</b>{r.item_id&&<><br/><span className="text-slate-500">سریال: </span><span dir="ltr">{r.item_serial||`#${r.item_id}`}</span></>}{r.notes&&<p className="mt-1 max-w-[240px] text-slate-500">{r.notes}</p>}</td>
              <td className="px-5 py-4 text-xs"><div>{loc(r.from_location_id)}</div><div className="my-1 text-slate-400">↓</div><div>{loc(r.to_location_id)}</div></td>
              <td className="px-5 py-4 font-black">{numberFa(r.quantity)}</td>
              <td className="px-5 py-4 text-xs text-slate-500">{dateTimeFa(r.created_at)}</td>
              <td className="px-5 py-4"><Badge tone={r.status==='completed'?'green':r.status==='cancelled'?'red':'amber'}>{labels.transferStatus[r.status]}</Badge>{r.cancellation_reason&&<p className="mt-1 max-w-[180px] text-[11px] text-rose-600">دلیل لغو: {r.cancellation_reason}</p>}</td>
              <td className="px-5 py-4 text-left">
                {manage&&['pending','in_transit'].includes(r.status)?<div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" loading={complete.isPending&&complete.variables===r.id} disabled={busy} onClick={()=>window.confirm(`انتقال ${r.transfer_number} تأیید و موجودی آن جابه‌جا شود؟ این عملیات برگشت مستقیم ندارد.`)&&complete.mutate(r.id)}>تأیید انتقال</Button>
                  <Button size="sm" variant="danger" loading={cancel.isPending&&cancel.variables?.id===r.id} disabled={busy} onClick={()=>{setCancelTarget(r);setCancelReason('');}}><XCircle className="h-3.5 w-3.5"/>لغو انتقال</Button>
                </div>:<span className="text-xs text-slate-400">—</span>}
              </td>
            </tr>)}
            {query.data?.items.length===0&&<tr><td colSpan={manage?8:7} className="py-12 text-center text-slate-400">با این فیلتر انتقالی پیدا نشد.</td></tr>}
          </tbody>
        </table>
      </div>
      <ServerPager offset={offset} limit={40} total={query.data?.total||0} onChange={onOffset}/>
    </Card>
    <Modal open={!!cancelTarget} onClose={()=>{if(!cancel.isPending){setCancelTarget(null);setCancelReason('');}}} title="لغو درخواست انتقال" description={cancelTarget?`انتقال ${cancelTarget.transfer_number} لغو می‌شود و موجودی رزروشده به مبدأ برمی‌گردد.`:undefined}>
      <form onSubmit={e=>{e.preventDefault();if(cancelTarget&&cancelReason.trim().length>=5)cancel.mutate({id:cancelTarget.id,reason:cancelReason.trim()});}} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">لغو فقط برای انتقالی امکان‌پذیر است که هنوز تأیید نشده باشد. دلیل لغو در تاریخچه ثبت می‌شود.</div>
        <Field label="دلیل لغو" required hint="حداقل ۵ نویسه؛ برای مثال: انتخاب اشتباه مکان مقصد">
          <Textarea required minLength={5} maxLength={500} value={cancelReason} onChange={e=>setCancelReason(e.target.value)} placeholder="دلیل لغو را بنویسید..."/>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={cancel.isPending} onClick={()=>{setCancelTarget(null);setCancelReason('');}}>انصراف</Button>
          <Button type="submit" variant="danger" loading={cancel.isPending} disabled={cancelReason.trim().length<5}>تأیید لغو انتقال</Button>
        </div>
      </form>
    </Modal>
  </>;
}

function Adjustments({manage,query,offset,onOffset,onCreate}:{manage:boolean;query:any;offset:number;onOffset:(v:number)=>void;onCreate:()=>void}) {
  const { can } = useAuth(); const variants=useVariants(can('catalog.view')); const products=useProducts(can('catalog.view')); const locations=useAllLocations(can('warehouse.view'));
  const client=useQueryClient(); const toast=useToast();
  const approve=useMutation({mutationFn:operationsApi.approveAdjustment,onSuccess:async()=>{await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);toast.success('اصلاح موجودی تأیید و اعمال شد')},onError:async(err)=>{await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);toast.error('تأیید انجام نشد',err instanceof Error?err.message:undefined)}});
  const v=(id:number)=>variantLabel(products.data,variants.data,id); const l=(id:number)=>locations.data?.find(x=>x.id===id)?.path||`مکان #${id}`;
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <Card><CardHeader title="اصلاح موجودی" description="فقط برای مغایرت سیستمی؛ خروج واقعی کالا از صفحه «خروج انبار» انجام شود." action={manage?<Button onClick={onCreate}><Calculator className="h-4 w-4"/>اصلاح جدید</Button>:undefined}/><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">شماره</th><th className="px-5 py-3 text-right">کالا/مکان</th><th className="px-5 py-3 text-right">نوع</th><th className="px-5 py-3 text-right">تعداد</th><th className="px-5 py-3 text-right">دلیل</th><th className="px-5 py-3 text-right">زمان</th><th className="px-5 py-3 text-right">تأیید مستقل</th></tr></thead><tbody className="divide-y divide-slate-100">{query.data?.items.map((r:any)=><tr key={r.id}><td className="px-5 py-4 font-bold" dir="ltr">{r.adjustment_number}</td><td className="px-5 py-4 text-xs"><b dir="auto">{v(r.variant_id)}</b><br/>{l(r.location_id)}</td><td className="px-5 py-4"><Badge tone={r.type==='increase'?'green':'red'}>{labels.adjustmentType[r.type as keyof typeof labels.adjustmentType] || String(r.type)}</Badge></td><td className="px-5 py-4 font-black">{numberFa(r.quantity)}</td><td className="px-5 py-4">{labels.adjustmentReason[r.reason as keyof typeof labels.adjustmentReason] || String(r.reason)}</td><td className="px-5 py-4 text-xs text-slate-500">{dateTimeFa(r.created_at)}</td><td className="px-5 py-4">{r.status==='pending'?(manage?<Button size="sm" variant="secondary" loading={approve.isPending&&approve.variables===r.id} disabled={approve.isPending} onClick={()=>confirm('تأیید این اصلاح موجودی، انبار را تغییر می‌دهد. تأییدکننده باید شخصی جز ثبت‌کننده باشد. ادامه؟')&&approve.mutate(r.id)}>تأیید و اعمال</Button>:<Badge tone="amber">در انتظار</Badge>):<Badge tone="green">اعمال‌شده</Badge>}</td></tr>)}{query.data?.items.length===0&&<tr><td colSpan={7} className="py-12 text-center text-slate-400">اصلاحی ثبت نشده.</td></tr>}</tbody></table></div><ServerPager offset={offset} limit={40} total={query.data?.total||0} onChange={onOffset}/></Card>;
}

function Counts({manage,query,offset,onOffset,selected,onSelect,lines,onCreate,onAddLine}:{manage:boolean;query:any;offset:number;onOffset:(v:number)=>void;selected:number|null;onSelect:(id:number)=>void;lines:any;onCreate:()=>void;onAddLine:()=>void}) {
  const { can } = useAuth(); const warehouses=useWarehouses(can('warehouse.view')); const locations=useAllLocations(can('warehouse.view'));
  const wh=(id:number)=>warehouses.data?.find(w=>w.id===id)?.name||`انبار #${id}`; const loc=(id:number|null)=>id?(locations.data?.find(l=>l.id===id)?.path||`مکان #${id}`):'کل انبار';
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <div className="grid gap-6 xl:grid-cols-[420px_1fr]"><Card className="h-fit"><CardHeader title="سربرگ‌های انبارگردانی" action={manage?<Button onClick={onCreate}><Plus className="h-4 w-4"/>شمارش</Button>:undefined}/><div className="space-y-2 p-3">{query.data?.items.map((r:any)=><button type="button" key={r.id} onClick={()=>onSelect(r.id)} className={`w-full rounded-2xl border p-4 text-right ${selected===r.id?'border-sky-300 bg-sky-50':'border-slate-100 bg-slate-50 hover:border-slate-200'}`}><div className="flex justify-between"><div><p className="font-black" dir="ltr">{r.count_number}</p><p className="text-xs text-slate-500">{wh(r.warehouse_id)} · {loc(r.location_id)}</p></div><Badge tone={r.status==='completed'?'green':r.status==='cancelled'?'red':'amber'}>{labels.cycleStatus[r.status as keyof typeof labels.cycleStatus] || String(r.status)}</Badge></div></button>)}{query.data?.items.length===0&&<EmptyState/>}</div></Card><Card><CardHeader title="اقلام شمارش" description={selected?'شمارش انتخاب‌شده':'یک شمارش را انتخاب کنید.'} action={selected&&manage?<Button onClick={onAddLine}><ClipboardCheck className="h-4 w-4"/>ثبت شمارش قلم</Button>:undefined}/>{!selected?<div className="p-5"><EmptyState title="شمارش انتخاب نشده"/></div>:lines.isLoading?<LoadingState/>:lines.isError?<ErrorState error={lines.error}/>:<CountLines rows={lines.data||[]}/>}</Card><ServerPager offset={offset} limit={40} total={query.data?.total||0} onChange={onOffset}/></div>;
}

function CountLines({rows}:{rows:CycleCountLine[]}) {
  const { can } = useAuth(); const itemIds=Array.from(new Set(rows.map(row=>row.item_id))); const items=useQuery({queryKey:['inventory','items-by-ids',itemIds],queryFn:async()=>{const batches:number[][]=[];for(let i=0;i<itemIds.length;i+=200)batches.push(itemIds.slice(i,i+200));const groups=await Promise.all(batches.map(ids=>inventoryApi.itemsByIds(ids)));return groups.flat();},enabled:itemIds.length>0}); const itemMap=new Map((items.data||[]).map(item=>[item.id,item])); const variants=useVariants(can('catalog.view')); const products=useProducts(can('catalog.view')); const locations=useAllLocations(can('warehouse.view'));
  const serial=(id:number)=>itemMap.get(id)?.warranty_serial||itemMap.get(id)?.serial_number||`#${id}`; const v=(id:number)=>variantLabel(products.data,variants.data,id); const l=(id:number)=>locations.data?.find(x=>x.id===id)?.path||`مکان #${id}`;
  return <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">آیتم</th><th className="px-5 py-3 text-right">کالا/مکان</th><th className="px-5 py-3 text-right">سیستم</th><th className="px-5 py-3 text-right">شمارش</th><th className="px-5 py-3 text-right">مغایرت</th><th className="px-5 py-3 text-right">وضعیت</th></tr></thead><tbody className="divide-y divide-slate-100">{rows.map(r=><tr key={r.id}><td className="px-5 py-4 font-bold" dir="ltr">{serial(r.item_id)}</td><td className="px-5 py-4 text-xs"><b dir="auto">{v(r.variant_id)}</b><br/>{l(r.location_id)}</td><td className="px-5 py-4">{numberFa(r.system_qty)}</td><td className="px-5 py-4 font-black">{numberFa(r.counted_qty)}</td><td className={`px-5 py-4 font-black ${r.difference===0?'text-emerald-600':'text-rose-600'}`}>{numberFa(r.difference)}</td><td className="px-5 py-4"><Badge tone={r.status==='adjusted'?'green':'amber'}>{labels.cycleLineStatus[r.status]}</Badge></td></tr>)}{rows.length===0&&<tr><td colSpan={6} className="py-12 text-center text-slate-400">قلمی ثبت نشده.</td></tr>}</tbody></table></div>;
}

function Openings({manage,query,offset,onOffset,onCreate}:{manage:boolean;query:UseQueryResult<PageResult<StockOpening>>;offset:number;onOffset:(v:number)=>void;onCreate:()=>void}) {
  const { can } = useAuth(); const variants=useVariants(can('catalog.view')); const products=useProducts(can('catalog.view')); const locations=useAllLocations(can('warehouse.view')); const v=(id:number)=>variantLabel(products.data,variants.data,id); const l=(id:number)=>locations.data?.find(x=>x.id===id)?.path||`مکان #${id}`;
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <Card><CardHeader title="موجودی اولیه" description="برای هر ترکیب تنوع/مکان فقط یک‌بار در شروع بهره‌برداری ثبت شود." action={manage?<Button onClick={onCreate}><PackageOpen className="h-4 w-4"/>ثبت موجودی اولیه</Button>:undefined}/><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">تنوع</th><th className="px-5 py-3 text-right">مکان</th><th className="px-5 py-3 text-right">تعداد</th><th className="px-5 py-3 text-right">زمان</th></tr></thead><tbody className="divide-y divide-slate-100">{query.data?.items.map(r=><tr key={r.id}><td className="px-5 py-4 font-bold" dir="auto">{v(r.variant_id)}</td><td className="px-5 py-4">{l(r.location_id)}</td><td className="px-5 py-4 font-black">{numberFa(r.quantity)}</td><td className="px-5 py-4 text-xs text-slate-500">{dateTimeFa(r.recorded_at)}</td></tr>)}{query.data?.items.length===0&&<tr><td colSpan={4} className="py-12 text-center text-slate-400">موجودی اولیه ثبت نشده.</td></tr>}</tbody></table></div><ServerPager offset={offset} limit={40} total={query.data?.total||0} onChange={onOffset}/></Card>;
}

function OperationDialogs({dialog,close,selectedCount,onTransfersCreated}:{dialog:Dialog;close:()=>void;selectedCount:number|null;onTransfersCreated:(rows:StockTransfer[])=>void}) {
  const toast=useToast(); const client=useQueryClient(); const variants=useVariants(true); const products=useProducts(true); const locations=useAllLocations(true); const warehouses=useWarehouses(true);
  const [adjust,setAdjust]=useState<AdjustmentPayload>(adjustmentEmpty); const [count,setCount]=useState<CycleCountPayload>(countEmpty); const [line,setLine]=useState<CycleCountLinePayload>(lineEmpty); const [opening,setOpening]=useState<OpeningPayload>(openingEmpty);
  const locs=locations.data||[];
  const done=async(message:string)=>{await Promise.all([client.invalidateQueries({queryKey:['operations']}),client.invalidateQueries({queryKey:['inventory']})]);toast.success(message);close();};
  const fail=(title:string)=>(e:unknown)=>toast.error(title,e instanceof Error?e.message:undefined);
  const mAdjust=useMutation({mutationFn:()=>operationsApi.createAdjustment(adjust),onSuccess:()=>done('درخواست اصلاح ثبت شد؛ یک کاربر مجاز دیگر باید آن را تأیید کند'),onError:fail('اصلاح موجودی ناموفق بود')});
  const mCount=useMutation({mutationFn:()=>operationsApi.createCycleCount(count),onSuccess:()=>done('سربرگ انبارگردانی ایجاد شد'),onError:fail('ایجاد انبارگردانی ناموفق بود')});
  const mLine=useMutation({mutationFn:()=>operationsApi.createCycleLine({...line,cycle_count_id:selectedCount||line.cycle_count_id}),onSuccess:()=>done('شمارش قلم ثبت شد'),onError:fail('ثبت شمارش ناموفق بود')});
  const mOpening=useMutation({mutationFn:()=>operationsApi.createOpening(opening),onSuccess:()=>done('موجودی اولیه ثبت شد'),onError:fail('ثبت موجودی اولیه ناموفق بود')});

  return <>
    <BulkTransferDialog open={dialog==='transfer'} close={close} locations={locs} onCreated={onTransfersCreated}/>
    <Modal open={dialog==='adjustment'} onClose={close} title="اصلاح موجودی" size="lg"><form onSubmit={(e)=>{e.preventDefault();mAdjust.mutate();}} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-800">شماره اصلاح به‌صورت خودکار ساخته می‌شود.</div><Field label="محصول / تنوع" required><RemoteVariantSelect value={adjust.variant_id} disabled={!!adjust.item_id} onChange={id=>setAdjust(v=>({...v,variant_id:id,item_id:null}))}/></Field><Field label="مکان" required><Select required disabled={!!adjust.item_id} value={adjust.location_id||''} onChange={(e)=>setAdjust({...adjust,location_id:Number(e.target.value),item_id:null})}><option value="">انتخاب</option>{locs.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="نوع"><Select value={adjust.type} onChange={(e)=>setAdjust({...adjust,type:e.target.value as StockAdjustmentType})}>{Object.entries(labels.adjustmentType).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></Field><Field label="آیتم سریالی (اختیاری)"><RemoteInventoryItemSelect value={adjust.item_id} variantId={adjust.variant_id||undefined} locationId={adjust.location_id||undefined} disabled={!adjust.variant_id||!adjust.location_id} onChange={item=>setAdjust(v=>({...v,item_id:item?.id??null,variant_id:item?.variant_id??v.variant_id,location_id:item?.location_id??v.location_id,quantity:item?1:v.quantity}))}/></Field><Field label="تعداد" required><Input required disabled={!!adjust.item_id} type="number" min="1" value={adjust.quantity} onChange={(e)=>setAdjust({...adjust,quantity:Number(e.target.value)})}/></Field><Field label="دلیل"><Select value={adjust.reason} onChange={(e)=>setAdjust({...adjust,reason:e.target.value as StockAdjustmentReason})}>{Object.entries(labels.adjustmentReason).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></Field></div><Button type="submit" className="w-full" loading={mAdjust.isPending}>ثبت اصلاح</Button></form></Modal>
    <Modal open={dialog==='count'} onClose={close} title="انبارگردانی جدید"><form onSubmit={(e)=>{e.preventDefault();mCount.mutate();}} className="space-y-4"><div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-800">شماره انبارگردانی به‌صورت خودکار ساخته می‌شود.</div><Field label="انبار" required><Select required value={count.warehouse_id||''} onChange={(e)=>setCount({...count,warehouse_id:Number(e.target.value),location_id:null})}><option value="">انتخاب</option>{warehouses.data?.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field><Field label="مکان (اختیاری)"><Select value={count.location_id??''} onChange={(e)=>setCount({...count,location_id:nullableNumber(e.target.value)})}><option value="">کل انبار</option>{locs.filter(l=>l.warehouse_id===count.warehouse_id).map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="یادداشت"><Textarea value={count.notes||''} onChange={(e)=>setCount({...count,notes:e.target.value||null})}/></Field><Button type="submit" className="w-full" loading={mCount.isPending}>ایجاد انبارگردانی</Button></form></Modal>
    <Modal open={dialog==='line'} onClose={close} title="ثبت شمارش قلم"><form onSubmit={(e)=>{e.preventDefault();mLine.mutate();}} className="space-y-4"><div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-800">ابتدا سریال کالا را انتخاب کنید؛ تنوع و قفس از خود کالا خوانده می‌شود.</div><Field label="آیتم" required><RemoteInventoryItemSelect value={line.item_id} inStockOnly={false} onChange={item=>setLine(v=>({...v,item_id:item?.id||0,variant_id:item?.variant_id||0,location_id:item?.location_id||0,system_qty:1}))}/></Field><div className="grid gap-4 sm:grid-cols-2"><Field label="تنوع"><Input disabled value={line.variant_id?variantLabel(products.data,variants.data,line.variant_id):''}/></Field><Field label="مکان"><Input disabled value={locs.find(l=>l.id===line.location_id)?.path||''}/></Field><Field label="تعداد سیستمی"><Input disabled value={line.system_qty}/></Field><Field label="تعداد شمارش‌شده" required><Input required type="number" min="0" max="1" value={line.counted_qty} onChange={(e)=>setLine({...line,counted_qty:Number(e.target.value)})}/></Field></div><Field label="یادداشت"><Textarea value={line.notes||''} onChange={(e)=>setLine({...line,notes:e.target.value||null})}/></Field><Button type="submit" className="w-full" loading={mLine.isPending}>ثبت شمارش</Button></form></Modal>
    <Modal open={dialog==='opening'} onClose={close} title="ثبت موجودی اولیه"><form onSubmit={(e)=>{e.preventDefault();mOpening.mutate();}} className="space-y-4"><Field label="محصول / تنوع" required><RemoteVariantSelect value={opening.variant_id} disabled={false} onChange={id=>setOpening(v=>({...v,variant_id:id}))}/></Field><Field label="مکان" required><Select required value={opening.location_id||''} onChange={(e)=>setOpening({...opening,location_id:Number(e.target.value)})}><option value="">انتخاب</option>{locs.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="تعداد اولیه" required><Input required type="number" min="0" value={opening.quantity} onChange={(e)=>setOpening({...opening,quantity:Number(e.target.value)})}/></Field><Button type="submit" className="w-full" loading={mOpening.isPending}>ثبت موجودی اولیه</Button></form></Modal>
  </>;
}
