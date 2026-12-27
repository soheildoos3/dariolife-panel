import {RemoteInventoryItemSelect} from '../components/ui/RemoteInventoryItemSelect';
import {catalogApi} from '../api/catalog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownUp, BookmarkPlus, Boxes, ClipboardList, MapPinned, PackagePlus, Pencil, RotateCcw, Warehouse as WarehouseIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { inventoryApi, type DefaultLocationPayload, type MovementPayload, type ProductItemPayload, type ReservationPayload } from '../api/inventory';
import type { Location, ProductDefaultLocation, ProductItem, StockMovementType, Warehouse } from '../api/types';
import { useAllLocations, useProducts, useVariants, useWarehouses } from '../hooks/useReferenceData';
import { useToast } from '../components/feedback/ToastProvider';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Switch, Textarea } from '../components/ui/Field';
import { PersianDateTimeField, currentTehranDateTime, tehranDateTimeIso } from '../components/ui/PersianDateTimeField';
import {ServerPager} from '../components/ui/ServerPager';
import {RemoteVariantSelect} from '../components/ui/RemoteVariantSelect';
import {RemoteProductSelect} from '../components/ui/RemoteProductSelect';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { ErrorState, LoadingState } from '../components/ui/States';
import { Tabs } from '../components/ui/Tabs';
import { TableSearch } from '../components/ui/TableSearch';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { dateTimeFa, exactDateTimeFa, moneyFa, nullableNumber, numberFa, toIsoOrNull } from '../lib/format';
import { ProductionCostBreakdownEditor, ProductionCostBreakdownSummary, productionCostPayload, productionCostTotal, toEditableProductionCostItems, type ProductionCostComponent } from '../components/catalog/ProductionCostBreakdownEditor';
import { labels } from '../lib/labels';
import { useAuth } from '../auth/AuthProvider';

type Tab = 'stock' | 'items' | 'movements' | 'reservations' | 'defaults';
type ModalKind = 'item' | 'editItem' | 'movement' | 'reservation' | 'default' | 'editDefault' | 'release' | 'correction' | null;

export function InventoryPage() {
  const { can, auth } = useAuth();
  const manage = can('inventory.manage');
  const canCatalog = can('catalog.view');
  const canWarehouse = can('warehouse.view');
  const manageUi = manage && canCatalog && canWarehouse;
  const isAdmin = !!auth && (auth.user.is_superuser || auth.user.role?.code === 'admin');
  const [tab, setTab] = useState<Tab>('stock');
  const [itemSearch, setItemSearch] = useState('');
  const debouncedItemSearch = useDebouncedValue(itemSearch.trim());
  const [modal, setModal] = useState<ModalKind>(null);
  const [selectedItem, setSelectedItem] = useState<ProductItem | null>(null);
  const [selectedDefault, setSelectedDefault] = useState<ProductDefaultLocation | null>(null);
  const [itemOffset,setItemOffset]=useState(0);
  const [movementOffset,setMovementOffset]=useState(0);
  const [movementSearch,setMovementSearch]=useState('');
  const debouncedMovementSearch=useDebouncedValue(movementSearch.trim());
  const stock = useQuery({ queryKey: ['inventory','stock'], queryFn: () => inventoryApi.stock(),enabled:tab==='stock' });
  const items=useQuery({queryKey:['inventory','items','page',debouncedItemSearch,itemOffset],queryFn:()=>inventoryApi.itemsPage(itemOffset,40,debouncedItemSearch),enabled:tab==='items'});
  const movements=useQuery({queryKey:['inventory','movements','page',debouncedMovementSearch,movementOffset],queryFn:()=>inventoryApi.movementsPage(movementOffset,40,debouncedMovementSearch),enabled:tab==='movements'});
  const reservations = useQuery({ queryKey: ['inventory','reservations'], queryFn: inventoryApi.reservations,enabled:tab==='reservations' });
  const defaults = useQuery({ queryKey: ['inventory','default-locations'], queryFn: inventoryApi.defaultLocations,enabled:tab==='defaults' });
  const variants = useVariants(canCatalog);
  const products = useProducts(canCatalog);
  const locations = useAllLocations(canWarehouse);
  const warehouses = useWarehouses(canWarehouse);

  const variantName = (id:number|null|undefined) => { const v=variants.data?.find(x=>x.id===id); if(!v)return items.data?.labels?.[String(id)]||movements.data?.labels?.[String(id)]||`تنوع #${id ?? '—'}`; const product=products.data?.find(p=>p.id===v.product_id)?.name||'محصول'; if(v.is_default)return product;const detail=v.resolved_attributes?.map(a=>a.value).join(' / ')||v.sku||'تنوع پایه'; return `${product} · ${detail}`; };
  const locationName = (id:number|null|undefined) => locations.data?.find(l=>l.id===id)?.path ?? (id ? `مکان #${id}` : '—');
  const variantCode = (id:number) => variants.data?.find(v=>v.id===id)?.sku || products.data?.find(p=>p.id===variants.data?.find(v=>v.id===id)?.product_id)?.sku || '';
  const warehouseName = (id:number|null|undefined) => warehouses.data?.find(w=>w.id===id)?.name ?? (id ? `انبار #${id}` : '—');
  const itemSerial = (id:number|null|undefined) => { const i=items.data?.items.find(x=>x.id===id); return i?.warranty_serial || i?.serial_number || '—'; };

  return <div className="space-y-6">
    <PageHeader title="موجودی" description="موجودی، واحدهای سریال‌دار، کاردکس، رزرو و مکان پیش‌فرض؛ بدون نیاز به حفظ شناسه‌های سیستمی." action={isAdmin&&manageUi?<Button variant="secondary" onClick={()=>setModal('correction')}><ArrowDownUp className="h-4 w-4"/>اصلاح محصول ثبت‌شده</Button>:undefined}/>
    {manage && !manageUi && <Card className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">برای ثبت یا ویرایش موجودی، دسترسی مشاهده کاتالوگ و انبار نیز لازم است. اطلاعات موجودی همچنان به‌صورت فقط‌خواندنی قابل مشاهده است.</Card>}
    <Tabs value={tab} onChange={setTab} items={[
      {id:'stock',label:'موجودی',count:stock.data?.length},{id:'items',label:'واحدهای فیزیکی',count:items.data?.total},{id:'movements',label:'کاردکس',count:movements.data?.total},{id:'reservations',label:'رزروها',count:reservations.data?.length},{id:'defaults',label:'مکان پیش‌فرض',count:defaults.data?.length},
    ]}/>
    {tab==='stock' && <StockSection query={stock} variantName={variantName} variantCode={variantCode} locationName={locationName} warehouses={warehouses.data??[]} locations={locations.data??[]}/>} 
    {tab==='items' && <><ItemsSection manage={manageUi} query={items} search={itemSearch} onSearchChange={value=>{setItemSearch(value);setItemOffset(0)}} searching={itemSearch.trim()!==debouncedItemSearch} variantName={variantName} locationName={locationName} warehouseName={warehouseName} onCreate={()=>setModal('item')} onEdit={(i)=>{setSelectedItem(i);setModal('editItem')}}/><ServerPager offset={itemOffset} limit={40} total={items.data?.total||0} onChange={setItemOffset}/></>}
    {tab==='movements' && <><div className="rounded-xl border bg-white p-3"><TableSearch value={movementSearch} onChange={value=>{setMovementSearch(value);setMovementOffset(0)}} placeholder="جستجوی کاردکس در کل سوابق…" /></div><MovementsSection manage={manageUi} query={movements} variantName={variantName} locationName={locationName} itemSerial={itemSerial} onCreate={()=>setModal('movement')}/><ServerPager offset={movementOffset} limit={40} total={movements.data?.total||0} onChange={setMovementOffset}/></>} 
    {tab==='reservations' && <ReservationsSection manage={manageUi} query={reservations} variantName={variantName} locationName={locationName} itemSerial={itemSerial} onCreate={()=>setModal('reservation')} onRelease={()=>setModal('release')}/>} 
    {tab==='defaults' && <DefaultsSection manage={manageUi} query={defaults} variantName={variantName} locationName={locationName} onCreate={()=>setModal('default')} onEdit={(r)=>{setSelectedDefault(r);setModal('editDefault')}}/>}
    {manageUi && <InventoryModals modal={modal} close={()=>{setModal(null);setSelectedItem(null);setSelectedDefault(null)}} selectedItem={selectedItem} selectedDefault={selectedDefault}/>}
  </div>;
}

function stockSearchText(value: string) {
  return value.toLocaleLowerCase('fa-IR').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200f]/g, ' ').trim();
}

function StockSection({query,variantName,variantCode,locationName,warehouses,locations}:{query:any;variantName:(id:number)=>string;variantCode:(id:number)=>string;locationName:(id:number)=>string;warehouses:Warehouse[];locations:Location[]}) {
  const [search,setSearch]=useState('');
  const [selectedWarehouseId,setSelectedWarehouseId]=useState<number|'all'>('all');
  if(query.isLoading)return <LoadingState/>;
  if(query.isError)return <ErrorState error={query.error}/>;

  const stockRows=query.data??[];
  const locationWarehouse=new Map(locations.map(location=>[location.id,location.warehouse_id]));
  const warehouseRows=(warehouseId:number)=>stockRows.filter((row:any)=>locationWarehouse.get(row.location_id)===warehouseId);
  const allQuantity=stockRows.reduce((sum:number,row:any)=>sum+Number(row.quantity||0),0);
  const terms=stockSearchText(search).split(/\s+/).filter(Boolean);
  const scopedRows=selectedWarehouseId==='all' ? stockRows : warehouseRows(selectedWarehouseId);
  const rows=scopedRows.filter((r:any)=>{
    const haystack=stockSearchText(`${variantName(r.variant_id)} ${variantCode(r.variant_id)} ${locationName(r.location_id)} ${r.variant_id}`);
    return terms.every(term=>haystack.includes(term));
  });
  const selectedWarehouse=selectedWarehouseId==='all'?null:warehouses.find(w=>w.id===selectedWarehouseId);
  const currentQuantity=rows.reduce((sum:number,row:any)=>sum+Number(row.quantity||0),0);
  const currentReserved=rows.reduce((sum:number,row:any)=>sum+Number(row.reserved||0),0);
  const buttonBase='flex min-w-0 items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-right transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-violet-300';
  const activeClass='border-[var(--dario-brand)] bg-[var(--dario-brand)] text-[var(--dario-on-brand)]';
  const inactiveClass='border-slate-200 bg-white text-slate-700 hover:border-violet-300 hover:bg-violet-50/70';

  return <Card className="overflow-hidden">
    <div className="border-b border-slate-100 bg-[var(--dario-surface-2)] px-4 py-5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700"><WarehouseIcon className="h-5 w-5"/></span>
          <div>
            <h3 className="font-black text-slate-900">انتخاب انبار</h3>
            <p className="mt-1 text-xs text-slate-500">برای دیدن موجودی هر انبار، دکمه مربوط به آن را انتخاب کن.</p>
          </div>
        </div>
        <Badge tone="violet">{selectedWarehouse?.name??'همه انبارها'}</Badge>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <button type="button" onClick={()=>setSelectedWarehouseId('all')} className={`${buttonBase} ${selectedWarehouseId==='all'?activeClass:inactiveClass}`}>
          <span className="flex min-w-0 items-center gap-3">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${selectedWarehouseId==='all'?'bg-white/15':'bg-slate-100 text-slate-600'}`}><Boxes className="h-4 w-4"/></span>
            <span className="min-w-0"><span className="block text-sm font-extrabold">همه انبارها</span><span className={`mt-0.5 block text-[11px] ${selectedWarehouseId==='all'?'text-[var(--dario-on-brand)]':'text-slate-500'}`}>{numberFa(stockRows.length)} ردیف موجودی</span></span>
          </span>
          <span className="text-left"><span className="block text-lg font-black tabular-nums">{numberFa(allQuantity)}</span><span className={`text-[10px] ${selectedWarehouseId==='all'?'text-[var(--dario-on-brand)]':'text-slate-500'}`}>قابل مصرف</span></span>
        </button>
        {warehouses.map(warehouse=>{
          const warehouseStock=warehouseRows(warehouse.id);
          const quantity=warehouseStock.reduce((sum:number,row:any)=>sum+Number(row.quantity||0),0);
          const reserved=warehouseStock.reduce((sum:number,row:any)=>sum+Number(row.reserved||0),0);
          const active=selectedWarehouseId===warehouse.id;
          return <button type="button" key={warehouse.id} onClick={()=>setSelectedWarehouseId(warehouse.id)} className={`${buttonBase} ${active?activeClass:inactiveClass}`}>
            <span className="flex min-w-0 items-center gap-3">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${active?'bg-white/15':'bg-slate-100 text-slate-600'}`}><WarehouseIcon className="h-4 w-4"/></span>
              <span className="min-w-0"><span className="block truncate text-sm font-extrabold">{warehouse.name}</span><span className={`mt-0.5 block text-[11px] ${active?'text-[var(--dario-on-brand)]':'text-slate-500'}`}>{numberFa(warehouseStock.length)} ردیف · رزرو {numberFa(reserved)}{!warehouse.is_active?' · غیرفعال':''}</span></span>
            </span>
            <span className="text-left"><span className="block text-lg font-black tabular-nums">{numberFa(quantity)}</span><span className={`text-[10px] ${active?'text-[var(--dario-on-brand)]':'text-slate-500'}`}>قابل مصرف</span></span>
          </button>;
        })}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
      <div>
        <h3 className="font-black text-slate-900">{selectedWarehouse?`موجودی ${selectedWarehouse.name}`:'خلاصه موجودی همه انبارها'}</h3>
        <p className="mt-1 text-xs text-slate-500">موجودی قابل مصرف، رزرو و کل فیزیکی برای هر تنوع و قفس.</p>
      </div>
      <div className="flex gap-2">
        <div className="rounded-xl bg-emerald-50 px-3 py-2 text-center"><span className="block text-sm font-black text-emerald-800">{numberFa(currentQuantity)}</span><span className="text-[10px] text-emerald-700">قابل مصرف</span></div>
        <div className="rounded-xl bg-sky-50 px-3 py-2 text-center"><span className="block text-sm font-black text-sky-800">{numberFa(currentReserved)}</span><span className="text-[10px] text-sky-700">رزرو</span></div>
      </div>
    </div>
    <div className="px-4 py-4 sm:px-5">
      <TableSearch value={search} onChange={setSearch} placeholder="جستجوی محصول، تنوع، کد یا قفس…"/>
      <p className="mt-2 text-xs text-slate-500">{numberFa(rows.length)} ردیف از {numberFa(scopedRows.length)} ردیف موجودی نمایش داده می‌شود.</p>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
      <thead className="bg-slate-50 text-xs text-slate-500"><tr>
        {['تنوع','مکان','قابل مصرف','رزرو','کل فیزیکی','آخرین به‌روزرسانی'].map(h=><th key={h} className="px-5 py-3 text-right">{h}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-slate-100">{rows.map((r:any)=><tr key={r.id} className="hover:bg-slate-50/50">
        <td className="px-5 py-4 font-bold" dir="auto">{variantName(r.variant_id)}</td>
        <td className="px-5 py-4">{locationName(r.location_id)}</td>
        <td className="px-5 py-4"><span className={`text-lg font-black ${r.quantity<=5?'text-amber-600':'text-slate-900'}`}>{numberFa(r.quantity)}</span></td>
        <td className="px-5 py-4 text-sky-700">{numberFa(r.reserved)}</td>
        <td className="px-5 py-4">{numberFa(r.quantity+r.reserved)}</td>
        <td className="px-5 py-4 text-xs text-slate-500" dir="auto">{exactDateTimeFa(r.updated_at)}</td>
      </tr>)}
      {!rows.length&&<tr><td colSpan={6} className="py-12 text-center text-slate-400">{search?'هیچ موجودی با این جستجو پیدا نشد.':selectedWarehouse?'در این انبار هنوز موجودی ثبت نشده است.':'موجودی ثبت نشده است.'}</td></tr>}
      </tbody>
    </table></div>
  </Card>;
}

function ItemsSection({manage,query,search,onSearchChange,searching,variantName,locationName,warehouseName,onCreate,onEdit}:{
  manage:boolean;query:any;search:string;onSearchChange:(v:string)=>void;searching:boolean;
  variantName:(id:number)=>string;locationName:(id:number|null)=>string;warehouseName:(id:number|null)=>string;
  onCreate:()=>void;onEdit:(i:ProductItem)=>void;
}) {
  const [historyItem,setHistoryItem]=useState<ProductItem|null>(null);
  const history=useQuery({queryKey:['inventory','items','movements',historyItem?.id],queryFn:()=>inventoryApi.itemMovements(historyItem!.id),enabled:!!historyItem});
  return <>
    <Card>
      <CardHeader title="واحدهای فیزیکی" description="جستجوی تمام واحدها با نام محصول، SKU و سریال؛ تاریخ و ساعت ثبت، ورود قطعی، خروج و فروش (به وقت تهران)." action={manage?<Button onClick={onCreate}><PackagePlus className="h-4 w-4"/>واحد جدید</Button>:undefined}/>
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <TableSearch value={search} onChange={onSearchChange} placeholder="جستجو در تمام محصولات با نام، SKU، گارانتی یا سریال…"/>
        <p className="mt-2 text-xs text-slate-500">{searching?'در حال اعمال جستجو…':query.isLoading?'در حال جستجو…':`${numberFa(query.data?.total||0)} واحد یافت شد؛ هر صفحه ۴۰ ردیف.`}</p>
      </div>
      {query.isLoading?<LoadingState/>:query.isError?<ErrorState error={query.error}/>:
        <div className="overflow-x-auto"><table className="w-full min-w-[1680px] text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>
            {['شناسه QR / سریال سازنده','محصول و تنوع','بهای تولید ثبت‌شده','QC / وضعیت','انبار و قفس','تاریخ و ساعت ثبت واحد','ورود قطعی به انبار','خروج از انبار','فروش','عملیات'].map(h=><th key={h} className="px-4 py-3 text-right">{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {query.data?.items.map((r:ProductItem)=><tr key={r.id} className="hover:bg-slate-50/60">
              <td className="px-4 py-4"><p className="font-bold" dir="ltr">{r.warranty_serial||'بدون شناسه QR کالا'}</p><p className="mt-1 text-xs text-slate-500" dir="ltr">{r.serial_number||`شناسه واحد: ${r.id}`}</p></td>
              <td className="px-4 py-4 font-medium" dir="auto">{variantName(r.variant_id)}</td>
              <td className="px-4 py-4"><b className="text-[var(--dario-text)]">{r.unit_cost_snapshot == null ? '—' : moneyFa(r.unit_cost_snapshot)}</b>{r.unit_cost_breakdown?.length ? <span className="mt-1 block text-[10px] text-slate-500">{numberFa(r.unit_cost_breakdown.length)} ردیف هزینه</span> : null}</td>
              <td className="px-4 py-4"><div className="flex flex-col items-start gap-1.5"><Badge tone={r.qc_status==='passed'?'green':r.qc_status==='failed'?'red':'amber'}>{labels.qcStatus[r.qc_status]}</Badge><Badge tone={r.status==='in_stock'?'green':r.status==='reserved'?'blue':r.status==='damaged'||r.status==='lost'?'red':'slate'}>{labels.itemStatus[r.status]}</Badge></div></td>
              <td className="px-4 py-4 text-xs">{warehouseName(r.warehouse_id)}<br/><span className="text-slate-500">{locationName(r.location_id)}</span></td>
              <td className="px-4 py-4 text-xs whitespace-nowrap" dir="auto">{exactDateTimeFa(r.received_at || r.created_at)}</td>
              <td className="px-4 py-4 text-xs whitespace-nowrap" dir="auto">{exactDateTimeFa(r.warehouse_entered_at)}</td>
              <td className="px-4 py-4 text-xs whitespace-nowrap" dir="auto">{exactDateTimeFa(r.moved_out_at)}</td>
              <td className="px-4 py-4 text-xs whitespace-nowrap" dir="auto">{exactDateTimeFa(r.sold_at)}</td>
              <td className="px-4 py-4"><div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={()=>setHistoryItem(r)}><ClipboardList className="h-4 w-4"/>سوابق</Button>
                {manage&&<Button size="sm" variant="secondary" onClick={()=>onEdit(r)}><Pencil className="h-4 w-4"/>ویرایش</Button>}
              </div></td>
            </tr>)}
            {!query.data?.items.length&&<tr><td colSpan={10} className="py-12 text-center text-slate-400">{search?'واحدی با این مشخصات پیدا نشد.':'واحدی ثبت نشده است.'}</td></tr>}
          </tbody>
        </table></div>}
    </Card>
    <Modal open={!!historyItem} onClose={()=>setHistoryItem(null)} size="xl" title={`زمان‌بندی و سوابق ${historyItem?.warranty_serial||historyItem?.serial_number||''}`} description={historyItem?variantName(historyItem.variant_id):undefined}>
      {historyItem&&<div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {([
            ['ثبت واحد در سیستم',historyItem.created_at],
            ['دریافت اعلام‌شده',historyItem.received_at],
            ['آخرین بررسی کنترل کیفیت',historyItem.qc_checked_at],
            ['اولین ورود قطعی به موجودی',historyItem.warehouse_entered_at],
            ['آخرین خروج ثبت‌شده',historyItem.moved_out_at],
            ['فروش ثبت‌شده',historyItem.sold_at],
          ] as Array<[string,string|null|undefined]>).map(([title,datetime])=><div key={title} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">{title}</p><b className="mt-2 block text-sm" dir="auto">{exactDateTimeFa(datetime)}</b></div>)}
        </div>
        <section className="rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-black text-[var(--dario-text)]">بهای تمام‌شده ذخیره‌شده برای این واحد</h3><b className="text-lg text-[var(--dario-text)]">{historyItem.unit_cost_snapshot == null ? 'ثبت نشده' : moneyFa(historyItem.unit_cost_snapshot)}</b></div>
          <ProductionCostBreakdownSummary items={historyItem.unit_cost_breakdown} total={historyItem.unit_cost_snapshot} />
          <p className="mt-2 text-[10px] leading-5 text-[var(--dario-muted)]">این ریزهزینه‌ها نسخه ثابت زمان ثبت واحد فیزیکی هستند و با تغییر کاتالوگ بازنویسی نمی‌شوند.</p>
        </section>
        <div><h3 className="mb-3 font-black">گردش ثبت‌شده این واحد در کاردکس</h3>
          {history.isLoading?<LoadingState/>:history.isError?<ErrorState error={history.error}/>:
            !history.data?.length?<p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">تراکنشی در کاردکس این واحد ثبت نشده است.</p>:
            <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[640px] text-sm"><thead className="bg-slate-50"><tr>{['تاریخ عملیات','زمان ثبت در سیستم','عملیات','تعداد','قفس','شرح / مرجع'].map(h=><th key={h} className="p-3 text-right">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{history.data.map(m=><tr key={m.id}><td className="p-3 whitespace-nowrap" dir="auto">{exactDateTimeFa(m.event_at)}</td><td className="p-3 whitespace-nowrap text-xs text-slate-500" dir="auto">{exactDateTimeFa(m.created_at)}</td><td className="p-3">{labels.movementType[m.type]}</td><td className="p-3">{numberFa(m.quantity)}</td><td className="p-3 text-xs">{locationName(m.location_id)}</td><td className="p-3 text-xs">{m.reason||m.external_reference||m.reference_type||'—'}</td></tr>)}</tbody></table></div>}
          {history.data?.length===1000&&<p className="mt-2 text-xs text-amber-700">۱۰۰۰ رویداد آخر نمایش داده شده است.</p>}
        </div>
      </div>}
    </Modal>
  </>;
}

function MovementsSection({manage,query,variantName,locationName,itemSerial,onCreate}:{manage:boolean;query:any;variantName:(id:number)=>string;locationName:(id:number|null)=>string;itemSerial:(id:number|null)=>string;onCreate:()=>void}) {
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <Card><CardHeader title="کاردکس موجودی" description="تاریخچه حسابرسی است و عمداً ویرایش/حذف نمی‌شود." action={manage?<Button onClick={onCreate}><ArrowDownUp className="h-4 w-4"/>تراکنش دستی</Button>:undefined}/><div className="overflow-x-auto"><table className="w-full min-w-[1050px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">نوع</th><th className="px-5 py-3 text-right">کالا/مکان</th><th className="px-5 py-3 text-right">تعداد</th><th className="px-5 py-3 text-right">قبل → بعد</th><th className="px-5 py-3 text-right">مرجع</th><th className="px-5 py-3 text-right">تاریخ عملیات</th><th className="px-5 py-3 text-right">ثبت در سیستم</th></tr></thead><tbody className="divide-y divide-slate-100">{query.data?.items.map((r:any)=><tr key={r.id}><td className="px-5 py-4"><Badge tone={r.quantity<0?'red':r.quantity>0?'green':'slate'}>{labels.movementType[r.type as keyof typeof labels.movementType] || String(r.type)}</Badge></td><td className="px-5 py-4 text-xs"><b dir="auto">{variantName(r.variant_id)}</b>{r.item_id&&<><br/>سریال: <span dir="ltr">{r.item_serial||itemSerial(r.item_id)}</span></>}<br/><span className="text-slate-500">{locationName(r.location_id)}</span></td><td className={`px-5 py-4 font-black ${r.quantity<0?'text-rose-600':'text-emerald-600'}`}>{r.quantity>0?'+':''}{numberFa(r.quantity)}</td><td className="px-5 py-4">{numberFa(r.qty_before)} ← {numberFa(r.qty_after)}</td><td className="px-5 py-4 text-xs text-slate-500">{r.reference_type||'—'} {r.external_reference||''}<br/>{r.reason||''}</td><td className="px-5 py-4 text-xs text-slate-500">{dateTimeFa(r.event_at)}</td><td className="px-5 py-4 text-xs text-slate-400">{dateTimeFa(r.created_at)}</td></tr>)}{query.data?.items.length===0&&<tr><td colSpan={7} className="py-12 text-center text-slate-400">کاردکس خالی است.</td></tr>}</tbody></table></div></Card>;
}

function ReservationsSection({manage,query,variantName,locationName,itemSerial,onCreate,onRelease}:{manage:boolean;query:any;variantName:(id:number)=>string;locationName:(id:number)=>string;itemSerial:(id:number|null)=>string;onCreate:()=>void;onRelease:()=>void}) {
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <Card><CardHeader title="رزرو موجودی" description="رزرو فعال برای سفارش فروش یا یک مرجع داخلی نگه داشته می‌شود." action={manage?<div className="flex gap-2"><Button variant="secondary" onClick={onRelease}><RotateCcw className="h-4 w-4"/>آزادسازی</Button><Button onClick={onCreate}><BookmarkPlus className="h-4 w-4"/>رزرو جدید</Button></div>:undefined}/><div className="overflow-x-auto"><table className="w-full min-w-[950px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">کالا</th><th className="px-5 py-3 text-right">مکان</th><th className="px-5 py-3 text-right">تعداد</th><th className="px-5 py-3 text-right">مرجع</th><th className="px-5 py-3 text-right">وضعیت</th><th className="px-5 py-3 text-right">انقضا</th></tr></thead><tbody className="divide-y divide-slate-100">{query.data?.map((r:any)=><tr key={r.id}><td className="px-5 py-4 text-xs"><b dir="auto">{variantName(r.variant_id)}</b>{r.item_id&&<><br/>سریال: <span dir="ltr">{itemSerial(r.item_id)}</span></>}</td><td className="px-5 py-4 text-xs">{locationName(r.location_id)}</td><td className="px-5 py-4 font-black">{numberFa(r.quantity)}</td><td className="px-5 py-4 text-xs">{r.reference_type} · {r.reference_code||r.reference_id||'بدون کد مرجع'}</td><td className="px-5 py-4"><Badge tone={r.status==='active'?'blue':r.status==='released'?'slate':'green'}>{labels.reservationStatus[r.status as keyof typeof labels.reservationStatus] || String(r.status)}</Badge></td><td className="px-5 py-4 text-xs text-slate-500">{dateTimeFa(r.expires_at)}</td></tr>)}{query.data?.length===0&&<tr><td colSpan={7} className="py-12 text-center text-slate-400">رزروی وجود ندارد.</td></tr>}</tbody></table></div></Card>;
}

function DefaultsSection({manage,query,variantName,locationName,onCreate,onEdit}:{manage:boolean;query:any;variantName:(id:number)=>string;locationName:(id:number)=>string;onCreate:()=>void;onEdit:(r:ProductDefaultLocation)=>void}) {
  if(query.isLoading)return <LoadingState/>; if(query.isError)return <ErrorState error={query.error}/>;
  return <Card><CardHeader title="مکان‌های پیش‌فرض" description="اولویت چیدمان هر تنوع در قفس‌های انبار." action={manage?<Button onClick={onCreate}><MapPinned className="h-4 w-4"/>مکان پیش‌فرض</Button>:undefined}/><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 text-right">تنوع</th><th className="px-5 py-3 text-right">مکان</th><th className="px-5 py-3 text-right">اولویت</th><th className="px-5 py-3 text-right">اصلی</th><th className="px-5 py-3 text-right">عملیات</th></tr></thead><tbody className="divide-y divide-slate-100">{query.data?.map((r:ProductDefaultLocation)=><tr key={r.id}><td className="px-5 py-4 font-bold" dir="auto">{variantName(r.variant_id)}</td><td className="px-5 py-4">{locationName(r.location_id)}</td><td className="px-5 py-4">{numberFa(r.priority)}</td><td className="px-5 py-4">{r.is_primary?<Badge tone="green">اصلی</Badge>:'—'}</td><td className="px-5 py-4">{manage?<Button size="sm" variant="secondary" onClick={()=>onEdit(r)}><Pencil className="h-4 w-4"/>ویرایش</Button>:<span className="text-xs text-slate-400">فقط مشاهده</span>}</td></tr>)}</tbody></table></div></Card>;
}

function InventoryModals({modal,close,selectedItem,selectedDefault}:{modal:ModalKind;close:()=>void;selectedItem:ProductItem|null;selectedDefault:ProductDefaultLocation|null}) {
  const toast=useToast(); const client=useQueryClient(); const variants=useVariants(); const products=useProducts(); const warehouses=useWarehouses(); const locations=useAllLocations();
  const itemsQuery=useQuery({queryKey:['inventory','items'],queryFn:()=>inventoryApi.items()});
  const reservationsQuery=useQuery({queryKey:['inventory','reservations'],queryFn:inventoryApi.reservations});
  const [item,setItem]=useState<ProductItemPayload>({variant_id:0,serial_number:null,location_id:null,warehouse_id:null,received_at:null,warranty_type:null,warranty_months:null,warranty_provider:null});
  const [itemCount,setItemCount]=useState(1);
  const [itemCostItems,setItemCostItems]=useState<ProductionCostComponent[]>([]);
  const [itemCostOverride,setItemCostOverride]=useState(false);
  const [itemReceivedAt,setItemReceivedAt]=useState(()=>currentTehranDateTime());
  const [movementDateTime,setMovementDateTime]=useState(()=>currentTehranDateTime());
  const [movementDateValid,setMovementDateValid]=useState(true);
  const [itemDateValid,setItemDateValid]=useState(true);
  const [movement,setMovement]=useState<MovementPayload>({item_id:null,variant_id:0,location_id:null,type:'in',quantity:1,reference_type:'',reference_id:null,reason:''});
  const [reservation,setReservation]=useState<ReservationPayload>({item_id:null,variant_id:0,location_id:0,reference_type:'order',reference_id:null,reference_code:'',quantity:1,expires_at:null});
  const [def,setDef]=useState<DefaultLocationPayload>({variant_id:0,location_id:0,priority:1,is_primary:false});
  const [expiresLocal,setExpiresLocal]=useState('');
  const [releaseId,setReleaseId]=useState('');
  const [editItem,setEditItem]=useState({serial_number:null as string|null});
  const [editDef,setEditDef]=useState<DefaultLocationPayload>({variant_id:0,location_id:0,priority:1,is_primary:false});
  const [correction,setCorrection]=useState({source_product_id:0,source_variant_id:0,target_product_id:0,target_variant_id:0,reason:''});
  const [correctionSelected,setCorrectionSelected]=useState<number[]>([]);
  const [correctionSearch,setCorrectionSearch]=useState('');
  const [correctionConfirmed,setCorrectionConfirmed]=useState(false);

  const locationOptions=locations.data??[]; const variantOptions=variants.data??[]; const productOptions=products.data??[];
  const variantOptionLabel=(variantId:number)=>{const v=variantOptions.find(x=>x.id===variantId);if(!v)return `تنوع #${variantId}`;const product=products.data?.find(p=>p.id===v.product_id)?.name||'محصول';if(v.is_default)return product;const detail=v.resolved_attributes?.map(a=>a.value).join(' / ')||v.sku||'تنوع پایه';return `${product} · ${detail}`};
  const variantSearchOptions=variantOptions.map(v=>({value:v.id,label:variantOptionLabel(v.id),keywords:`${v.sku||''} ${v.resolved_attributes?.map(a=>`${a.attribute_name||''} ${a.value}`).join(' ')||''}`}));
  const selectedVariant=variantOptions.find(v=>v.id===item.variant_id);
  const selectedVariantRemote=useQuery({queryKey:['catalog','variant-lookup','inventory-item',item.variant_id],queryFn:()=>catalogApi.variantLookup(item.variant_id),enabled:modal==='item'&&item.variant_id>0});
  const productIdForWarranty=selectedVariant?.product_id??selectedVariantRemote.data?.product_id??0;
  const selectedProductRemote=useQuery({queryKey:['catalog','product-lookup','inventory-item',productIdForWarranty],queryFn:()=>catalogApi.product(productIdForWarranty),enabled:modal==='item'&&productIdForWarranty>0});
  const selectedProduct=selectedProductRemote.data??productOptions.find(p=>p.id===productIdForWarranty);
  const effectiveCatalogCostItems=selectedVariantRemote.data?.effective_production_cost_items
    ?? (selectedVariant?.production_cost_items != null ? selectedVariant.production_cost_items : selectedProduct?.production_cost_items)
    ?? [];
  const effectiveCatalogCostTotal=selectedVariantRemote.data?.effective_production_cost
    ?? (selectedVariant?.production_cost != null ? selectedVariant.production_cost : selectedProduct?.production_cost)
    ?? 0;
  const costSelectionKey=JSON.stringify([item.variant_id,effectiveCatalogCostItems,effectiveCatalogCostTotal]);
  const costLoading=item.variant_id>0&&(selectedVariantRemote.isLoading||selectedProductRemote.isLoading);
  const effectiveWarrantyType=item.warranty_type??selectedProduct?.default_warranty_type??'store';
  const effectiveWarrantyProvider=item.warranty_provider??selectedProduct?.default_warranty_provider??null;
  const effectiveWarrantyMonths=item.warranty_months??selectedProduct?.warranty_months??12;
  const productSearchOptions=productOptions.map(p=>({value:p.id,label:`${p.name}${p.sku?` · ${p.sku}`:''}`,keywords:`${p.name} ${p.sku||''}`}));
  const correctionItems=useQuery({queryKey:['inventory','product-identity-correction','eligible',correction.source_variant_id],queryFn:()=>inventoryApi.correctionEligibleItems(correction.source_variant_id),enabled:modal==='correction'&&correction.source_variant_id>0});
  useEffect(()=>{ if(modal==='editItem'&&selectedItem) setEditItem({serial_number:selectedItem.serial_number}); },[modal,selectedItem]);
  useEffect(()=>{ if(modal==='item'){setItem({variant_id:0,serial_number:null,location_id:null,warehouse_id:null,received_at:null,warranty_type:null,warranty_months:null,warranty_provider:null});setItemCount(1);setItemCostItems([]);setItemCostOverride(false);setItemReceivedAt(currentTehranDateTime());setItemDateValid(true);} if(modal==='movement'){setMovementDateTime(currentTehranDateTime());setMovementDateValid(true);} },[modal]);
  useEffect(()=>{ if(modal==='item'&&item.variant_id>0){setItemCostItems(toEditableProductionCostItems(effectiveCatalogCostItems));setItemCostOverride(false);} },[modal,costSelectionKey]);
  useEffect(()=>{ if(modal==='editDefault'&&selectedDefault) setEditDef({variant_id:selectedDefault.variant_id,location_id:selectedDefault.location_id,priority:selectedDefault.priority,is_primary:selectedDefault.is_primary}); },[modal,selectedDefault]);
  useEffect(()=>{if(modal==='correction'){setCorrection({source_product_id:0,source_variant_id:0,target_product_id:0,target_variant_id:0,reason:''});setCorrectionSelected([]);setCorrectionSearch('');setCorrectionConfirmed(false);}},[modal]);
  const invalidate=async()=>{await Promise.all([client.invalidateQueries({queryKey:['inventory']}),client.invalidateQueries({queryKey:['warehouses']})]);};
  const done=async(msg:string)=>{await invalidate();toast.success(msg);close();};
  const fail=(title:string)=>(e:unknown)=>toast.error(title,e instanceof Error?e.message:undefined);

  const createItem=useMutation({mutationFn:()=>{const overrideType=item.warranty_type??null;const costOverride=itemCostOverride?productionCostPayload(itemCostItems):undefined;const payload={...item,received_at:tehranDateTimeIso(itemReceivedAt.date,itemReceivedAt.time),warranty_type:overrideType,warranty_provider:overrideType==='company'?(item.warranty_provider??effectiveWarrantyProvider??'').trim():null,warranty_months:overrideType==='none'?null:(overrideType?item.warranty_months??effectiveWarrantyMonths:null),unit_cost_breakdown:costOverride};return itemCount===1&&item.serial_number?inventoryApi.createItem(payload).then(x=>[x]):inventoryApi.createItemsBatch({variant_id:item.variant_id,count:itemCount,location_id:item.location_id,warehouse_id:item.warehouse_id,received_at:payload.received_at,warranty_type:payload.warranty_type,warranty_provider:payload.warranty_provider,warranty_months:payload.warranty_months,unit_cost_breakdown:costOverride})},onSuccess:(rows)=>done(`${rows.length} واحد فیزیکی با شناسه QR اختصاصی و بهای تولید ثابت ساخته شد`),onError:fail('ثبت واحد ناموفق بود')});
  const updateItem=useMutation({mutationFn:()=>inventoryApi.updateItem(selectedItem!.id,editItem),onSuccess:()=>done('واحد فیزیکی ویرایش شد'),onError:fail('ویرایش واحد ناموفق بود')});
  const createMovement=useMutation({mutationFn:()=>inventoryApi.createMovement({...movement,event_at:tehranDateTimeIso(movementDateTime.date,movementDateTime.time)}),onSuccess:()=>done('تراکنش ثبت شد'),onError:fail('ثبت تراکنش ناموفق بود')});
  const createReservation=useMutation({mutationFn:()=>inventoryApi.reserve({...reservation,expires_at:toIsoOrNull(expiresLocal)}),onSuccess:()=>done('موجودی رزرو شد'),onError:fail('رزرو ناموفق بود')});
  const release=useMutation({mutationFn:()=>inventoryApi.releaseReservation(Number(releaseId)),onSuccess:()=>done('رزرو آزاد شد'),onError:fail('آزادسازی ناموفق بود')});
  const createDefault=useMutation({mutationFn:()=>inventoryApi.createDefaultLocation(def),onSuccess:()=>done('مکان پیش‌فرض ثبت شد'),onError:fail('ثبت مکان ناموفق بود')});
  const updateDefault=useMutation({mutationFn:()=>inventoryApi.updateDefaultLocation(selectedDefault!.id,{location_id:editDef.location_id,priority:editDef.priority,is_primary:editDef.is_primary}),onSuccess:()=>done('مکان پیش‌فرض ویرایش شد'),onError:fail('ویرایش مکان ناموفق بود')});
  const correctProduct=useMutation({mutationFn:()=>inventoryApi.correctProductIdentity({source_variant_id:correction.source_variant_id,target_variant_id:correction.target_variant_id,item_ids:correctionSelected,reason:correction.reason.trim()}),onSuccess:async(r)=>{await Promise.all([invalidate(),client.invalidateQueries({queryKey:['warranty']}),client.invalidateQueries({queryKey:['quality']})]);toast.success(`${r.item_count} واحد به محصول صحیح منتقل شد`,`کد پیگیری: ${r.correction_ref}`);close();},onError:fail('اصلاح محصول ناموفق بود')});

  const availableSerials=(variantId:number,locationId:number|null|undefined)=>itemsQuery.data?.filter(i=>i.variant_id===variantId&&(!locationId||i.location_id===locationId)&&['in_stock','returned'].includes(i.status))??[];
  const chooseItem=(id:number|null, target:'movement'|'reservation')=>{const i=itemsQuery.data?.find(x=>x.id===id); if(target==='movement')setMovement({...movement,item_id:id,variant_id:i?.variant_id||movement.variant_id,location_id:i?.location_id??movement.location_id}); else setReservation({...reservation,item_id:id,variant_id:i?.variant_id||reservation.variant_id,location_id:i?.location_id||reservation.location_id,quantity:id?1:reservation.quantity});};
  const setCorrectionProduct=(side:'source'|'target',productId:number)=>{
    if(side==='source'){
      const rows=variantOptions.filter(v=>v.product_id===productId&&v.is_active);
      const sourceVariantId=rows.length===1?rows[0].id:0;
      setCorrection(v=>({...v,source_product_id:productId,source_variant_id:sourceVariantId,target_variant_id:v.target_variant_id===sourceVariantId?0:v.target_variant_id}));
      setCorrectionSelected([]);
      return;
    }
    const rows=variantOptions.filter(v=>v.product_id===productId&&v.is_active&&v.id!==correction.source_variant_id);
    const targetVariantId=rows.length===1?rows[0].id:0;
    setCorrection(v=>({...v,target_product_id:productId,target_variant_id:targetVariantId}));
  };
  const eligibleCorrectionItems=correctionItems.data??[];
  const filteredCorrectionItems=eligibleCorrectionItems.filter(i=>{const q=correctionSearch.trim().toLowerCase();if(!q)return true;return `${i.warranty_serial||''} ${i.serial_number||''} ${i.id}`.toLowerCase().includes(q);});
  const toggleCorrectionItem=(id:number)=>setCorrectionSelected(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id]);

  return <>
    <Modal open={modal==='correction'} onClose={close} size="xl" title="اصلاح محصول/تنوع ثبت‌شده" description="برای واحدهایی که اشتباهی روی محصول یا تنوع دیگری ثبت شده‌اند. سوابق QC، شناسه QR، بهای واحد و گردش انبار حفظ می‌شوند؛ موجودی و هویت فعلی اصلاح می‌شود.">
      <form onSubmit={(e)=>{e.preventDefault();if(correctionSelected.length===0||!correctionConfirmed)return;correctProduct.mutate();}} className="space-y-5">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
          این عملیات برای اصلاح اشتباه ثبتی است، نه انتقال قفس. واحدهای انتخاب‌شده در همان محل انبار باقی می‌مانند اما از محصول مبدأ کم و به محصول مقصد اضافه می‌شوند. سوابق قبلی پاک یا بازنویسی نمی‌شوند.
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4 rounded-2xl border border-rose-100 bg-rose-50/50 p-4">
            <p className="text-sm font-black text-rose-800">محصول اشتباه</p>
            <Field label="محصول مبدأ" required><RemoteProductSelect value={correction.source_product_id} onChange={id=>setCorrectionProduct('source',id)}/></Field>
            <Field label="تنوع مبدأ" required><RemoteVariantSelect disabled={!correction.source_product_id} productId={correction.source_product_id} value={correction.source_variant_id} onChange={sourceVariantId=>{setCorrection(v=>({...v,source_variant_id:sourceVariantId,target_variant_id:v.target_variant_id===sourceVariantId?0:v.target_variant_id}));setCorrectionSelected([])}}/></Field>
          </div>
          <div className="space-y-4 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4">
            <p className="text-sm font-black text-emerald-800">محصول صحیح</p>
            <Field label="محصول مقصد" required><RemoteProductSelect disabled={!correction.source_product_id} value={correction.target_product_id} onChange={id=>setCorrectionProduct('target',id)}/></Field>
            <Field label="تنوع مقصد" required><RemoteVariantSelect disabled={!correction.target_product_id} productId={correction.target_product_id} value={correction.target_variant_id} onChange={id=>setCorrection(v=>({...v,target_variant_id:id}))}/></Field>
          </div>
        </div>

        {correction.source_variant_id>0&&<div className="rounded-2xl border border-slate-200">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div><p className="font-black text-slate-900">واحدهای قابل اصلاح</p><p className="mt-1 text-xs text-slate-500">فقط واحدهای موجود در انبار با QC تأییدشده نمایش داده می‌شوند.</p></div>
            <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="secondary" disabled={!filteredCorrectionItems.length} onClick={()=>setCorrectionSelected(Array.from(new Set([...correctionSelected,...filteredCorrectionItems.map(i=>i.id)])))}>انتخاب نتایج</Button><Button type="button" size="sm" variant="ghost" disabled={!correctionSelected.length} onClick={()=>setCorrectionSelected([])}>پاک کردن انتخاب</Button></div>
          </div>
          <div className="p-4">
            <Input placeholder="جستجو با شناسه QR کالا یا سریال..." dir="ltr" value={correctionSearch} onChange={(e)=>setCorrectionSearch(e.target.value)}/>
            <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>{numberFa(eligibleCorrectionItems.length)} واحد قابل اصلاح</span><span className="font-bold text-slate-800">{numberFa(correctionSelected.length)} انتخاب شده</span></div>
            {correctionItems.isLoading?<div className="py-8"><LoadingState/></div>:correctionItems.isError?<div className="py-6"><ErrorState error={correctionItems.error}/></div>:filteredCorrectionItems.length===0?<div className="py-8 text-center text-sm text-slate-400">واحد قابل اصلاحی برای این تنوع پیدا نشد.</div>:<div className="mt-3 grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">{filteredCorrectionItems.map(i=>{const selected=correctionSelected.includes(i.id);const loc=locationOptions.find(l=>l.id===i.location_id)?.path||`مکان #${i.location_id}`;return <button type="button" key={i.id} onClick={()=>toggleCorrectionItem(i.id)} className={`flex items-start gap-3 rounded-xl border p-3 text-right transition ${selected?'border-sky-400 bg-sky-50 ring-2 ring-sky-100':'border-slate-200 bg-white hover:border-slate-300'}`}><span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border text-xs font-black ${selected?'border-sky-500 bg-sky-500 text-white':'border-slate-300 bg-white text-transparent'}`}>✓</span><span className="min-w-0"><b className="block truncate text-sm text-slate-900" dir="ltr">{i.warranty_serial||i.serial_number||`ITEM-${i.id}`}</b><span className="mt-1 block truncate text-xs text-slate-500">{loc}</span>{i.serial_number&&i.warranty_serial&&<span className="mt-1 block truncate text-[11px] text-slate-400" dir="ltr">سریال داخلی: {i.serial_number}</span>}</span></button>})}</div>}
          </div>
        </div>}

        <Field label="دلیل اصلاح" required hint="مثلاً: محصول هنگام ورود به دلیل شباهت عنوان اشتباه انتخاب شده بود."><Textarea required minLength={3} maxLength={180} value={correction.reason} onChange={(e)=>setCorrection(v=>({...v,reason:e.target.value}))}/></Field>
        {correction.source_variant_id>0&&correction.target_variant_id>0&&<div className="rounded-2xl bg-slate-50 p-4 text-sm leading-7 text-slate-700"><b>نتیجه:</b> {numberFa(correctionSelected.length)} واحد از «{variantOptionLabel(correction.source_variant_id)}» به «{variantOptionLabel(correction.target_variant_id)}» تبدیل می‌شود. محل فعلی، شناسه QR کالا، QC و بهای ثبت‌شده هر واحد حفظ می‌شود؛ مدت گارانتی با محصول مقصد هماهنگ خواهد شد.</div>}
        <Switch checked={correctionConfirmed} onChange={setCorrectionConfirmed} label="تأیید می‌کنم محصول مبدأ و مقصد و واحدهای انتخاب‌شده را بررسی کرده‌ام."/>
        <Button type="submit" variant="danger" className="w-full" loading={correctProduct.isPending} disabled={!correction.source_variant_id||!correction.target_variant_id||correctionSelected.length===0||correction.reason.trim().length<3||!correctionConfirmed}>ثبت اصلاح محصول</Button>
      </form>
    </Modal>
    <Modal open={modal==='item'} onClose={close} title="ثبت واحد فیزیکی"><form onSubmit={(e)=>{e.preventDefault();createItem.mutate();}} className="space-y-4"><Field label="محصول / تنوع" required><RemoteVariantSelect value={item.variant_id} onChange={id=>{setItem(current=>({...current,variant_id:id,warranty_type:null,warranty_provider:null,warranty_months:null}));setItemCostOverride(false);setItemCostItems([]);}}/></Field><Field label="تعداد واحد" hint="برای هر واحد فیزیکی، شناسه QR مستقل ساخته می‌شود؛ نوع گارانتی انتخاب‌شده برای همه واحدهای این ثبت اعمال می‌شود."><Input type="number" min={1} max={500} value={itemCount} onChange={(e)=>{const count=Math.max(1,Math.min(500,Number(e.target.value)||1));setItemCount(count);if(count>1)setItem({...item,serial_number:null})}}/></Field>{itemCount===1&&<Field label="سریال سازنده / شناسه داخلی" hint="اختیاری؛ شناسه اختصاصی تولیدکننده را وارد کن."><Input dir="ltr" value={item.serial_number||''} onChange={(e)=>setItem({...item,serial_number:e.target.value||null})}/></Field>}
      {item.variant_id>0&&<section className="space-y-3 rounded-2xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-black text-[var(--dario-text)]">بهای تولید این واحد فیزیکی</p><p className="mt-1 text-[11px] leading-5 text-[var(--dario-muted)]">به‌صورت پیش‌فرض از کاتالوگ گرفته می‌شود و هنگام ثبت برای همیشه روی واحد ذخیره خواهد شد.</p></div><b className="text-lg font-black text-[var(--dario-text)]">{moneyFa(itemCostOverride?productionCostTotal(itemCostItems):effectiveCatalogCostTotal)}</b></div>
        {!itemCostOverride&&<ProductionCostBreakdownSummary items={effectiveCatalogCostItems} total={effectiveCatalogCostTotal}/>}
        <Switch checked={itemCostOverride} disabled={costLoading} onChange={enabled=>{setItemCostOverride(enabled);if(enabled)setItemCostItems(toEditableProductionCostItems(effectiveCatalogCostItems));}} label={costLoading?"در حال دریافت هزینه پیش‌فرض محصول…":"تغییر ریز هزینه فقط برای همین ثبت واحد فیزیکی"}/>
        {itemCostOverride&&<ProductionCostBreakdownEditor items={itemCostItems} onChange={setItemCostItems}/>}
        <p className="text-[10px] leading-5 text-[var(--dario-muted)]">تغییر بعدی هزینه در کاتالوگ روی این واحد یا سوابق قبلی اثر نمی‌گذارد. در ثبت چندتایی، همین بهای هر واحد برای تمام واحدهای این نوبت ذخیره می‌شود.</p>
      </section>}
      <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
        <div><p className="font-black text-slate-900">نوع گارانتی این واحد</p><p className="mt-1 text-xs leading-6 text-slate-500">این انتخاب برای واحدهای فیزیکی همین ثبت ذخیره می‌شود؛ QR و سریال رهگیری در هر سه حالت ساخته می‌شود.</p></div>
        <div className="grid gap-2 sm:grid-cols-3">
          {([{value:'store',title:'گارانتی فروشگاه',desc:'مسئولیت با فروشگاه'},{value:'company',title:'گارانتی شرکتی',desc:'مسئولیت با شرکت'},{value:'none',title:'بدون گارانتی',desc:'فقط شناسه و رهگیری کالا'}] as const).map(option=><button key={option.value} type="button" onClick={()=>setItem(current=>({...current,warranty_type:option.value,warranty_provider:option.value==='company'?(current.warranty_provider||(option.value===selectedProduct?.default_warranty_type?selectedProduct?.default_warranty_provider:'')||''):null,warranty_months:option.value==='none'?null:(current.warranty_months&&current.warranty_months>0?current.warranty_months:(selectedProduct?.warranty_months&&selectedProduct.warranty_months>0?selectedProduct.warranty_months:12))}))} className={`rounded-xl border p-3 text-right transition ${effectiveWarrantyType===option.value?'border-sky-500 bg-sky-50 ring-2 ring-sky-100':'border-slate-200 bg-white hover:border-slate-300'}`}><span className="block text-sm font-black text-slate-900">{option.title}</span><span className="mt-1 block text-xs text-slate-500">{option.desc}</span></button>)}
        </div>
        {effectiveWarrantyType==='company'&&<div className="grid gap-3 sm:grid-cols-2"><Field label="نام شرکت گارانتی‌کننده" required><Input required maxLength={150} value={effectiveWarrantyProvider||''} onChange={(e)=>setItem(current=>({...current,warranty_type:'company',warranty_provider:e.target.value}))} placeholder="مثلاً شرکت گارانتی‌کننده"/></Field><Field label="مدت گارانتی شرکتی (ماه)" required><Input required type="number" min={1} max={120} value={effectiveWarrantyMonths||12} onChange={(e)=>setItem(current=>({...current,warranty_type:'company',warranty_months:Number(e.target.value)}))}/></Field></div>}
        {effectiveWarrantyType==='store'&&<div className="space-y-2 rounded-xl bg-emerald-50 p-3"><Field label="مدت گارانتی فروشگاه (ماه)" required><Input required type="number" min={1} max={120} value={effectiveWarrantyMonths||12} onChange={(e)=>setItem(current=>({...current,warranty_type:'store',warranty_months:Number(e.target.value)}))}/></Field><p className="text-xs leading-6 text-emerald-800">مدت اولیه از کاتالوگ محصول آمده است؛ می‌توانی برای همین سری ورودی تغییرش بدهی. چرخه فعال‌سازی فروشگاهی فعلی حفظ می‌شود.</p></div>}
        {effectiveWarrantyType==='none'&&<div className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">برای این کالا هیچ تعهد گارانتی ثبت نمی‌شود؛ اما شناسه QR، محل نگهداری و تاریخچه ورود، انتقال، فروش و مرجوعی همچنان فعال است.</div>}
      </div><PersianDateTimeField label="تاریخ واقعی ورود محصول به انبار" date={itemReceivedAt.date} time={itemReceivedAt.time} onDateChange={date=>setItemReceivedAt(v=>({...v,date}))} onTimeChange={time=>setItemReceivedAt(v=>({...v,time}))} onValidityChange={setItemDateValid}/><Field label="انبار"><Select value={item.warehouse_id??''} onChange={(e)=>setItem({...item,warehouse_id:nullableNumber(e.target.value),location_id:null})}><option value="">بدون انبار</option>{warehouses.data?.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field><Field label="قفس"><Select value={item.location_id??''} onChange={(e)=>setItem({...item,location_id:nullableNumber(e.target.value)})}><option value="">بدون قفس</option>{locationOptions.filter(l=>!item.warehouse_id||l.warehouse_id===item.warehouse_id).map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Button type="submit" className="w-full" loading={createItem.isPending} disabled={!itemDateValid}>ثبت</Button></form></Modal>
    <Modal open={modal==='editItem'} onClose={close} title={`ویرایش شناسه اختیاری ${selectedItem?.warranty_serial||''}`} description="وضعیت و محل کالا فقط از گردش‌های QC، انتقال و خروج تغییر می‌کنند تا موجودی و کاردکس ناسازگار نشوند."><form onSubmit={(e)=>{e.preventDefault();updateItem.mutate();}} className="space-y-4"><Field label="شناسه QR کالا"><Input dir="ltr" disabled value={selectedItem?.warranty_serial||''}/></Field><Field label="سریال داخلی" hint="اختیاری است و فقط برای شناسه داخلی شماست."><Input dir="ltr" maxLength={100} value={editItem.serial_number||''} onChange={(e)=>setEditItem({serial_number:e.target.value||null})}/></Field><div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600"><b>وضعیت فعلی:</b> {selectedItem?labels.itemStatus[selectedItem.status]:'—'}<br/><b>محل فعلی:</b> {selectedItem?`${warehouses.data?.find(w=>w.id===selectedItem.warehouse_id)?.name||'خارج از انبار'} / ${locationOptions.find(l=>l.id===selectedItem.location_id)?.path||'بدون قفس'}`:'—'}</div><Button type="submit" className="w-full" loading={updateItem.isPending}>ذخیره سریال داخلی</Button></form></Modal>
    <Modal open={modal==='movement'} onClose={close} title="تراکنش دستی کاردکس" description="برای خروج فروش/ضایعات از صفحه خروج انبار استفاده کنید."><form onSubmit={(e)=>{e.preventDefault();createMovement.mutate();}} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="محصول / تنوع" required><RemoteVariantSelect value={movement.variant_id} onChange={id=>setMovement({...movement,variant_id:id,item_id:null})}/></Field><Field label="مکان" required><Select required value={movement.location_id??''} onChange={(e)=>setMovement({...movement,location_id:nullableNumber(e.target.value),item_id:null})}><option value="">انتخاب</option>{locationOptions.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="نوع"><Select value={movement.type} onChange={(e)=>setMovement({...movement,type:e.target.value as StockMovementType})}>{Object.entries(labels.movementType).filter(([v])=>['in','adjust'].includes(v)).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></Field><Field label="تعداد"><Input type="number" required value={movement.quantity} onChange={(e)=>setMovement({...movement,quantity:Number(e.target.value)})}/></Field></div><PersianDateTimeField label={movement.type==='in'?'تاریخ واقعی ورود محصول به انبار':'تاریخ واقعی عملیات تعدیل موجودی'} date={movementDateTime.date} time={movementDateTime.time} onDateChange={date=>setMovementDateTime(v=>({...v,date}))} onTimeChange={time=>setMovementDateTime(v=>({...v,time}))} onValidityChange={setMovementDateValid}/><Field label="دلیل"><Textarea maxLength={255} value={movement.reason||''} onChange={(e)=>setMovement({...movement,reason:e.target.value||null})}/></Field><Button type="submit" className="w-full" loading={createMovement.isPending} disabled={!movementDateValid}>ثبت تراکنش</Button></form></Modal>
    <Modal open={modal==='reservation'} onClose={close} title="رزرو موجودی"><form onSubmit={(e)=>{e.preventDefault();createReservation.mutate();}} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="محصول / تنوع" required><RemoteVariantSelect value={reservation.variant_id} onChange={id=>setReservation({...reservation,variant_id:id,item_id:null})}/></Field><Field label="مکان" required><Select required value={reservation.location_id||''} onChange={(e)=>setReservation({...reservation,location_id:Number(e.target.value),item_id:null})}><option value="">انتخاب</option>{locationOptions.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="آیتم سریالی (اختیاری)"><RemoteInventoryItemSelect value={reservation.item_id} variantId={reservation.variant_id||undefined} locationId={reservation.location_id||undefined} disabled={!reservation.variant_id||!reservation.location_id} onChange={item=>setReservation(v=>({...v,item_id:item?.id??null,variant_id:item?.variant_id??v.variant_id,location_id:item?.location_id??v.location_id,quantity:item?1:v.quantity}))}/></Field><Field label="تعداد"><Input type="number" min="1" disabled={!!reservation.item_id} required value={reservation.quantity??1} onChange={(e)=>setReservation({...reservation,quantity:Number(e.target.value)})}/></Field><Field label="رزرو برای" required><Select required value={reservation.reference_type} onChange={(e)=>setReservation({...reservation,reference_type:e.target.value})}><option value="order">سفارش فروش</option><option value="other">سایر</option></Select></Field><Field label="کد یا شماره مرجع" hint="مثلاً شماره سفارش سایت، شماره سفارش دیجی‌کالا یا کد مرجع داخلی؛ عددی بودن اجباری نیست."><Input maxLength={100} value={reservation.reference_code||''} onChange={(e)=>setReservation({...reservation,reference_code:e.target.value||null,reference_id:null})}/></Field><Field label="انقضا"><Input type="datetime-local" value={expiresLocal} onChange={(e)=>setExpiresLocal(e.target.value)}/></Field></div><Button type="submit" className="w-full" loading={createReservation.isPending}>ثبت رزرو</Button></form></Modal>
    <Modal open={modal==='release'} onClose={close} title="آزادسازی رزرو"><form onSubmit={(e)=>{e.preventDefault();release.mutate();}} className="space-y-4"><Field label="رزرو فعال" required><Select required value={releaseId} onChange={(e)=>setReleaseId(e.target.value)}><option value="">انتخاب رزرو</option>{reservationsQuery.data?.filter(r=>r.status==='active').map(r=><option key={r.id} value={r.id}>{r.reference_type} {r.reference_code||r.reference_id||''} · {variantOptionLabel(r.variant_id)} · {r.item_id?(itemsQuery.data?.find(i=>i.id===r.item_id)?.warranty_serial||itemsQuery.data?.find(i=>i.id===r.item_id)?.serial_number||'واحد کالا'):`${r.quantity} عدد`}</option>)}</Select></Field><Button type="submit" className="w-full" loading={release.isPending}>آزادسازی</Button></form></Modal>
    <Modal open={modal==='default'} onClose={close} title="مکان پیش‌فرض"><form onSubmit={(e)=>{e.preventDefault();createDefault.mutate();}} className="space-y-4"><Field label="محصول / تنوع" required><RemoteVariantSelect value={def.variant_id} onChange={id=>setDef({...def,variant_id:id})}/></Field><Field label="مکان" required><Select required value={def.location_id||''} onChange={(e)=>setDef({...def,location_id:Number(e.target.value)})}><option value="">انتخاب</option>{locationOptions.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="اولویت"><Input type="number" min="1" value={def.priority??1} onChange={(e)=>setDef({...def,priority:Number(e.target.value)})}/></Field><Switch checked={def.is_primary??false} onChange={(v)=>setDef({...def,is_primary:v})} label="مکان اصلی"/><Button type="submit" className="w-full" loading={createDefault.isPending}>ثبت</Button></form></Modal>
    <Modal open={modal==='editDefault'} onClose={close} title="ویرایش مکان پیش‌فرض"><form onSubmit={(e)=>{e.preventDefault();updateDefault.mutate();}} className="space-y-4"><Field label="تنوع"><Input disabled value={editDef.variant_id?variantOptionLabel(editDef.variant_id):''}/></Field><Field label="مکان" required><Select required value={editDef.location_id||''} onChange={(e)=>setEditDef({...editDef,location_id:Number(e.target.value)})}><option value="">انتخاب</option>{locationOptions.map(l=><option key={l.id} value={l.id}>{l.path}</option>)}</Select></Field><Field label="اولویت"><Input type="number" min="1" value={editDef.priority??1} onChange={(e)=>setEditDef({...editDef,priority:Number(e.target.value)})}/></Field><Switch checked={editDef.is_primary??false} onChange={(v)=>setEditDef({...editDef,is_primary:v})} label="مکان اصلی"/><Button type="submit" className="w-full" loading={updateDefault.isPending}>ذخیره تغییرات</Button></form></Modal>
  </>;
}
