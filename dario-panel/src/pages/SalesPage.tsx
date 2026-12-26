import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, PackageCheck, Pencil, Plus, SlidersHorizontal, RotateCcw, ScanLine, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { adminApi } from '../api/admin';
import { inventoryApi } from '../api/inventory';
import { salesApi, type SalesHistoryFilters, type SalesFilterOptions } from '../api/sales';
import type { ProductItem, SalesInvoice } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { treasuryApi } from '../api/treasury';
import { QrCameraScanner } from '../components/feedback/QrCameraScanner';
import { useToast } from '../components/feedback/ToastProvider';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Textarea } from '../components/ui/Field';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import {RemoteSaleItemPicker} from '../components/ui/RemoteSaleItemPicker';
import {ServerPager} from '../components/ui/ServerPager';
import {TableSearch} from '../components/ui/TableSearch';
import {useDebouncedValue} from '../hooks/useDebouncedValue';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { ErrorState, LoadingState } from '../components/ui/States';
import { useAllLocations, useProducts, useVariants } from '../hooks/useReferenceData';
import { dateTimeFa, exactDateTimeFa, moneyFa, numberFa } from '../lib/format';
import { gregorianIsoToJalaliText as toJalaliDate, jalaliToGregorianIso as fromJalaliDate, tehranTodayIso } from '../lib/salesDates';


const todayLocal = tehranTodayIso;

const statusLabel: Record<string, string> = { draft: 'پیش‌نویس', confirmed: 'تأییدشده', shipped: 'ارسال‌شده', partially_returned: 'مرجوعی جزئی', returned: 'مرجوع کامل', cancelled: 'لغوشده' };
const statusClass: Record<string, string> = { draft: 'bg-slate-100 text-slate-700', confirmed: 'bg-sky-50 text-sky-700', shipped: 'bg-emerald-50 text-emerald-700', partially_returned: 'bg-amber-50 text-amber-800', returned: 'bg-violet-50 text-violet-700', cancelled: 'bg-rose-50 text-rose-700' };

export function SalesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const canInventory = can('inventory.view');
  const canCatalog = can('catalog.view');
  const canWarehouse = can('warehouse.view');
  const canCreate = can('sales.manage') && canInventory && canCatalog;

  const [recordView,setRecordView]=useState<'invoices'|'returns'>('invoices');
  const [invoiceSearch,setInvoiceSearch]=useState('');
  const [invoiceFilters,setInvoiceFilters]=useState<SalesHistoryFilters>({});
  const [invoiceOffset,setInvoiceOffset]=useState(0);
  const [returnSearch,setReturnSearch]=useState('');
  const [returnFilters,setReturnFilters]=useState<SalesHistoryFilters>({});
  const [returnOffset,setReturnOffset]=useState(0);
  const debouncedInvoiceSearch=useDebouncedValue(invoiceSearch.trim());
  const debouncedReturnSearch=useDebouncedValue(returnSearch.trim());
  const invoices=useQuery({
    queryKey:['sales','invoices','page',invoiceOffset,debouncedInvoiceSearch,invoiceFilters],
    queryFn:()=>salesApi.invoicesPage(invoiceOffset,30,debouncedInvoiceSearch,invoiceFilters),
    enabled:recordView==='invoices',
  });
  const returns=useQuery({
    queryKey:['sales','returns','page',returnOffset,debouncedReturnSearch,returnFilters],
    queryFn:()=>salesApi.returnsPage(returnOffset,30,debouncedReturnSearch,returnFilters),
    enabled:recordView==='returns',
  });
  useEffect(()=>{
    if (invoices.data && invoiceOffset >= invoices.data.total && invoiceOffset > 0)
      setInvoiceOffset(Math.max(0,Math.floor((invoices.data.total-1)/30)*30));
  },[invoices.data,invoiceOffset]);
  useEffect(()=>{
    if (returns.data && returnOffset >= returns.data.total && returnOffset > 0)
      setReturnOffset(Math.max(0,Math.floor((returns.data.total-1)/30)*30));
  },[returns.data,returnOffset]);
  const filterOptions=useQuery({queryKey:['sales','filter-options'],queryFn:salesApi.filterOptions,staleTime:60_000});
  const channels = useQuery({ queryKey: ['channels'], queryFn: adminApi.channels });
  const customers = useQuery({ queryKey: ['treasury','customers'], queryFn: treasuryApi.customers, enabled: can('treasury.view') });
  const [pickedItems,setPickedItems]=useState<Record<number,ProductItem>>({});
  const [pickedLabels,setPickedLabels]=useState<Record<number,string>>({});

  const variants = useVariants(canCatalog);
  const products = useProducts(canCatalog);
  const locations = useAllLocations(canWarehouse);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SalesInvoice | null>(null);
  const [invoiceDateFa, setInvoiceDateFa] = useState(toJalaliDate(todayLocal()));
  const [detailTarget, setDetailTarget] = useState<SalesInvoice | null>(null);
  const [returnTarget, setReturnTarget] = useState<SalesInvoice | null>(null);
  const [appendTarget, setAppendTarget] = useState<SalesInvoice | null>(null);
  const [appendItemId, setAppendItemId] = useState(0);
  const [appendPrice, setAppendPrice] = useState('');
  const [metadataTarget, setMetadataTarget] = useState<SalesInvoice | null>(null);
  const [reopenTarget, setReopenTarget] = useState<SalesInvoice | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [metadataReason, setMetadataReason] = useState('');
  const [metadataForm, setMetadataForm] = useState({ channel_id: 0, customer_id: 0, customer_name: '', customer_phone: '', external_reference: '', notes: '' });
  const [form, setForm] = useState({ channel_id: 0, customer_id: 0, customer_name: '', customer_phone: '', external_reference: '', invoice_date: todayLocal(), notes: '', item_ids: [] as number[], sale_prices: {} as Record<number,string>, scan: '' });
  const [ret, setRet] = useState({ reason: '', line_ids: [] as number[], locations: {} as Record<number, number> });
  const pickedIds=[...new Set(form.item_ids)].sort((a,b)=>a-b);
  const items=useQuery({queryKey:['inventory','sales-selected-items',pickedIds.join(',')],
    queryFn:()=>inventoryApi.itemsByIds(pickedIds),enabled:canInventory&&createOpen&&pickedIds.length>0});

  const productById = useMemo(() => new Map(products.data?.map((product) => [product.id, product]) || []), [products.data]);
  const variantById = useMemo(() => new Map(variants.data?.map((variant) => [variant.id, variant]) || []), [variants.data]);
  const itemById=useMemo(()=>new Map([...Object.values(pickedItems),...(items.data||[])].map(item=>[item.id,item])),[items.data,pickedItems]);
  const channelById = useMemo(() => new Map([...(filterOptions.data?.channels || []), ...(channels.data || [])].map((channel) => [channel.id, channel])), [channels.data, filterOptions.data]);
  const locationById = useMemo(() => new Map(locations.data?.map((location) => [location.id, location]) || []), [locations.data]);

  const priceQuotes = useQueries({
    queries: form.item_ids.map((itemId) => ({
      queryKey: ['sales', 'price-quote', form.channel_id, itemId],
      queryFn: () => salesApi.priceQuote(form.channel_id, itemId),
      enabled: Boolean(form.channel_id && itemId),
      staleTime: 30_000,
    })),
  });
  const quoteByItem = new Map(form.item_ids.map((itemId, index) => [itemId, priceQuotes[index]?.data]));


  const variantLabel = (variantId: number) => {
    const variant = variantById.get(variantId);
    if (!variant) return `تنوع #${variantId}`;
    const product = productById.get(variant.product_id);
    if (variant.is_default) return product?.name || `محصول #${variant.product_id}`;
    const attrs = (variant.resolved_attributes || []).map((attribute) => attribute.value).join(' / ');
    return `${product?.name || `محصول #${variant.product_id}`}${attrs ? ` · ${attrs}` : ''}${variant.sku ? ` · ${variant.sku}` : ''}`;
  };
  const itemLabel = (item: ProductItem) => `${pickedLabels[item.id]||variantLabel(item.variant_id)} · ${locationLabel(item.location_id!) } · ${item.warranty_serial || item.serial_number || `واحد #${item.id}`}`;
  const locationLabel = (id: number) => {
    const location = locationById.get(id);
    return location ? `${location.warehouse_name} · ${location.path || location.name || location.code}` : `مکان قبلی #${id}`;
  };

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['sales'] }),
      qc.invalidateQueries({ queryKey: ['inventory'] }),
      qc.invalidateQueries({ queryKey: ['warranty'] }),
      qc.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };
  const showError = (error: unknown) => toast.error('عملیات انجام نشد', error instanceof Error ? error.message : 'خطای نامشخص');

  const create = useMutation({
    mutationFn: () => salesApi.createInvoice({
      channel_id: form.channel_id,
      customer_id: form.customer_id||null,
      customer_name: form.customer_name.trim() || null,
      customer_phone: form.customer_phone.trim() || null,
      external_reference: form.external_reference.trim() || null,
      invoice_date: form.invoice_date,
      notes: form.notes.trim() || null,
      lines: form.item_ids.map((item_id) => ({ item_id, unit_sale_price: form.sale_prices[item_id]?.trim() ? Number(form.sale_prices[item_id]) : null })),
    }),
    onSuccess: async () => {
      toast.success('فاکتور ثبت شد', 'برای تأیید باید کاربر دیگری اقدام کند.');
      setCreateOpen(false);
      setEditTarget(null); setInvoiceDateFa(toJalaliDate(todayLocal()));
      setForm({ channel_id: 0, customer_id: 0, customer_name: '', customer_phone: '', external_reference: '', invoice_date: todayLocal(), notes: '', item_ids: [], sale_prices: {}, scan: '' });
      await refresh();
    },
    onError: showError,
  });

  const updateDraft = useMutation({
    mutationFn: () => {
      if (!editTarget) throw new Error('فاکتور برای ویرایش انتخاب نشده است.');
      return salesApi.updateInvoice(editTarget.id, {
        channel_id: form.channel_id, customer_id: form.customer_id || null,
        customer_name: form.customer_name.trim() || null,
        customer_phone: form.customer_phone.trim() || null,
        external_reference: form.external_reference.trim() || null,
        invoice_date: form.invoice_date, notes: form.notes.trim() || null,
        lines: form.item_ids.map((item_id) => ({ item_id, unit_sale_price: form.sale_prices[item_id]?.trim() ? Number(form.sale_prices[item_id]) : null })),
      });
    },
    onSuccess: async () => {
      toast.success('پیش‌نویس فاکتور ویرایش شد', 'رزروهای قبلی با اقلام جدید هماهنگ شدند.');
      setCreateOpen(false); setEditTarget(null); await refresh();
    },
    onError: showError,
  });

  function openEditDraft(invoice: SalesInvoice) {
    setEditTarget(invoice);
    setInvoiceDateFa(toJalaliDate(invoice.invoice_date));
    setForm({
      channel_id: invoice.channel_id, customer_id: invoice.customer_id || 0,
      customer_name: invoice.customer_name || '', customer_phone: invoice.customer_phone || '',
      external_reference: invoice.external_reference || '', invoice_date: invoice.invoice_date,
      notes: invoice.notes || '', item_ids: invoice.lines.map((line) => line.item_id),
      sale_prices: Object.fromEntries(invoice.lines.map((line) => [line.item_id, String(line.unit_sale_price)])),
      scan: '',
    });
    setCreateOpen(true);
  }

  const correctShippedMetadata = useMutation({
    mutationFn: () => {
      if (!metadataTarget) throw new Error('فاکتور برای اصلاح انتخاب نشده است.');
      return salesApi.correctShippedMetadata(metadataTarget.id, {
        channel_id: metadataForm.channel_id,
        customer_id: metadataForm.customer_id || null,
        customer_name: metadataForm.customer_name.trim() || null,
        customer_phone: metadataForm.customer_phone.trim() || null,
        external_reference: metadataForm.external_reference.trim() || null,
        notes: metadataForm.notes.trim() || null,
        reason: metadataReason.trim(),
      });
    },
    onSuccess: async (updated) => {
      toast.success('اطلاعات سفارش اصلاح شد', 'تاریخچه اصلاح ثبت شد؛ اقلام، موجودی و اسناد مالی ثابت ماندند و کارمزد تخمینی طبق پلتفرم جدید محاسبه شد.');
      setMetadataTarget(null);
      setMetadataReason('');
      if (detailTarget?.id === updated.id) setDetailTarget(updated);
      await refresh();
    },
    onError: showError,
  });

  function openEditShippedMetadata(invoice: SalesInvoice) {
    setDetailTarget(null);
    setMetadataTarget(invoice);
    setMetadataReason('');
    setMetadataForm({
      channel_id: invoice.channel_id,
      customer_id: invoice.customer_id || 0,
      customer_name: invoice.customer_name || '',
      customer_phone: invoice.customer_phone || '',
      external_reference: invoice.external_reference || '',
      notes: invoice.notes || '',
    });
  }

  function openEditDraft(invoice: SalesInvoice) {
    setEditTarget(invoice);
    setInvoiceDateFa(toJalaliDate(invoice.invoice_date));
    setForm({
      channel_id: invoice.channel_id, customer_id: invoice.customer_id || 0,
      customer_name: invoice.customer_name || '', customer_phone: invoice.customer_phone || '',
      external_reference: invoice.external_reference || '', invoice_date: invoice.invoice_date,
      notes: invoice.notes || '', item_ids: invoice.lines.map((line) => line.item_id),
      sale_prices: Object.fromEntries(invoice.lines.map((line) => [line.item_id, String(line.unit_sale_price)])),
      scan: '',
    });
    setCreateOpen(true);
  }

  const action = useMutation({
    mutationFn: async ({ kind, id }: { kind: 'confirm' | 'ship' | 'cancel'; id: number }) => kind === 'confirm' ? salesApi.confirm(id) : kind === 'ship' ? salesApi.ship(id) : salesApi.cancel(id),
    onSuccess: async (updatedInvoice, value) => {
      toast.success(value.kind === 'confirm' ? 'فاکتور تأیید شد' : value.kind === 'ship' ? 'فاکتور از انبار ارسال شد' : 'فاکتور لغو شد');
      if (detailTarget?.id === updatedInvoice.id) setDetailTarget(updatedInvoice);
      await refresh();
    },
    onError: showError,
  });

  const reopenCancelled = useMutation({
    mutationFn: () => {
      if (!reopenTarget) throw new Error('فاکتور لغوشده انتخاب نشده است.');
      if (reopenReason.trim().length < 8) throw new Error('علت بازگردانی باید حداقل ۸ نویسه داشته باشد.');
      return salesApi.reopenCancelled(reopenTarget.id, reopenReason.trim());
    },
    onSuccess: async (updated) => {
      toast.success('فاکتور به پیش‌نویس بازگردانده شد', 'رزرو تازه برای تمام اقلام موجود ثبت شد؛ اکنون می‌توانید فاکتور را ویرایش و دوباره تأیید کنید.');
      setReopenTarget(null);
      setReopenReason('');
      if (detailTarget?.id === updated.id) setDetailTarget(updated);
      await refresh();
    },
    onError: showError,
  });

  const appendItemMut = useMutation({
    mutationFn: () => {
      if (!appendTarget || !appendItemId) throw new Error('فاکتور و کالای جدید را انتخاب کن.');
      return salesApi.appendItem(appendTarget.id, { item_id: appendItemId, unit_sale_price: appendPrice.trim() ? Number(appendPrice) : null, reason: 'افزودن کالای جامانده به فاکتور ارسال‌شده' });
    },
    onSuccess: async (updated) => {
      toast.success('کالا به فاکتور ارسال‌شده اضافه شد', 'موجودی فقط برای کالای جدید کسر و سند فروش و بهای تمام‌شده ثبت شد.');
      setAppendTarget(null); setAppendItemId(0); setAppendPrice('');
      if (detailTarget?.id === updated.id) setDetailTarget(updated);
      await refresh();
    },
    onError: showError,
  });

  const returnMut = useMutation({
    mutationFn: () => {
      if (!returnTarget) throw new Error('فاکتور مرجوعی مشخص نیست.');
      const lines = ret.line_ids.map((invoice_line_id) => {
        const original = returnTarget.lines.find((line) => line.id === invoice_line_id);
        const location_id = ret.locations[invoice_line_id] || original?.location_id || 0;
        if (!location_id) throw new Error('مکان برگشت یکی از اقلام مشخص نشده است.');
        return { invoice_line_id, location_id };
      });
      return salesApi.createReturn(returnTarget.id, { reason: ret.reason.trim() || null, lines });
    },
    onSuccess: async () => {
      toast.success('برگشت از فروش ثبت شد', 'موجودی، درآمد، بهای تمام‌شده و وضعیت گارانتی همگام شدند.');
      setReturnTarget(null);
      setRet({ reason: '', line_ids: [], locations: {} });
      await refresh();
    },
    onError: showError,
  });

  async function addScan(raw: string) {
    if (!canInventory) return;
    try {
      const item = await inventoryApi.scanItem(raw);
      if (item.status !== 'in_stock' || !item.location_id) {
        toast.error('کالا قابل فروش نیست', 'این QR در موجودی قابل فروش قرار ندارد.');
        return;
      }
      setPickedItems(current=>({...current,[item.id]:item}));
      setForm((current) => ({ ...current, scan: '', item_ids: current.item_ids.includes(item.id) ? current.item_ids : [...current.item_ids, item.id] }));
      toast.success('کالا اضافه شد', itemLabel(item));
    } catch (error) {
      showError(error);
    }
  }

  function openReturn(invoice: SalesInvoice) {
    setReturnTarget(invoice);
    setRet({
      reason: '',
      line_ids: [],
      locations: Object.fromEntries(invoice.lines.map((line) => [line.id, line.location_id])),
    });
  }

  const invoicePending = invoices.isPending || invoiceSearch.trim() !== debouncedInvoiceSearch;
  const returnPending = returns.isPending || returnSearch.trim() !== debouncedReturnSearch;
  return <div className="space-y-6">
    <PageHeader
      title="فروش و مرجوعی"
      description="فاکتور فروش به واحد فیزیکی، پلتفرم، QR/گارانتی و Snapshot بهای تمام‌شده متصل است. ثبت، تأیید و ارسال از انبار از هم تفکیک شده‌اند."
      action={can('sales.manage') ? <Button disabled={!canCreate} onClick={() => { setEditTarget(null); setInvoiceDateFa(toJalaliDate(todayLocal())); setForm({ channel_id: 0, customer_id: 0, customer_name: '', customer_phone: '', external_reference: '', invoice_date: todayLocal(), notes: '', item_ids: [], sale_prices: {}, scan: '' }); setCreateOpen(true); }} title={!canCreate ? 'برای انتخاب واحد کالا، دسترسی catalog.view و inventory.view نیز لازم است.' : undefined}><Plus className="h-4 w-4" />فاکتور جدید</Button> : undefined}
    />

    {can('sales.manage') && !canCreate && <Card className="p-4"><div className="flex gap-3 rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-900"><AlertTriangle className="mt-1 h-5 w-5 shrink-0" /><p>برای ساخت فاکتور در رابط کاربری، نقش شما علاوه بر <span dir="ltr" className="font-mono text-xs">sales.manage</span> باید امکان مشاهده کاتالوگ و موجودی را داشته باشد. فاکتورهای موجود همچنان قابل مشاهده‌اند.</p></div></Card>}

    <div className="flex flex-wrap gap-2" role="tablist" aria-label="سوابق فروش و مرجوعی">
      <Button type="button" role="tab" aria-selected={recordView === 'invoices'} variant={recordView === 'invoices' ? 'primary' : 'secondary'} onClick={() => setRecordView('invoices')}>فاکتورهای فروش</Button>
      <Button type="button" role="tab" aria-selected={recordView === 'returns'} variant={recordView === 'returns' ? 'primary' : 'secondary'} onClick={() => setRecordView('returns')}>سوابق مرجوعی</Button>
    </div>

    {recordView === 'invoices' && <Card className="overflow-visible"><CardHeader title="فاکتورهای فروش" description="جستجو و فیلتر روی تمام فاکتورها اعمال می‌شود، حتی سوابق قدیمی." />
      <HistoryFiltersPanel key="invoice-filters" view="invoices" applied={invoiceFilters}
        search={invoiceSearch} onSearch={value=>{setInvoiceSearch(value.slice(0,150));setInvoiceOffset(0)}}
        onApply={filters=>{setInvoiceFilters(filters);setInvoiceOffset(0)}}
        onClear={()=>{setInvoiceFilters({});setInvoiceSearch('');setInvoiceOffset(0)}}
        options={filterOptions.data} loadingOptions={filterOptions.isPending} optionsError={filterOptions.isError}
        retryOptions={()=>void filterOptions.refetch()} />
      {invoicePending ? <LoadingState label="در حال دریافت نتایج فروش…" /> : invoices.isError ?
        <ErrorState error={invoices.error} onRetry={()=>invoices.refetch()} /> : <>
      <div className="grid gap-3 border-t border-slate-100 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="تعداد فاکتورهای مطابق فیلتر" value={numberFa(invoices.data?.total)} />
        <Metric title="فاکتورهای باز" value={numberFa(invoices.data?.summary?.open_count)} />
        <Metric title="ارسال‌شده (شامل مرجوعی)" value={numberFa(invoices.data?.summary?.shipped_count)} />
        <Metric title="جمع مبلغ فاکتورهای مطابق فیلتر" value={moneyFa(invoices.data?.summary?.total_amount)} />
      </div>
      <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-slate-50 text-slate-500"><tr><Th>شماره</Th><Th>پلتفرم</Th><Th>مشتری</Th><Th>اقلام</Th><Th>مبلغ</Th><Th>کارمزد تخمینی</Th><Th>وضعیت</Th><Th>تاریخ</Th><Th>عملیات</Th></tr></thead><tbody className="divide-y divide-slate-100">{(invoices.data?.items || []).map((invoice) => <tr key={invoice.id}><Td className="font-black">{invoice.number}</Td><Td>{channelById.get(invoice.channel_id)?.name || `#${invoice.channel_id}`}</Td><Td>{invoice.customer_name || '—'}<div className="text-xs text-slate-400">{invoice.customer_phone || ''}</div>{invoice.external_reference && <div className="text-xs text-slate-500" dir="ltr">{invoice.external_reference}</div>}</Td><Td>{invoice.lines.length}</Td><Td>{moneyFa(invoice.total_amount)}</Td><Td>{invoice.lines.some((line) => line.estimated_fee_amount == null) ? <span title="برای یک یا چند قلم تعرفه تعریف نشده است" className="text-amber-700">تعرفه ناقص</span> : moneyFa(invoice.lines.reduce((sum, line) => sum + Number(line.estimated_fee_amount || 0), 0))}</Td><Td><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass[invoice.status] || 'bg-slate-100'}`}>{statusLabel[invoice.status] || invoice.status}</span></Td><Td>{invoice.invoice_date ? toJalaliDate(invoice.invoice_date) : dateTimeFa(invoice.created_at)}</Td><Td><div className="flex flex-wrap gap-1.5"><Button size="sm" variant="secondary" onClick={() => setDetailTarget(invoice)}>جزئیات</Button>{invoice.status === 'shipped' && can('sales.ship') && canInventory && canCatalog && <Button size="sm" variant="secondary" onClick={() => { setAppendTarget(invoice); setAppendItemId(0); setAppendPrice(''); }}>+ افزودن محصول</Button>}{invoice.status === 'draft' && can('sales.manage') && <Button size="sm" variant="ghost" onClick={() => openEditDraft(invoice)}>ویرایش</Button>}{['shipped', 'partially_returned', 'returned', 'cancelled'].includes(invoice.status) && can('sales.manage') && <Button size="sm" variant="ghost" onClick={() => openEditShippedMetadata(invoice)}><Pencil className="h-3.5 w-3.5"/>اصلاح اطلاعات</Button>}{invoice.status === 'draft' && can('sales.manage') && <Button size="sm" variant="secondary" disabled={action.isPending} onClick={() => action.mutate({ kind: 'confirm', id: invoice.id })}><CheckCircle2 className="h-3.5 w-3.5" />تأیید</Button>}{invoice.status === 'confirmed' && can('sales.ship') && <Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ kind: 'ship', id: invoice.id })}><PackageCheck className="h-3.5 w-3.5" />ارسال</Button>}{invoice.status === 'cancelled' && can('sales.manage') && <Button size="sm" variant="secondary" onClick={() => { setReopenTarget(invoice); setReopenReason(''); }}>بازگردانی به پیش‌نویس</Button>}{['draft', 'confirmed'].includes(invoice.status) && can('sales.manage') && <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => action.mutate({ kind: 'cancel', id: invoice.id })}><XCircle className="h-3.5 w-3.5" />لغو</Button>}{['shipped', 'partially_returned'].includes(invoice.status) && can('sales.return') && <Button size="sm" variant="secondary" onClick={() => openReturn(invoice)}><RotateCcw className="h-3.5 w-3.5" />مرجوعی</Button>}</div></Td></tr>)}{!invoices.data?.items.length && <tr><td colSpan={9} className="p-8 text-center text-slate-400">هیچ فاکتوری مطابق جستجو و فیلترها پیدا نشد.</td></tr>}</tbody></table></div>
      <ServerPager offset={invoiceOffset} limit={30} total={invoices.data?.total||0} onChange={setInvoiceOffset}/>
      </>}
    </Card>}

    {recordView === 'returns' && <Card className="overflow-visible"><CardHeader title="سوابق مرجوعی" description="فیلتر بر اساس اطلاعات فاکتور اصلی و اقلامی که واقعاً مرجوع شده‌اند." />
      <HistoryFiltersPanel key="return-filters" view="returns" applied={returnFilters}
        search={returnSearch} onSearch={value=>{setReturnSearch(value.slice(0,150));setReturnOffset(0)}}
        onApply={filters=>{setReturnFilters(filters);setReturnOffset(0)}}
        onClear={()=>{setReturnFilters({});setReturnSearch('');setReturnOffset(0)}}
        options={filterOptions.data} loadingOptions={filterOptions.isPending} optionsError={filterOptions.isError}
        retryOptions={()=>void filterOptions.refetch()} />
      {returnPending ? <LoadingState label="در حال دریافت نتایج مرجوعی…" /> : returns.isError ?
        <ErrorState error={returns.error} onRetry={()=>returns.refetch()} /> : <>
      <div className="grid gap-3 border-t border-slate-100 p-4 sm:grid-cols-2">
        <Metric title="تعداد مرجوعی‌های مطابق فیلتر" value={numberFa(returns.data?.total)} />
        <Metric title="جمع مبلغ برگشت مطابق فیلتر" value={moneyFa(returns.data?.summary?.total_refund)} />
      </div>
      <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-slate-50 text-slate-500"><tr><Th>شماره مرجوعی</Th><Th>فاکتور اصلی</Th><Th>وضعیت فاکتور اصلی</Th><Th>پلتفرم</Th><Th>مشتری</Th><Th>تعداد اقلام</Th><Th>مبلغ برگشت</Th><Th>علت</Th><Th>تاریخ ثبت</Th></tr></thead>
        <tbody className="divide-y divide-slate-100">{(returns.data?.items || []).map((row) => <tr key={row.id}><Td className="font-black">{row.number}</Td><Td>{row.invoice_number || `#${row.invoice_id}`}</Td><Td><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass[row.invoice_status || ''] || 'bg-slate-100'}`}>{statusLabel[row.invoice_status || ''] || row.invoice_status || '—'}</span></Td><Td>{channelById.get(row.channel_id)?.name || `#${row.channel_id}`}</Td><Td>{row.customer_name || '—'}<div className="text-xs text-slate-400" dir="ltr">{row.customer_phone || ''}</div>{row.external_reference && <div className="text-xs text-slate-500" dir="ltr">{row.external_reference}</div>}</Td><Td>{row.lines?.length || 0}</Td><Td className="font-bold">{moneyFa(row.total_refund)}</Td><Td>{row.reason || '—'}</Td><Td>{exactDateTimeFa(row.created_at)}</Td></tr>)}{!returns.data?.items.length && <tr><td colSpan={9} className="p-8 text-center text-slate-400">هیچ مرجوعی مطابق جستجو و فیلترها پیدا نشد.</td></tr>}</tbody></table></div>
      <ServerPager offset={returnOffset} limit={30} total={returns.data?.total || 0} onChange={setReturnOffset}/>
      </>}
    </Card>}

    <Modal open={!!detailTarget} onClose={() => setDetailTarget(null)} title={detailTarget ? `جزئیات فاکتور ${detailTarget.number}` : 'جزئیات فاکتور'} size="xl">
      {detailTarget && <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">شماره فاکتور</p><p className="mt-1 font-black">{detailTarget.number}</p></div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">وضعیت</p><p className="mt-1"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass[detailTarget.status] || 'bg-slate-100'}`}>{statusLabel[detailTarget.status] || detailTarget.status}</span></p></div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">پلتفرم فروش</p><p className="mt-1 font-bold">{channelById.get(detailTarget.channel_id)?.name || `#${detailTarget.channel_id}`}</p></div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-500">تاریخ فروش</p><p className="mt-1 font-bold">{detailTarget.invoice_date ? toJalaliDate(detailTarget.invoice_date) : dateTimeFa(detailTarget.created_at)}</p></div>
        </div>

        <Card className="shadow-none"><CardHeader title="اطلاعات مشتری و سفارش" />
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
            <div><p className="text-xs text-slate-500">نام مشتری</p><p className="font-semibold">{detailTarget.customer_name || 'ثبت نشده'}</p></div>
            <div><p className="text-xs text-slate-500">تلفن مشتری</p><p className="font-semibold" dir="ltr">{detailTarget.customer_phone || 'ثبت نشده'}</p></div>
            <div><p className="text-xs text-slate-500">شماره سفارش پلتفرم</p><p className="font-semibold" dir="ltr">{detailTarget.external_reference || 'ثبت نشده'}</p></div>
            <div><p className="text-xs text-slate-500">شناسه ثبت‌کننده</p><p className="font-semibold">{detailTarget.created_by}</p></div>
            <div><p className="text-xs text-slate-500">شناسه تأییدکننده</p><p className="font-semibold">{detailTarget.confirmed_by ?? 'هنوز تأیید نشده'}</p></div>
            <div><p className="text-xs text-slate-500">شناسه ارسال‌کننده</p><p className="font-semibold">{detailTarget.shipped_by ?? 'هنوز ارسال نشده'}</p></div>
          </div>
        </Card>

        <Card className="shadow-none"><CardHeader title="اقلام فاکتور" description={`${detailTarget.lines.length} واحد کالا در این فاکتور ثبت شده است.`} />
          <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-slate-50 text-slate-500"><tr><Th>محصول و تنوع</Th><Th>شناسه کالا / QR</Th><Th>انبار و محل</Th><Th>تعداد</Th><Th>قیمت مبنا</Th><Th>قیمت فروش</Th><Th>بهای تمام‌شده</Th><Th>کارمزد تخمینی</Th><Th>جمع ردیف</Th></tr></thead>
            <tbody className="divide-y divide-slate-100">{detailTarget.lines.map((line) => {
              const item = itemById.get(line.item_id);
              const location = locationById.get(line.location_id);
              return <tr key={line.id}>
                <Td><div className="font-bold">{variantLabel(line.variant_id)}</div><div className="text-[11px] text-slate-400">شناسه تنوع: {line.variant_id}</div></Td>
                <Td><div className="font-mono text-xs">{item?.warranty_serial || item?.serial_number || `واحد #${line.item_id}`}</div><div className="text-[11px] text-slate-400">شناسه واحد: {line.item_id}</div><div className="text-[11px] text-slate-400">شناسه گارانتی: {line.warranty_id ?? '—'}</div></Td>
                <Td><div className="font-semibold">{location?.warehouse_name || 'انبار نامشخص'}</div><div className="text-xs text-slate-500">{location?.path || location?.name || location?.code || `مکان #${line.location_id}`}</div></Td>
                <Td>{line.quantity}</Td>
                <Td>{moneyFa(line.unit_list_price)}</Td>
                <Td className="font-bold">{moneyFa(line.unit_sale_price)}</Td>
                <Td>{line.unit_cost_snapshot == null ? 'هنوز ثبت نشده' : moneyFa(line.unit_cost_snapshot)}</Td>
                <Td>{line.estimated_fee_amount == null ? <span className="text-amber-700">تعرفه ندارد</span> : moneyFa(line.estimated_fee_amount)}</Td>
                <Td className="font-bold">{moneyFa(line.line_total)}</Td>
              </tr>;
            })}</tbody>
          </table></div>
          <div className="grid gap-3 border-t border-slate-100 bg-slate-50 p-4 sm:grid-cols-3">
            <div><p className="text-xs text-slate-500">جمع کل فاکتور</p><p className="text-lg font-black">{moneyFa(detailTarget.total_amount)}</p></div>
            <div><p className="text-xs text-slate-500">مجموع کارمزد تخمینی</p><p className="font-bold">{detailTarget.lines.some((line) => line.estimated_fee_amount == null) ? 'ناقص' : moneyFa(detailTarget.lines.reduce((sum, line) => sum + Number(line.estimated_fee_amount || 0), 0))}</p></div>
            <div><p className="text-xs text-slate-500">تعداد واحد</p><p className="font-bold">{detailTarget.lines.reduce((sum, line) => sum + line.quantity, 0)}</p></div>
          </div>
        </Card>

        <Card className="shadow-none"><CardHeader title="سوابق گردش فاکتور" />
          <div className="grid gap-3 p-4 sm:grid-cols-3 text-sm">
            <div><p className="text-xs text-slate-500">زمان ثبت در سیستم</p><p className="font-semibold">{dateTimeFa(detailTarget.created_at)}</p></div>
            <div><p className="text-xs text-slate-500">زمان تأیید</p><p className="font-semibold">{detailTarget.confirmed_at ? dateTimeFa(detailTarget.confirmed_at) : '—'}</p></div>
            <div><p className="text-xs text-slate-500">زمان ارسال از انبار</p><p className="font-semibold">{detailTarget.shipped_at ? dateTimeFa(detailTarget.shipped_at) : '—'}</p></div>
          </div>
          {detailTarget.notes && <div className="border-t border-slate-100 p-4 text-sm"><p className="mb-1 text-xs text-slate-500">یادداشت</p><p className="whitespace-pre-wrap">{detailTarget.notes}</p></div>}
        </Card>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
          {detailTarget.status === 'draft' && can('sales.manage') && <Button variant="secondary" onClick={() => { const invoice = detailTarget; setDetailTarget(null); openEditDraft(invoice); }}>ویرایش پیش‌نویس</Button>}
          {['shipped', 'partially_returned', 'returned', 'cancelled'].includes(detailTarget.status) && can('sales.manage') && <Button variant="secondary" onClick={() => openEditShippedMetadata(detailTarget)}><Pencil className="h-4 w-4"/>اصلاح اطلاعات سفارش</Button>}
          {detailTarget.status === 'cancelled' && can('sales.manage') && <Button variant="secondary" onClick={() => { setReopenTarget(detailTarget); setReopenReason(''); }}>بازگردانی به پیش‌نویس</Button>}
          {detailTarget.status === 'draft' && can('sales.manage') && <Button disabled={action.isPending} onClick={() => action.mutate({ kind: 'confirm', id: detailTarget.id })}><CheckCircle2 className="h-4 w-4" />تأیید فاکتور</Button>}
          {detailTarget.status === 'confirmed' && can('sales.ship') && <Button disabled={action.isPending} onClick={() => action.mutate({ kind: 'ship', id: detailTarget.id })}><PackageCheck className="h-4 w-4" />ارسال از انبار</Button>}
          {['draft', 'confirmed'].includes(detailTarget.status) && can('sales.manage') && <Button variant="ghost" disabled={action.isPending} onClick={() => action.mutate({ kind: 'cancel', id: detailTarget.id })}><XCircle className="h-4 w-4" />لغو فاکتور</Button>}
          {detailTarget.status === 'shipped' && can('sales.ship') && canInventory && canCatalog && <Button variant="secondary" onClick={() => { setAppendTarget(detailTarget); setAppendItemId(0); setAppendPrice(''); }}><Plus className="h-4 w-4"/>افزودن محصول جاافتاده</Button>}
          {['shipped', 'partially_returned'].includes(detailTarget.status) && can('sales.return') && <Button variant="secondary" onClick={() => { const invoice = detailTarget; setDetailTarget(null); openReturn(invoice); }}><RotateCcw className="h-4 w-4" />ثبت مرجوعی</Button>}
          <Button variant="ghost" onClick={() => setDetailTarget(null)}>بستن</Button>
        </div>
      </div>}
    </Modal>

    <Modal open={!!appendTarget} onClose={() => { if (!appendItemMut.isPending) { setAppendTarget(null); setAppendItemId(0); setAppendPrice(''); } }} title="افزودن محصول به فاکتور ارسال‌شده" description={appendTarget ? `فاکتور ${appendTarget.number} · سفارش ${appendTarget.external_reference || 'بدون کد پلتفرم'}` : ''} size="lg">
      {appendTarget && <form onSubmit={(event: FormEvent) => { event.preventDefault(); appendItemMut.mutate(); }} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">فقط کالای جامانده را انتخاب کن. اقلام قبلی دوباره ارسال یا از موجودی کسر نمی‌شوند. این عملیات یک خروج انبار و سند فروش جداگانه برای کالای افزوده‌شده ثبت می‌کند، اما شماره فاکتور و کد سفارش پلتفرم ثابت می‌مانند.</div>
        <Field label="کالای جامانده از موجودی آزاد" required><RemoteSaleItemPicker exclude={appendTarget.lines.map(line=>line.item_id)} onSelect={(item,label)=>{setPickedItems(v=>({...v,[item.id]:item}));setPickedLabels(v=>({...v,[item.id]:label}));setAppendItemId(item.id);setAppendPrice('')}} />
        {appendItemId>0&&<p className="mt-2 text-xs text-emerald-700">واحد انتخاب‌شده: {pickedLabels[appendItemId]||`#${appendItemId}`} · {pickedItems[appendItemId]?.warranty_serial||pickedItems[appendItemId]?.serial_number||''}</p>}</Field>
        {appendItemId > 0 && <Field label="قیمت فروش (اختیاری)"><Input type="number" min="0" step="0.01" value={appendPrice} onChange={(event) => setAppendPrice(event.target.value)} placeholder="خالی بگذار تا قیمت کانال استفاده شود" /><span className="text-xs text-slate-500">قیمت دستی فقط برای همین قلم افزوده‌شده اعمال می‌شود.</span></Field>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAppendTarget(null)} disabled={appendItemMut.isPending}>انصراف</Button><Button disabled={!appendItemId || appendItemMut.isPending} loading={appendItemMut.isPending}><Plus className="h-4 w-4"/>ثبت و کسر موجودی کالای جدید</Button></div>
      </form>}
    </Modal>

    <Modal open={!!metadataTarget} onClose={() => { if (!correctShippedMetadata.isPending) setMetadataTarget(null); }} title={metadataTarget ? `اصلاح اطلاعات فاکتور ${metadataTarget.number}` : 'اصلاح اطلاعات سفارش'} size="lg">
      {metadataTarget && <form onSubmit={(event: FormEvent) => { event.preventDefault(); if (!metadataReason.trim() || metadataReason.trim().length < 5) { toast.error('دلیل اصلاح لازم است', 'حداقل ۵ نویسه برای توضیح علت اصلاح وارد کن.'); return; } correctShippedMetadata.mutate(); }} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">
          این فرم اطلاعات سفارش ارسال‌شده را اصلاح می‌کند. شماره داخلی فاکتور، تاریخ فروش، اقلام، تعداد، قیمت‌ها، گردش انبار و اسناد حسابداری ثابت می‌مانند. اگر پلتفرم تغییر کند، طبقه‌بندی گزارش فروش و کارمزد تخمینی بر اساس تعرفه همان تاریخ دوباره محاسبه می‌شود؛ سند مالی ثبت‌شده بازنویسی نمی‌شود.
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="پلتفرم فروش" required><Select required value={metadataForm.channel_id || ''} onChange={(event) => setMetadataForm((current) => ({ ...current, channel_id: Number(event.target.value) }))}><option value="">انتخاب پلتفرم</option>{channels.data?.filter((channel) => channel.is_active || channel.id === metadataForm.channel_id).map((channel) => <option key={channel.id} value={channel.id}>{channel.name}{!channel.is_active ? ' (غیرفعال)' : ''}</option>)}</Select></Field>
          {can('treasury.view') && <Field label="مشتری دفتر مشتریان (اختیاری)"><Select value={metadataForm.customer_id || ''} onChange={(event) => { const id = Number(event.target.value); const customer = customers.data?.find((row) => row.id === id); setMetadataForm((current) => ({ ...current, customer_id: id, ...(customer ? { customer_name: customer.name, customer_phone: customer.phone || '' } : {}) })); }}><option value="">بدون اتصال به دفتر مشتریان</option>{customers.data?.map((customer) => <option key={customer.id} value={customer.id}>{customer.code} · {customer.name}</option>)}</Select></Field>}
          <Field label="شماره سفارش پلتفرم"><Input dir="ltr" value={metadataForm.external_reference} onChange={(event) => setMetadataForm((current) => ({ ...current, external_reference: event.target.value }))} placeholder="شماره سفارش در پلتفرم" /></Field>
          <Field label="نام مشتری"><Input value={metadataForm.customer_name} onChange={(event) => setMetadataForm((current) => ({ ...current, customer_name: event.target.value }))} /></Field>
          <Field label="تلفن مشتری"><Input dir="ltr" value={metadataForm.customer_phone} onChange={(event) => setMetadataForm((current) => ({ ...current, customer_phone: event.target.value }))} /></Field>
        </div>
        <Field label="یادداشت سفارش"><Textarea value={metadataForm.notes} onChange={(event) => setMetadataForm((current) => ({ ...current, notes: event.target.value }))} /></Field>
        <Field label="دلیل اصلاح (اجباری)"><Textarea required value={metadataReason} onChange={(event) => setMetadataReason(event.target.value)} placeholder="مثلاً شماره سفارش پلتفرم هنگام ثبت اشتباه وارد شده بود…" /></Field>
        <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="secondary" disabled={correctShippedMetadata.isPending} onClick={() => setMetadataTarget(null)}>انصراف</Button><Button loading={correctShippedMetadata.isPending} disabled={!metadataForm.channel_id || metadataReason.trim().length < 5}>ثبت اصلاح اطلاعات</Button></div>
      </form>}
    </Modal>

    <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={editTarget ? `ویرایش پیش‌نویس ${editTarget.number}` : "فاکتور فروش جدید"} size="xl"><form onSubmit={(event: FormEvent) => { event.preventDefault(); if (!fromJalaliDate(invoiceDateFa)) { toast.error('تاریخ نامعتبر', 'تاریخ شمسی را به شکل سال/ماه/روز وارد کن.'); return; } if (editTarget) updateDraft.mutate(); else create.mutate(); }} className="space-y-5">
      <div className="grid gap-3 md:grid-cols-2"><Field label="پلتفرم فروش" required><Select required value={form.channel_id || ''} onChange={(event) => setForm({ ...form, channel_id: Number(event.target.value) })}><option value="">انتخاب</option>{channels.data?.filter((channel) => channel.is_active).map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}</Select></Field><Field label="مشتری دفتر مشتریان (اختیاری)"><Select value={form.customer_id || ''} onChange={e=>setForm({...form,customer_id:Number(e.target.value)})}><option value="">ثبت نام فقط روی فاکتور</option>{customers.data?.map(c=><option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}</Select></Field><Field label="شماره سفارش پلتفرم"><Input value={form.external_reference} onChange={(event) => setForm({ ...form, external_reference: event.target.value })} /></Field><Field label="نام مشتری"><Input value={form.customer_name} onChange={(event) => setForm({ ...form, customer_name: event.target.value })} /></Field><Field label="تلفن مشتری"><Input value={form.customer_phone} onChange={(event) => setForm({ ...form, customer_phone: event.target.value })} /></Field><Field label="تاریخ فروش / سفارش (شمسی)" required><Input dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۰۸/۱۸" required value={invoiceDateFa} onChange={(event) => { const value = event.target.value; setInvoiceDateFa(value); const iso = fromJalaliDate(value); if (iso) setForm((current) => ({ ...current, invoice_date: iso })); }} /><span className="text-[11px] text-slate-500">تاریخ را شمسی وارد کن؛ پیش‌فرض امروز است. مثال: ۱۴۰۵/۰۸/۱۸</span>{invoiceDateFa && !fromJalaliDate(invoiceDateFa) && <span className="text-xs text-rose-600">تاریخ شمسی معتبر وارد کن (سال/ماه/روز).</span>}</Field></div>
      <Card className="shadow-none"><CardHeader title="افزودن کالا با QR" description="QR گارانتی/محصول را با دوربین موبایل اسکن کنید یا شناسه را دستی وارد کنید." /><div className="space-y-3 p-4"><QrCameraScanner onDetected={(value) => void addScan(value)} /><div className="flex gap-2"><Input value={form.scan} onChange={(event) => setForm({ ...form, scan: event.target.value })} placeholder="کد یا لینک QR" /><Button type="button" variant="secondary" disabled={!form.scan.trim()} onClick={() => void addScan(form.scan)}><ScanLine className="h-4 w-4" />افزودن</Button></div><Field label="یا انتخاب از موجودی"><RemoteSaleItemPicker exclude={form.item_ids} onSelect={(item,label)=>{setPickedItems(current=>({...current,[item.id]:item}));setPickedLabels(current=>({...current,[item.id]:label}));setForm(current=>({...current,item_ids:current.item_ids.includes(item.id)?current.item_ids:[...current.item_ids,item.id]}))}}/></Field></div></Card>
      <div className="space-y-2">{form.item_ids.map((id) => { const item = itemById.get(id); const location = item?.location_id ? locationById.get(item.location_id) : null; return <div key={id} className="rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="text-sm font-bold">{pickedLabels[id]|| (item?variantLabel(item.variant_id):`واحد #${id}`)}</div><div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-500"><span className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2 py-1 text-violet-800"><span className="font-bold">انبار:</span> {location?.warehouse_name || 'نامشخص'}</span><span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1"><span className="font-bold">مکان:</span> {location ? (location.path || location.name || location.code) : 'نامشخص'}</span><span>شناسه: {item?.warranty_serial || item?.serial_number || id}</span></div></div><Button type="button" size="sm" variant="ghost" onClick={() => setForm({ ...form, item_ids: form.item_ids.filter((value) => value !== id), sale_prices: Object.fromEntries(Object.entries(form.sale_prices).filter(([key]) => Number(key)!==id)) })}>حذف</Button></div><div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr]"><Field label="قیمت فروش دستی (اختیاری)"><div className="mb-1 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">قیمت فعلی کانال: <strong>{quoteByItem.get(id) ? moneyFa(quoteByItem.get(id)!.sale_price) : priceQuotes[form.item_ids.indexOf(id)]?.isLoading ? 'در حال دریافت…' : 'تعرفه ثبت نشده / دریافت نشد'}</strong></div><Input type="number" min="0" step="0.01" value={form.sale_prices[id] ?? ''} placeholder="قیمت جدید را در صورت مغایرت وارد کن" onChange={(event) => setForm({ ...form, sale_prices: { ...form.sale_prices, [id]: event.target.value } })} /><span className="text-[11px] text-slate-500">اگر قیمت واقعی با قیمت فعلی کانال فرق دارد، مبلغ نهایی هر واحد را اینجا وارد کن.</span></Field><div className="self-end rounded-lg bg-slate-50 p-3 text-xs leading-6 text-slate-600">قیمت پیش‌فرض از قیمت کانال فروش خوانده می‌شود. قیمت دستی فقط برای همین فاکتور ذخیره می‌شود و قیمت کاتالوگ را تغییر نمی‌دهد.</div></div></div>; })}{!form.item_ids.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">حداقل یک واحد فیزیکی اضافه کنید.</p>}</div>
      <Field label="یادداشت"><Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field><Button className="w-full" loading={create.isPending || updateDraft.isPending} disabled={!form.channel_id || !form.item_ids.length || !fromJalaliDate(invoiceDateFa)}>{editTarget ? 'ذخیره تغییرات پیش‌نویس' : 'ثبت پیش‌نویس فاکتور'}</Button>
    </form></Modal>

    <Modal open={!!returnTarget} onClose={() => setReturnTarget(null)} title="برگشت از فروش" description={returnTarget?.number} size="lg"><form onSubmit={(event: FormEvent) => { event.preventDefault(); returnMut.mutate(); }} className="space-y-4">
      <div className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">برای هر ردیف، مقصد مرجوعی به‌صورت پیش‌فرض همان مکان اصلی فروش است. اگر دسترسی انبار داشته باشید می‌توانید مقصد را تغییر دهید.</div>
      <div className="space-y-2"><p className="text-sm font-bold text-slate-700">ردیف‌های مرجوعی</p>{returnTarget?.lines.map((line) => {
        const selected = ret.line_ids.includes(line.id);
        return <div key={line.id} className={`rounded-xl border p-3 transition ${selected ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200'}`}>
          <label className="flex cursor-pointer items-start gap-3"><input className="mt-1" type="checkbox" checked={selected} onChange={(event) => setRet((current) => ({ ...current, line_ids: event.target.checked ? [...current.line_ids, line.id] : current.line_ids.filter((id) => id !== line.id) }))} /><span className="min-w-0 flex-1 text-sm"><b>{variantLabel(line.variant_id)}</b><span className="mr-2 text-slate-500">{moneyFa(line.line_total)}</span><span className="mt-1 block text-xs text-slate-400">مقصد فعلی: {locationLabel(ret.locations[line.id] || line.location_id)}</span></span></label>
          {selected && canWarehouse && <div className="mt-3"><Select value={ret.locations[line.id] || line.location_id} onChange={(event) => setRet((current) => ({ ...current, locations: { ...current.locations, [line.id]: Number(event.target.value) } }))}>{locations.data?.filter((location) => location.is_active && location.is_receivable).map((location) => <option key={location.id} value={location.id}>{location.warehouse_name} · {location.path || location.name || location.code}</option>)}</Select></div>}
        </div>;
      })}</div>
      <Field label="علت برگشت"><Textarea value={ret.reason} onChange={(event) => setRet({ ...ret, reason: event.target.value })} /></Field><Button className="w-full" loading={returnMut.isPending} disabled={!ret.line_ids.length}>ثبت مرجوعی و سند معکوس</Button>
    </form></Modal>

    <Modal open={!!reopenTarget} onClose={() => { if (!reopenCancelled.isPending) { setReopenTarget(null); setReopenReason(''); } }} title="بازگردانی فاکتور لغوشده" description={reopenTarget ? `فاکتور ${reopenTarget.number} به پیش‌نویس بازمی‌گردد.` : undefined} size="md">
      {reopenTarget && <form onSubmit={(event: FormEvent) => { event.preventDefault(); reopenCancelled.mutate(); }} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">قبل از بازگردانی، سیستم موجودی آزاد تمام اقلام را بررسی می‌کند و برای هر قلم رزرو جدید می‌سازد. اگر حتی یک قلم دیگر در موجودی آزاد نباشد، کل عملیات لغو می‌شود. اسناد مالی و گردش‌های قبلی حذف یا بازنویسی نمی‌شوند.</div>
        <Field label="علت بازگردانی (اجباری)" required hint="حداقل ۸ نویسه؛ این توضیح در سابقه ممیزی فاکتور ذخیره می‌شود."><Textarea required minLength={8} value={reopenReason} onChange={event => setReopenReason(event.target.value)} placeholder="مثلاً لغو اشتباه ثبت شده و مشتری هنوز سفارش را دریافت نکرده است…" /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" disabled={reopenCancelled.isPending} onClick={() => setReopenTarget(null)}>انصراف</Button><Button loading={reopenCancelled.isPending} disabled={reopenReason.trim().length < 8}>بررسی موجودی و بازگردانی</Button></div>
      </form>}
    </Modal>
  </div>;
}

function Metric({ title, value }: { title: string; value: string | number }) { return <Card className="p-4"><p className="text-xs font-bold text-slate-500">{title}</p><p className="mt-2 text-2xl font-black text-slate-950">{value}</p></Card>; }
function Th({ children }: { children: ReactNode }) { return <th className="whitespace-nowrap px-4 py-3 text-right text-xs font-bold">{children}</th>; }
function Td({ children, className = '' }: { children: ReactNode; className?: string }) { return <td className={`whitespace-nowrap px-4 py-3 align-top text-slate-700 ${className}`}>{children}</td>; }

function normalizeFilterAmount(value: string) {
  return value.trim()
    .replace(/[۰-۹]/g, d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٬,\s]/g, '').replace(/٫/g, '.');
}
function filterAmountCents(value: string) {
  const [whole, fraction=''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2,'0'));
}

function HistoryFiltersPanel({
  view, applied, search, onSearch, onApply, onClear, options, loadingOptions, optionsError, retryOptions,
}: {
  view: 'invoices' | 'returns'; applied: SalesHistoryFilters; search: string;
  onSearch: (value: string)=>void; onApply: (value: SalesHistoryFilters)=>void; onClear: ()=>void;
  options?: SalesFilterOptions; loadingOptions: boolean; optionsError: boolean; retryOptions: ()=>void;
}) {
  const [draft,setDraft]=useState<SalesHistoryFilters>(applied);
  const [fromFa,setFromFa]=useState(applied.date_from ? toJalaliDate(applied.date_from) : '');
  const [toFa,setToFa]=useState(applied.date_to ? toJalaliDate(applied.date_to) : '');
  const [error,setError]=useState('');
  const activeCount=Object.entries(applied).filter(([key,value])=>Boolean(value) && !(key==='sort' && value==='newest')).length;
  const isReturn=view==='returns';
  const availableStatuses=isReturn ? ['partially_returned','returned'] : Object.keys(statusLabel);
  const update = <K extends keyof SalesHistoryFilters,>(key: K, value: SalesHistoryFilters[K]) => {
    setDraft(current=>({...current,[key]:value}));
    setError('');
  };
  function apply(event: FormEvent) {
    event.preventDefault();
    const dateFrom=fromFa.trim() ? fromJalaliDate(fromFa) : '';
    const dateTo=toFa.trim() ? fromJalaliDate(toFa) : '';
    if (dateFrom===null || dateTo===null) {
      setError('تاریخ شمسی معتبر وارد کنید؛ نمونه: ۱۴۰۵/۰۹/۰۱.'); return;
    }
    if (dateFrom && dateTo && dateFrom>dateTo) {
      setError('تاریخ شروع نباید بعد از تاریخ پایان باشد.'); return;
    }
    const amountMin=normalizeFilterAmount(draft.amount_min || '');
    const amountMax=normalizeFilterAmount(draft.amount_max || '');
    const validAmount=/^\d{1,16}(\.\d{1,2})?$/;
    if ((amountMin && !validAmount.test(amountMin)) || (amountMax && !validAmount.test(amountMax))) {
      setError('مبلغ را به صورت عدد غیرمنفی (حداکثر دو رقم اعشار) وارد کنید.'); return;
    }
    if (amountMin && amountMax && filterAmountCents(amountMin)>filterAmountCents(amountMax)) {
      setError('حداقل مبلغ نباید بیشتر از حداکثر مبلغ باشد.'); return;
    }
    setError('');
    onApply({...draft, date_from:dateFrom, date_to:dateTo, amount_min:amountMin, amount_max:amountMax});
  }
  function clear() {
    setDraft({}); setFromFa(''); setToFa(''); setError(''); onClear();
  }
  return <div className="space-y-4 px-4 pb-4 sm:px-5">
    <TableSearch value={search} onChange={onSearch}
      placeholder={isReturn ? 'شماره مرجوعی، فاکتور، سفارش، مشتری، تلفن یا علت…' : 'شماره فاکتور، سفارش پلتفرم، نام مشتری یا تلفن…'} />
    <form onSubmit={apply} className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-black text-slate-800"><SlidersHorizontal className="h-4 w-4 text-sky-700" />فیلترهای {isReturn ? 'مرجوعی' : 'فروش'}
          {activeCount>0 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-800">{numberFa(activeCount)} فعال</span>}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={clear}><RotateCcw className="h-3.5 w-3.5" />پاک کردن همه</Button>
      </div>
      {optionsError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
        گزینه‌های پلتفرم، محصول و انبار دریافت نشدند.
        <Button type="button" variant="secondary" size="sm" onClick={retryOptions}>تلاش دوباره</Button>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="پلتفرم">
          <Select value={draft.channel_id || ''} disabled={loadingOptions || optionsError} onChange={e=>update('channel_id',e.target.value)}>
            <option value="">{loadingOptions ? 'در حال دریافت…' : 'همه پلتفرم‌ها'}</option>
            {options?.channels.map(c=><option key={c.id} value={c.id}>{c.name}{!c.is_active ? ' (غیرفعال)' : ''}</option>)}
          </Select>
        </Field>
        <Field label={isReturn ? 'وضعیت فاکتور اصلی' : 'وضعیت فاکتور'}>
          <Select value={draft.status || ''} onChange={e=>update('status',e.target.value)}>
            <option value="">همه وضعیت‌ها</option>
            {availableStatuses.map(status=><option key={status} value={status}>{statusLabel[status]}</option>)}
          </Select>
        </Field>
        <Field label={isReturn ? 'تاریخ مرجوعی از (شمسی)' : 'تاریخ فروش از (شمسی)'}>
          <Input dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۰۹/۰۱" value={fromFa} onChange={e=>{setFromFa(e.target.value);setError('')}} />
        </Field>
        <Field label="تا تاریخ (شمسی)">
          <Input dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۰۹/۳۰" value={toFa} onChange={e=>{setToFa(e.target.value);setError('')}} />
        </Field>
        <Field label={isReturn ? 'محصول مرجوع‌شده' : 'محصول فاکتور'}>
          <SearchableSelect value={draft.product_id || ''} onChange={value=>update('product_id',value)}
            disabled={loadingOptions || optionsError} placeholder="همه محصولات" searchPlaceholder="نام یا کد محصول"
            options={(options?.products || []).map(p=>({value:p.id,label:p.name+(p.sku ? ' · '+p.sku : ''),keywords:p.sku || ''}))} />
        </Field>
        <Field label={isReturn ? 'انبار مقصد مرجوعی' : 'انبار مبدأ فروش'}>
          <Select value={draft.warehouse_id || ''} disabled={loadingOptions || optionsError} onChange={e=>update('warehouse_id',e.target.value)}>
            <option value="">همه انبارها</option>
            {options?.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}{!w.is_active ? ' (غیرفعال)' : ''}</option>)}
          </Select>
        </Field>
        <Field label={isReturn ? 'حداقل مبلغ برگشت' : 'حداقل مبلغ فاکتور'}>
          <Input dir="ltr" inputMode="decimal" value={draft.amount_min || ''} placeholder="بدون محدودیت" onChange={e=>update('amount_min',e.target.value)} />
        </Field>
        <Field label={isReturn ? 'حداکثر مبلغ برگشت' : 'حداکثر مبلغ فاکتور'}>
          <Input dir="ltr" inputMode="decimal" value={draft.amount_max || ''} placeholder="بدون محدودیت" onChange={e=>update('amount_max',e.target.value)} />
        </Field>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-xs font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
        <div className="w-full sm:max-w-[230px]">
          <Field label="مرتب‌سازی"><Select value={draft.sort || 'newest'} onChange={e=>update('sort',e.target.value as SalesHistoryFilters['sort'])}>
            <option value="newest">جدیدترین ثبت</option><option value="oldest">قدیمی‌ترین ثبت</option>
            <option value="amount_desc">بیشترین مبلغ</option><option value="amount_asc">کمترین مبلغ</option>
          </Select></Field>
        </div>
        <Button type="submit" className="max-sm:w-full"><SlidersHorizontal className="h-4 w-4" />اعمال فیلترها</Button>
      </div>
      <p className="text-[11px] leading-6 text-slate-500">
        جستجو با فیلترها ترکیب می‌شود. جمع مبالغ، مبلغ کامل {isReturn ? 'مرجوعی‌های' : 'فاکتورهای'} مطابق فیلتر است؛ نه فقط اقلام انتخاب‌شده یا صفحهٔ فعلی.
      </p>
    </form>
  </div>;
}
