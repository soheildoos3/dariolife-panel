import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ClipboardCheck, ShieldCheck } from 'lucide-react';
import { qualityApi, type QCBatchPayload, type QCPayload, type QCPendingGroup, type PendingQCItem } from '../api/quality';
import type { DefectSeverity, QCRecordResult } from '../api/types';
import { useToast } from '../components/feedback/ToastProvider';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Textarea } from '../components/ui/Field';
import { PersianDateTimeField, currentTehranDateTime, tehranDateTimeFromIso, tehranDateTimeIso } from '../components/ui/PersianDateTimeField';
import { Modal } from '../components/ui/Modal';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { ServerPager } from '../components/ui/ServerPager';
import { TableSearch } from '../components/ui/TableSearch';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { dateTimeFa, numberFa } from '../lib/format';
import { labels } from '../lib/labels';
import { useAuth } from '../auth/AuthProvider';

const PAGE_SIZE = 20;

export function QualityPage() {
  const { can } = useAuth();
  const manage = can('quality.manage');
  const toast = useToast();
  const client = useQueryClient();

  const [pendingSearch, setPendingSearch] = useState('');
  const [pendingOffset, setPendingOffset] = useState(0);
  const [historySearch, setHistorySearch] = useState('');
  const [historyOffset, setHistoryOffset] = useState(0);
  const pendingTerm = useDebouncedValue(pendingSearch.trim());
  const historyTerm = useDebouncedValue(historySearch.trim());

  const pending = useQuery({
    queryKey: ['quality', 'pending-items', pendingOffset, pendingTerm],
    queryFn: () => qualityApi.pendingItemsPage(pendingOffset, PAGE_SIZE, pendingTerm),
  });
  const history = useQuery({
    queryKey: ['quality', 'qc-page', historyOffset, historyTerm],
    queryFn: () => qualityApi.qcRecordsPage(historyOffset, PAGE_SIZE, historyTerm),
  });
  const pendingGroups = useQuery({
    queryKey: ['quality', 'pending-groups'],
    queryFn: qualityApi.pendingGroups,
    enabled: manage,
  });

  const [selectedItem, setSelectedItem] = useState<PendingQCItem | null>(null);
  const closeQC = () => setSelectedItem(null);

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="کنترل کیفیت"
        description="ثبت کنترل تکی و گروهی، پیگیری نتیجه بازرسی و جست‌وجوی سریع واحدهای در انتظار کنترل. QR محصولات از بخش مستقل چاپ QR مدیریت می‌شود."
      />

      {manage && <BatchQCPanel groups={pendingGroups.data || []} loading={pendingGroups.isLoading} />}

      <div className="grid gap-6 2xl:grid-cols-2">
        <Card>
          <CardHeader
            title="واحدهای آماده کنترل"
            description={`${numberFa(pending.data?.total || 0)} واحد در انتظار کنترل کیفیت`}
            action={<Badge tone="amber">در انتظار QC</Badge>}
          />
          <div className="border-b border-slate-100 p-4">
            <TableSearch value={pendingSearch} onChange={value => { setPendingSearch(value); setPendingOffset(0); }} placeholder="جستجوی نام محصول، SKU یا سریال واحد…" />
          </div>
          {pending.isLoading ? <LoadingState label="در حال دریافت واحدهای آماده کنترل…" /> : pending.isError ? <div className="p-4"><ErrorState error={pending.error} onRetry={() => pending.refetch()} /></div> : !pending.data?.items.length ? <div className="p-4"><EmptyState title="واحدی پیدا نشد" description="عبارت جستجو را تغییر بده یا صفحه بعدی را بررسی کن." /></div> : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3 text-right">واحد / سریال</th><th>محصول و تنوع</th><th>تاریخ ورود</th><th>عملیات</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {pending.data.items.map(item => (
                    <tr key={item.id}>
                      <td className="p-3"><b dir="ltr">{item.item_serial || `#${item.id}`}</b></td>
                      <td className="p-3"><b>{item.product_name}</b><span className="mt-1 block text-xs text-slate-500">{item.variant_name}</span></td>
                      <td className="p-3 text-center text-xs text-slate-500">{dateTimeFa(item.received_at)}</td>
                      <td className="p-3 text-center">{manage ? <Button size="sm" onClick={() => setSelectedItem(item)}><ClipboardCheck className="h-4 w-4" />ثبت QC</Button> : <Badge tone="amber">در انتظار</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ServerPager offset={pendingOffset} limit={PAGE_SIZE} total={pending.data?.total || 0} onChange={setPendingOffset} />
        </Card>

        <Card>
          <CardHeader title="تاریخچه کنترل کیفیت" description={`${numberFa(history.data?.total || 0)} نتیجه ثبت‌شده`} />
          <div className="border-b border-slate-100 p-4">
            <TableSearch value={historySearch} onChange={value => { setHistorySearch(value); setHistoryOffset(0); }} placeholder="جستجو سریال، محصول، نوع عیب یا توضیحات…" />
          </div>
          {history.isLoading ? <LoadingState label="در حال دریافت تاریخچه QC…" /> : history.isError ? <div className="p-4"><ErrorState error={history.error} onRetry={() => history.refetch()} /></div> : !history.data?.items.length ? <div className="p-4"><EmptyState title="سابقه‌ای پیدا نشد" description="هنوز نتیجه‌ای برای این عبارت ثبت نشده است." /></div> : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3 text-right">واحد</th><th>محصول</th><th>نتیجه</th><th>شرح</th><th>زمان بررسی</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {history.data.items.map(record => (
                    <tr key={record.id}>
                      <td className="p-3 font-bold" dir="ltr">{record.item_serial || `#${record.item_id}`}</td>
                      <td className="p-3"><b>{record.product_name}</b><span className="mt-1 block text-xs text-slate-500">{record.variant_name}</span></td>
                      <td className="p-3 text-center"><Badge tone={record.result === 'passed' ? 'green' : 'red'}>{labels.qcResult[record.result]}</Badge></td>
                      <td className="max-w-[220px] p-3 text-xs leading-6 text-slate-600">{record.defect_type || 'بدون عیب'}{record.failure_action ? ` · ${record.failure_action === 'rework' ? 'دوباره‌کاری' : 'ضایعات'}` : ''}{record.notes ? ` · ${record.notes}` : ''}</td>
                      <td className="p-3 text-center text-xs text-slate-500">{dateTimeFa(record.checked_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ServerPager offset={historyOffset} limit={PAGE_SIZE} total={history.data?.total || 0} onChange={setHistoryOffset} />
        </Card>
      </div>

      <QCModal open={!!selectedItem} close={closeQC} item={selectedItem} />
    </div>
  );
}

function BatchQCPanel({groups,loading}:{groups:QCPendingGroup[];loading:boolean}){
  const toast=useToast();
  const client=useQueryClient();
  const[variantId,setVariantId]=useState(0);
  const[quantity,setQuantity]=useState(20);
  const[failedQuantity,setFailedQuantity]=useState(0);
  const[defect,setDefect]=useState('');
  const[severity,setSeverity]=useState<DefectSeverity|null>(null);
  const[failureAction,setFailureAction]=useState<'rework'|'scrap'>('rework');
  const[wasteClass,setWasteClass]=useState<'normal'|'abnormal'>('normal');
  const[notes,setNotes]=useState('');
  const[eventDateTime,setEventDateTime]=useState(()=>currentTehranDateTime());
  const[eventDateValid,setEventDateValid]=useState(true);

  const selected=groups.find(g=>g.variant_id===variantId);
  const available=selected?.pending_count||0;
  const passed=Math.max(0,quantity-failedQuantity);
  const clampQuantity=(value:number)=>Math.max(1,Math.min(200,available||200,value));

  const selectVariant=(id:number)=>{
    const group=groups.find(g=>g.variant_id===id);
    const count=group?.pending_count||0;
    setVariantId(id);
    setQuantity(count?Math.min(20,count):1);
    setFailedQuantity(0);
    setDefect('');
    setSeverity(null);
    setFailureAction('rework');
    setWasteClass('normal');
  };

  const m=useMutation({
    mutationFn:()=>{
      if(!variantId||!selected)throw new Error('محصول / تنوع را انتخاب کن');
      if(quantity<1||quantity>available)throw new Error(`تعداد باید بین ۱ تا ${available} باشد`);
      if(failedQuantity<0||failedQuantity>quantity)throw new Error('تعداد مردود نمی‌تواند بیشتر از تعداد بررسی‌شده باشد');
      const payload:QCBatchPayload={
        variant_id:variantId,
        quantity,
        failed_quantity:failedQuantity,
        defect_type:failedQuantity>0?(defect||null):null,
        defect_severity:failedQuantity>0?severity:null,
        failure_action:failedQuantity>0?failureAction:null,
        waste_class:failedQuantity>0&&failureAction==='scrap'?wasteClass:null,
        notes:notes||null,
        event_at:tehranDateTimeIso(eventDateTime.date,eventDateTime.time),
      };
      return qualityApi.recordQCBatch(payload);
    },
    onSuccess:async r=>{
      await Promise.all([
        client.invalidateQueries({queryKey:['quality']}),
        client.invalidateQueries({queryKey:['inventory']}),
        client.invalidateQueries({queryKey:['manufacturing','orders']}),
        client.invalidateQueries({queryKey:['tailor-works']}),
      ]);
      setVariantId(0);setQuantity(20);setFailedQuantity(0);setDefect('');setSeverity(null);setFailureAction('rework');setWasteClass('normal');setNotes('');setEventDateTime(currentTehranDateTime());
      toast.success(`ثبت گروهی انجام شد: ${r.passed_count} تأیید و ${r.failed_count} مردود`);
    },
    onError:e=>toast.error('ثبت گروهی QC ناموفق',e instanceof Error?e.message:''),
  });

  return <Card>
    <CardHeader title="ثبت گروهی کنترل کیفیت" description="یک محصول/تنوع را انتخاب کن و مثلاً ۲۰ عدد را با یک ثبت کنترل کن. اگر همه سالم‌اند، تعداد مردود را صفر بگذار."/>
    <form onSubmit={(e:FormEvent)=>{e.preventDefault();m.mutate()}} className="space-y-5 p-4 sm:p-5">
      {loading?<p className="text-sm text-slate-500">در حال دریافت واحدهای آماده QC...</p>:groups.length===0?<div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">در حال حاضر هیچ واحدی برای کنترل کیفیت آماده نیست.</div>:<>
        <Field label="محصول / تنوع" required>
          <SearchableSelect value={variantId||''} onChange={value=>selectVariant(Number(value)||0)} required placeholder="جستجو و انتخاب محصول / تنوع" options={groups.map(g=>({value:g.variant_id,label:`${g.product_name} · ${g.variant_name}${g.sku?` · ${g.sku}`:''} · ${g.pending_count} عدد آماده`,keywords:`${g.product_name} ${g.variant_name} ${g.sku||''}`}))}/>
        </Field>

        {selected&&<div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-center">
          <div><p className="text-[11px] text-slate-500">آماده QC</p><p className="mt-1 text-xl font-black text-slate-950">{available}</p></div>
          <div><p className="text-[11px] text-slate-500">تأیید</p><p className="mt-1 text-xl font-black text-emerald-700">{passed}</p></div>
          <div><p className="text-[11px] text-slate-500">مردود</p><p className="mt-1 text-xl font-black text-rose-700">{failedQuantity}</p></div>
        </div>}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="تعداد بررسی‌شده" required>
            <Input type="number" min={1} max={Math.max(1,available)} value={quantity} disabled={!selected} onChange={e=>{const next=clampQuantity(Number(e.target.value)||1);setQuantity(next);setFailedQuantity(x=>Math.min(x,next))}}/>
          </Field>
          <Field label="تعداد مردود">
            <Input type="number" min={0} max={quantity} value={failedQuantity} disabled={!selected} onChange={e=>setFailedQuantity(Math.max(0,Math.min(quantity,Number(e.target.value)||0)))}/>
          </Field>
        </div>

        {selected&&<div className="flex flex-wrap gap-2">
          {[5,10,20].filter(x=>x<=available).map(x=><Button key={x} type="button" size="sm" variant={quantity===x?'primary':'secondary'} onClick={()=>{setQuantity(x);setFailedQuantity(v=>Math.min(v,x))}}>{x} عدد</Button>)}
          {available>0&&<Button type="button" size="sm" variant={quantity===available?'primary':'secondary'} onClick={()=>{setQuantity(available);setFailedQuantity(v=>Math.min(v,available))}}>همه {available} عدد</Button>}
        </div>}

        {failedQuantity>0&&<div className="space-y-4 rounded-2xl border border-rose-100 bg-rose-50/60 p-4">
          <p className="text-sm font-black text-rose-900">اطلاعات مشترک برای {failedQuantity} واحد مردود</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="نوع عیب"><Input value={defect} onChange={e=>setDefect(e.target.value)}/></Field>
            <Field label="شدت"><Select value={severity||''} onChange={e=>setSeverity((e.target.value||null) as DefectSeverity|null)}><option value="">انتخاب</option><option value="minor">جزئی</option><option value="major">مهم</option><option value="critical">بحرانی</option></Select></Field>
            <Field label="تعیین تکلیف"><Select value={failureAction} onChange={e=>setFailureAction(e.target.value as 'rework'|'scrap')}><option value="rework">دوباره‌کاری</option><option value="scrap">ضایعات</option></Select></Field>
            {failureAction==='scrap'&&<Field label="نوع ضایعات"><Select value={wasteClass} onChange={e=>setWasteClass(e.target.value as 'normal'|'abnormal')}><option value="normal">عادی</option><option value="abnormal">غیرعادی</option></Select></Field>}
          </div>
        </div>}

        <PersianDateTimeField label="تاریخ ورود کالا به موجودی" date={eventDateTime.date} time={eventDateTime.time} onDateChange={date=>setEventDateTime(v=>({...v,date}))} onTimeChange={time=>setEventDateTime(v=>({...v,time}))} onValidityChange={setEventDateValid}/>
        <Field label="توضیحات مشترک"><Textarea value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
        <div className="flex flex-col gap-3 rounded-xl bg-amber-50 p-3 text-xs leading-6 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span>برای مردودی با سریال مشخص یا عکس عیب جداگانه، ثبت تکی را استفاده کن.</span>
          {selected&&<span className="shrink-0 font-black">{quantity} بررسی = {passed} تأیید + {failedQuantity} مردود</span>}
        </div>
        <Button className="w-full" size="lg" loading={m.isPending} disabled={!eventDateValid||!selected||quantity<1||quantity>available}><ShieldCheck className="h-4 w-4"/>ثبت گروهی {selected?`${quantity} عدد`:''}</Button>
      </>}
    </form>
  </Card>;
}

function QCModal({ open, close, item }: { open: boolean; close: () => void; item: PendingQCItem | null }) {
  const toast = useToast();
  const client = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [eventDateTime, setEventDateTime] = useState(() => currentTehranDateTime());
  const [eventDateValid, setEventDateValid] = useState(true);
  const [form, setForm] = useState<QCPayload>({ item_id: 0, result: 'passed', defect_type: null, defect_severity: null, failure_action: null, waste_class: null, notes: null, photos: null });

  useEffect(() => {
    if (!item) return;
    setForm({ item_id: item.id, result: 'passed', defect_type: null, defect_severity: null, failure_action: null, waste_class: null, notes: null, photos: null });
    setFiles([]);
    setEventDateTime(item.received_at ? tehranDateTimeFromIso(item.received_at) : currentTehranDateTime());
  }, [item?.id]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!item) throw new Error('واحد فیزیکی انتخاب نشده است');
      const photos = form.result === 'failed' && files.length
        ? await Promise.all(files.map(async file => (await qualityApi.uploadPhoto(item.id, file)).url))
        : null;
      return qualityApi.recordQC({ ...form, item_id: item.id, photos, event_at: tehranDateTimeIso(eventDateTime.date, eventDateTime.time) });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['quality'] }),
        client.invalidateQueries({ queryKey: ['inventory'] }),
        client.invalidateQueries({ queryKey: ['manufacturing', 'orders'] }),
        client.invalidateQueries({ queryKey: ['tailor-works'] }),
      ]);
      close();
      toast.success('کنترل کیفیت ثبت شد');
    },
    onError: error => toast.error('ثبت QC ناموفق', error instanceof Error ? error.message : ''),
  });

  return (
    <Modal open={open} onClose={close} title="ثبت کنترل کیفیت واحد">
      {item && (
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); mutation.mutate(); }} className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-black">{item.product_name} · {item.variant_name}</p>
            <p className="mt-1 text-xs text-slate-500" dir="ltr">{item.item_serial || `#${item.id}`}</p>
          </div>
          <Field label="نتیجه کنترل"><Select value={form.result} onChange={event => {
            const result = event.target.value as QCRecordResult;
            setForm({ ...form, result, failure_action: result === 'failed' ? (form.failure_action || 'rework') : null, waste_class: result === 'failed' && form.failure_action === 'scrap' ? (form.waste_class || 'normal') : null });
          }}><option value="passed">تأیید</option><option value="failed">رد</option></Select></Field>
          {form.result === 'failed' && <>
            <Field label="نوع عیب"><Input value={form.defect_type || ''} onChange={event => setForm({ ...form, defect_type: event.target.value || null })} /></Field>
            <Field label="شدت عیب"><Select value={form.defect_severity || ''} onChange={event => setForm({ ...form, defect_severity: (event.target.value || null) as DefectSeverity | null })}><option value="">انتخاب</option><option value="minor">جزئی</option><option value="major">مهم</option><option value="critical">بحرانی</option></Select></Field>
            <Field label="تعیین تکلیف"><Select value={form.failure_action || 'rework'} onChange={event => setForm({ ...form, failure_action: event.target.value as 'rework' | 'scrap', waste_class: event.target.value === 'rework' ? null : (form.waste_class || 'normal') })}><option value="rework">قابل اصلاح / دوباره‌کاری</option><option value="scrap">ضایعات / غیرقابل اصلاح</option></Select></Field>
            {form.failure_action === 'scrap' && <Field label="نوع ضایعات"><Select value={form.waste_class || 'normal'} onChange={event => setForm({ ...form, waste_class: event.target.value as 'normal' | 'abnormal' })}><option value="normal">عادی؛ جذب بهای محصول سالم</option><option value="abnormal">غیرعادی؛ هزینه دوره</option></Select></Field>}
            <Field label="عکس عیب"><Input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={event => setFiles(Array.from(event.target.files || []))} /></Field>
          </>}
          <PersianDateTimeField label="تاریخ ورود کالا به موجودی" date={eventDateTime.date} time={eventDateTime.time} onDateChange={date => setEventDateTime(value => ({ ...value, date }))} onTimeChange={time => setEventDateTime(value => ({ ...value, time }))} onValidityChange={setEventDateValid} />
          <Field label="توضیحات"><Textarea value={form.notes || ''} onChange={event => setForm({ ...form, notes: event.target.value || null })} /></Field>
          <Button className="w-full" loading={mutation.isPending} disabled={!eventDateValid}><ShieldCheck className="h-4 w-4" />ثبت نتیجه کنترل کیفیت</Button>
        </form>
      )}
    </Modal>
  );
}
