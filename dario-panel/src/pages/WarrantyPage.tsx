import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { CheckCircle2, Clock3, Pencil, RefreshCw, Settings2, ShieldCheck, ShieldPlus } from 'lucide-react';
import { adminApi } from '../api/admin';
import type { Warranty, WarrantySetting } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../components/feedback/ToastProvider';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Switch, Textarea } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { dateTimeFa, numberFa } from '../lib/format';
import { ServerPager } from '../components/ui/ServerPager';
import { TableSearch } from '../components/ui/TableSearch';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

const statusLabel: Record<string, string> = { inactive: 'در انبار', grace: 'مهلت فعال‌سازی فروشگاه', active: 'فعال', expired: 'منقضی', returned: 'مرجوع‌شده', void: 'باطل', not_applicable: 'بدون گارانتی' };
const statusTone = (s: string): 'slate' | 'amber' | 'green' | 'red' | 'blue' => s === 'active' ? 'green' : s === 'grace' ? 'amber' : s === 'void' || s === 'expired' ? 'red' : s === 'returned' ? 'blue' : s === 'inactive' || s === 'not_applicable' ? 'slate' : 'blue';

export function WarrantyPage() {
  const { can } = useAuth();
  const manage = can('warranty.manage');
  const toast = useToast();
  const client = useQueryClient();
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  const debouncedQuery = useDebouncedValue(query.trim());
  const q = useQuery({ queryKey: ['warranty', 'page', offset, debouncedQuery, statusFilter], queryFn: () => adminApi.warrantiesPage(offset, 30, debouncedQuery, statusFilter) });
  const settings = useQuery({ queryKey: ['warranty', 'settings'], queryFn: adminApi.settings });
  const [editing, setEditing] = useState<Warranty | null>(null);
  const [open, setOpen] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const defaultBase = (import.meta.env.VITE_WARRANTY_BASE_URL || (import.meta.env.DEV ? `${window.location.protocol}//${window.location.hostname}:5174/warranty` : `${window.location.origin}/warranty`)).replace(/\/$/, '');
  const currentSetting = settings.data?.find((x) => x.is_default) || settings.data?.[0] || null;
  const [settingEditing, setSettingEditing] = useState<WarrantySetting | null>(null);
  const [f, setF] = useState({ status: 'inactive', warranty_type: 'store' as 'store'|'company'|'none', warranty_provider: '', warranty_months: 12, customer_name: '', customer_phone: '', qr_redirect_url: '', notes: '' });
  const [u, setU] = useState({ name: 'صفحه گارانتی', base_url: defaultBase, qr_base_url: '', qr_destination_template: '', grace_period_months: 6, is_default: true });

  const counts = q.data?.counts || {};
  const rows = q.data?.items || [];

  const save = useMutation({ mutationFn: () => { if (!editing) return Promise.reject(new Error('گارانتی برای ویرایش انتخاب نشده است')); const allowed = ['inactive', 'grace', 'active', 'expired', 'void']; return adminApi.updateWarranty(editing.id, { ...(f.warranty_type==='none' ? {} : (allowed.includes(f.status) ? { status: f.status } : {})), warranty_type:f.warranty_type, warranty_provider:f.warranty_type==='company'?(f.warranty_provider||null):null, ...(f.warranty_type==='none'||(editing.warranty_type==='none'&&f.warranty_type==='store')?{}:{warranty_months:f.warranty_months}), customer_name: f.customer_name || null, customer_phone: f.customer_phone || null, qr_redirect_url: f.qr_redirect_url || null, notes: f.notes || null }); }, onSuccess: async () => { await client.invalidateQueries({ queryKey: ['warranty'] }); setOpen(false); toast.success('گارانتی ذخیره شد'); }, onError: (e) => toast.error('ذخیره گارانتی ناموفق', e instanceof Error ? e.message : '') });
  const activate = useMutation({ mutationFn: (w: Warranty) => adminApi.activateWarranty(w.id), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['warranty'] }); toast.success('گارانتی فعال شد'); }, onError: (e) => toast.error('فعال‌سازی ناموفق', e instanceof Error ? e.message : '') });
  const refresh = useMutation({ mutationFn: adminApi.refreshWarranties, onSuccess: async (r) => { await client.invalidateQueries({ queryKey: ['warranty'] }); toast.success(`${numberFa(r.activated)} گارانتی خودکار فعال شد`); }, onError: (e) => toast.error('به‌روزرسانی خودکار ناموفق بود', e instanceof Error ? e.message : '') });
  const saveSetting = useMutation({ mutationFn: () => settingEditing ? adminApi.updateSetting(settingEditing.id, u) : adminApi.createSetting(u), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['warranty', 'settings'] }); setUrlOpen(false); toast.success('تنظیمات گارانتی ذخیره شد'); }, onError: (e) => toast.error('ذخیره تنظیمات ناموفق', e instanceof Error ? e.message : '') });

  function edit(w: Warranty) {
    setEditing(w);
    setF({ status: w.status, warranty_type:w.warranty_type||'store', warranty_provider:w.warranty_provider||'', warranty_months: w.warranty_months||12, customer_name: w.customer_name || '', customer_phone: w.customer_phone || '', qr_redirect_url: w.qr_redirect_url || '', notes: w.notes || '' });
    setOpen(true);
  }

  function openSettings() {
    setSettingEditing(currentSetting);
    setU(currentSetting ? { name: currentSetting.name, base_url: currentSetting.base_url, qr_base_url: currentSetting.qr_base_url || '', qr_destination_template: currentSetting.qr_destination_template || '', grace_period_months: currentSetting.grace_period_months, is_default: currentSetting.is_default } : { name: 'صفحه گارانتی', base_url: defaultBase, qr_base_url: '', qr_destination_template: '', grace_period_months: 6, is_default: true });
    setUrlOpen(true);
  }

  const stats = [
    { status: 'inactive', label: 'در انبار', icon: ShieldPlus, tone: 'bg-slate-100 text-slate-600' },
    { status: 'grace', label: 'در مهلت خواب', icon: Clock3, tone: 'bg-amber-50 text-amber-600' },
    { status: 'active', label: 'فعال', icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-600' },
    { status: 'expired', label: 'منقضی', icon: Clock3, tone: 'bg-rose-50 text-rose-600' },
    { status: 'returned', label: 'مرجوع‌شده', icon: RefreshCw, tone: 'bg-sky-50 text-sky-700' },
    { status: 'void', label: 'باطل', icon: ShieldPlus, tone: 'bg-slate-100 text-slate-500' },
    { status: 'not_applicable', label: 'بدون گارانتی', icon: ShieldPlus, tone: 'bg-slate-100 text-slate-500' },
  ];

  return <div className="space-y-6">
    <PageHeader title="گارانتی" description="گارانتی فروشگاهی، گارانتی شرکتی و کالاهای بدون گارانتی را مستقل از هم مدیریت و با شناسه QR هر واحد ردیابی کنید." />

    <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-7">
      {stats.map(({ status, label, icon: Icon, tone }) => <button key={status} type="button" onClick={() => { setStatusFilter(statusFilter === status ? 'all' : status); setOffset(0); }} className={`rounded-2xl border bg-white p-4 text-right shadow-sm outline-none transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-4 focus-visible:ring-sky-100 ${statusFilter === status ? 'border-slate-950 ring-1 ring-slate-950' : 'border-slate-200'}`}>
        <div className="flex items-center justify-between gap-3"><span className={`grid h-9 w-9 place-items-center rounded-xl ${tone}`}><Icon className="h-4 w-4" /></span><span className="text-2xl font-black text-slate-950">{numberFa(counts[status] || 0)}</span></div>
        <p className="mt-3 text-xs font-bold text-slate-600">{label}</p>
      </button>)}
    </div>

    <Card>
      <CardHeader title="تنظیمات چرخه گارانتی" description={`QR پویا: ${currentSetting?.qr_base_url || 'دامنه فعلی API'} → ${currentSetting?.qr_destination_template || currentSetting?.base_url || defaultBase} · مهلت خواب: ${currentSetting?.grace_period_months ?? 6} ماه`} action={manage ? <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => refresh.mutate()} loading={refresh.isPending}><RefreshCw className="h-4 w-4" />به‌روزرسانی خودکار</Button><Button onClick={openSettings}><Settings2 className="h-4 w-4" />تنظیمات</Button></div> : undefined} />
    </Card>

    <Card>
      <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-[minmax(0,1fr)_220px]">
        <TableSearch value={query} onChange={value => { setQuery(value); setOffset(0); }} placeholder="جستجو سریال، نام یا تلفن مشتری…" />
        <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setOffset(0); }}><option value="all">همه وضعیت‌ها</option>{Object.entries(statusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
      </div>
      {q.isLoading ? <LoadingState label="در حال دریافت گارانتی‌های این صفحه…" /> : q.isError ? <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : rows.length === 0 ? <div className="p-4"><EmptyState title="گارانتی مطابق فیلتر پیدا نشد" description="عبارت جستجو یا وضعیت انتخابی را تغییر دهید." /></div> : <div className="overflow-x-auto">
        <table className="w-full min-w-[1350px] text-sm">
          <thead className="bg-slate-50"><tr><th className="p-3 text-right">شناسه QR</th><th>نوع گارانتی</th><th>شرکت گارانتی‌کننده</th><th>وضعیت</th><th>خروج</th><th>فعال‌سازی خودکار</th><th>شروع</th><th>پایان</th><th>مدت</th><th>عملیات</th></tr></thead>
          <tbody>{rows.map((w) => <tr key={w.id} className="border-t border-slate-100"><td className="p-3"><p className="font-bold text-slate-900" dir="ltr">{w.serial}</p>{w.customer_name && <p className="mt-1 text-xs text-slate-500">{w.customer_name}</p>}</td><td className="text-center"><Badge tone={w.warranty_type==="store"?"green":w.warranty_type==="company"?"blue":"slate"}>{w.warranty_type==="store"?"فروشگاه":w.warranty_type==="company"?"شرکتی":"بدون گارانتی"}</Badge></td><td className="text-center text-xs text-slate-600">{w.warranty_provider||"—"}</td><td className="text-center"><Badge tone={statusTone(w.status)}>{statusLabel[w.status] || w.status}</Badge></td><td className="text-center text-xs text-slate-600">{dateTimeFa(w.outbound_at)}</td><td className="text-center text-xs text-slate-600">{dateTimeFa(w.auto_activate_at)}</td><td className="text-center text-xs text-slate-600">{dateTimeFa(w.activated_at)}</td><td className="text-center text-xs text-slate-600">{dateTimeFa(w.expires_at)}</td><td className="text-center font-bold">{w.warranty_type==='none'?'—':`${numberFa(w.warranty_months)} ماه`}</td><td className="p-2"><div className="flex justify-center gap-1">{manage && w.status === 'grace' && <Button size="sm" onClick={() => activate.mutate(w)}><CheckCircle2 className="h-4 w-4" />فعال</Button>}{manage && <Button size="sm" variant="ghost" onClick={() => edit(w)} aria-label="ویرایش گارانتی"><Pencil className="h-4 w-4" /></Button>}</div></td></tr>)}</tbody>
        </table>
      </div>}
      <ServerPager offset={offset} limit={30} total={q.data?.total || 0} onChange={setOffset} />
    </Card>

    <Modal open={open} onClose={() => setOpen(false)} title="ویرایش گارانتی">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
        <Field label="سریال"><Input disabled dir="ltr" value={editing?.serial || ''} /></Field>
        <Field label="نوع گارانتی"><Select disabled={!!(editing?.outbound_at || editing?.activated_at)} value={f.warranty_type} onChange={(e) => setF({ ...f, warranty_type: e.target.value as 'store'|'company'|'none', status: e.target.value==='none'?'not_applicable':'inactive' })}><option value="store">گارانتی فروشگاه</option><option value="company">گارانتی شرکتی</option><option value="none">بدون گارانتی</option></Select></Field>
        {f.warranty_type==='company'&&<Field label="شرکت گارانتی‌کننده" required><Input maxLength={150} value={f.warranty_provider} onChange={(e)=>setF({...f,warranty_provider:e.target.value})}/></Field>}
        <div className="grid gap-4 sm:grid-cols-2"><Field label="وضعیت"><Select value={f.status} disabled={f.warranty_type==='none'} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="inactive">در انبار</option><option value="grace">مهلت فعال‌سازی</option><option value="active">فعال</option><option value="expired">منقضی</option><option value="void">باطل</option><option value="not_applicable">بدون گارانتی</option>{f.status === 'returned' && <option value="returned" disabled>مرجوع‌شده (وضعیت سیستمی)</option>}</Select></Field>{f.warranty_type!=='none'&&<Field label="مدت گارانتی (ماه)"><Input type="number" min={1} max={120} value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: Number(e.target.value) })} /></Field>}</div>
        <div className="grid gap-4 sm:grid-cols-2"><Field label="نام مشتری"><Input value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value })} /></Field><Field label="تلفن"><Input dir="ltr" value={f.customer_phone} onChange={(e) => setF({ ...f, customer_phone: e.target.value })} /></Field></div>
        <Field label="مقصد اختصاصی QR این سریال" hint="اختیاری. اگر وارد شود فقط همین سریال به این صفحه هدایت می‌شود؛ با پاک‌کردن آن دوباره از مقصد عمومی استفاده می‌کند."><Input dir="ltr" value={f.qr_redirect_url} onChange={(e) => setF({ ...f, qr_redirect_url: e.target.value })} placeholder="https://example.com/custom-page" /></Field>
        <Field label="یادداشت"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <Button className="w-full" type="submit" loading={save.isPending}>ذخیره تغییرات</Button>
      </form>
    </Modal>

    <Modal open={urlOpen} onClose={() => setUrlOpen(false)} title="تنظیمات QR پویا و گارانتی" description="QR چاپ‌شده فقط به resolver ثابت سریال اشاره می‌کند؛ مقصد واقعی را هر زمان بخواهید بدون چاپ دوباره تغییر دهید.">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); saveSetting.mutate(); }} className="space-y-4">
        <Field label="عنوان"><Input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></Field>
        <Field label="آدرس پیش‌فرض صفحه گارانتی" hint="اگر مقصد اختصاصی QR خالی باشد، سریال به انتهای این آدرس اضافه می‌شود."><Input dir="ltr" value={u.base_url} onChange={(e) => setU({ ...u, base_url: e.target.value })} placeholder="https://warranty.example.com/warranty" /></Field>
        <Field label="دامنه ثابت QR (Resolver)" hint="این آدرس داخل QR چاپ می‌شود و باید در طول عمر لیبل ثابت بماند. اگر خالی باشد، دامنه عمومی همین API استفاده می‌شود."><Input dir="ltr" value={u.qr_base_url} onChange={(e) => setU({ ...u, qr_base_url: e.target.value })} placeholder="https://qr.example.com" /></Field>
        <Field label="مقصد پویای QR" hint="اختیاری. {serial} با سریال یکتا جایگزین می‌شود. با تغییر این فیلد، QRهای قبلاً چاپ‌شده هم به مقصد جدید می‌روند."><Input dir="ltr" value={u.qr_destination_template} onChange={(e) => setU({ ...u, qr_destination_template: e.target.value })} placeholder="https://site.example.com/product/{serial}" /></Field>
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-6 text-sky-900">نمونه مسیر چاپ‌شده: <span dir="ltr" className="font-mono">{(u.qr_base_url || 'https://your-api.example.com').replace(/\/$/,'')}/q/SERIAL</span><br/>این مسیر ثابت می‌ماند؛ فقط مقصد پشت آن تغییر می‌کند.</div>
        <Field label="مهلت خواب بعد از خروج (ماه)" hint="اگر مشتری در این بازه فعال نکند، گارانتی در پایان مهلت به‌صورت خودکار فعال می‌شود."><Input type="number" min={0} max={36} value={u.grace_period_months} onChange={(e) => setU({ ...u, grace_period_months: Number(e.target.value) })} /></Field>
        <Switch checked={u.is_default} onChange={(v) => setU({ ...u, is_default: v })} label="تنظیم پیش‌فرض" />
        <Button className="w-full" type="submit" loading={saveSetting.isPending}><ShieldCheck className="h-4 w-4" />ذخیره تنظیمات</Button>
      </form>
    </Modal>
  </div>;
}
