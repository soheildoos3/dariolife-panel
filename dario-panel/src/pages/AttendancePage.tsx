import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Search,
  Settings2,
  TimerReset,
  UserCheck2,
  UsersRound,
} from 'lucide-react';
import { attendanceApi, type AttendanceProfileUpdate } from '../api/attendance';
import { workforceApi, type WorkSchedulePayload } from '../api/workforce';
import type { AttendanceDailyRow, AttendanceMonthlyRow, AttendanceProfile, AttendanceStatus } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../components/feedback/ToastProvider';
import { AttendanceDayEditor } from '../components/AttendanceDayEditor';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select, Switch, Textarea } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { Tabs } from '../components/ui/Tabs';
import { dateFa } from '../lib/format';

type Tab = 'daily' | 'monthly' | 'settings';

const statusLabels: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  absent: 'غایب',
  leave: 'مرخصی',
  mission: 'مأموریت',
  holiday: 'تعطیل رسمی',
};
const statusTones: Record<AttendanceStatus, 'green' | 'red' | 'amber' | 'blue' | 'violet'> = {
  present: 'green',
  absent: 'red',
  leave: 'amber',
  mission: 'blue',
  holiday: 'violet',
};
const weekdayLabels = ['دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه', 'یکشنبه'];
const weekdayOptions = [5, 6, 0, 1, 2, 3, 4].map((day) => ({ day, label: weekdayLabels[day] }));
const persianMonthNames = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const persianPartsFormatter = new Intl.DateTimeFormat('en-US-u-ca-persian', {
  year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC',
});

function localIsoDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: import.meta.env.VITE_ATTENDANCE_TIMEZONE || 'Asia/Tehran',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addIsoDays(iso: string, days: number) {
  const value = new Date(`${iso}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function faDigits(value: string | number) {
  return String(value).replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
}

function timeFa(value: string | null | undefined) {
  return value ? faDigits(value.slice(0, 5)) : '—';
}

function durationFa(minutes: number) {
  if (!minutes) return '—';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours.toLocaleString('fa-IR')} ساعت و ${rest.toLocaleString('fa-IR')} دقیقه`;
  if (hours) return `${hours.toLocaleString('fa-IR')} ساعت`;
  return `${rest.toLocaleString('fa-IR')} دقیقه`;
}

function typeFa(type: string) {
  return type === 'employee' ? 'کارمند' : type === 'tailor' ? 'خیاط' : type === 'customer' ? 'مشتری' : type;
}

function workDaysFa(days: number[]) {
  return weekdayOptions.filter((item) => days.includes(item.day)).map((item) => item.label).join('، ');
}

function jalaliPartsFromIso(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  const map = Object.fromEntries(persianPartsFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day) };
}

function compareJalali(a: { year: number; month: number; day: number }, b: { year: number; month: number; day: number }) {
  return a.year !== b.year ? a.year - b.year : a.month !== b.month ? a.month - b.month : a.day - b.day;
}

function isoFromJalali(year: number, month: number, day: number) {
  const target = { year, month, day };
  const approx = year + 621;
  const dayMs = 86400000;
  let low = Math.floor(Date.UTC(approx, 0, 1, 12) / dayMs);
  let high = Math.floor(Date.UTC(approx + 1, 11, 31, 12) / dayMs);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const date = new Date(middle * dayMs);
    const map = Object.fromEntries(persianPartsFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    const current = { year: Number(map.year), month: Number(map.month), day: Number(map.day) };
    const comparison = compareJalali(current, target);
    if (comparison === 0) {
      const gy = date.getUTCFullYear();
      const gm = String(date.getUTCMonth() + 1).padStart(2, '0');
      const gd = String(date.getUTCDate()).padStart(2, '0');
      return `${gy}-${gm}-${gd}`;
    }
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return null;
}

function jalaliMonthLength(year: number, month: number) {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isoFromJalali(year, 12, 30) ? 30 : 29;
}

function jalaliMonthRange(year: number, month: number) {
  const start = isoFromJalali(year, month, 1);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const next = isoFromJalali(nextYear, nextMonth, 1);
  if (!start || !next) return null;
  const last = new Date(`${next}T12:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  return { start, end: last.toISOString().slice(0, 10) };
}

function PersianDateSelect({
  value,
  onChange,
  allowEmpty = false,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  allowEmpty?: boolean;
}) {
  const today = jalaliPartsFromIso(localIsoDate());
  const parts = value ? jalaliPartsFromIso(value) : today;
  const maxDay = jalaliMonthLength(parts.year, parts.month);
  const years = Array.from({ length: Math.max(1, today.year + 3 - 1300) }, (_, index) => today.year + 2 - index);

  function update(year: number, month: number, day: number) {
    const safeDay = Math.min(day, jalaliMonthLength(year, month));
    onChange(isoFromJalali(year, month, safeDay));
  }

  if (allowEmpty && !value) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={() => onChange(localIsoDate())}>
          <CalendarDays className="h-4 w-4" /> انتخاب تاریخ
        </Button>
        <span className="text-xs text-slate-400">تاریخی انتخاب نشده</span>
      </div>
    );
  }

  return (
    <div className="grid w-full min-w-0 grid-cols-3 gap-2" dir="rtl">
      <Select value={parts.day} onChange={(event) => update(parts.year, parts.month, Number(event.target.value))} className="w-full">
        {Array.from({ length: maxDay }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{faDigits(day)}</option>)}
      </Select>
      <Select value={parts.month} onChange={(event) => update(parts.year, Number(event.target.value), parts.day)} className="w-full">
        {persianMonthNames.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
      </Select>
      <Select value={parts.year} onChange={(event) => update(Number(event.target.value), parts.month, parts.day)} className="w-full">
        {years.map((year) => <option key={year} value={year}>{faDigits(year)}</option>)}
      </Select>
      {allowEmpty && <Button type="button" variant="ghost" onClick={() => onChange(null)}>پاک کردن</Button>}
    </div>
  );
}

function PersianMonthSelect({ year, month, onChange }: { year: number; month: number; onChange: (year: number, month: number) => void }) {
  const today = jalaliPartsFromIso(localIsoDate());
  const years = Array.from({ length: 31 }, (_, index) => today.year + 2 - index);
  return (
    <div className="flex items-center gap-2" dir="rtl">
      <Select value={month} onChange={(event) => onChange(year, Number(event.target.value))} className="w-32">
        {persianMonthNames.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
      </Select>
      <Select value={year} onChange={(event) => onChange(Number(event.target.value), month)} className="w-28">
        {years.map((item) => <option key={item} value={item}>{faDigits(item)}</option>)}
      </Select>
    </div>
  );
}

function Metric({ value, tone = 'neutral' }: { value: number; tone?: 'neutral' | 'danger' | 'success' | 'warning' }) {
  const tones = {
    neutral: 'bg-slate-50 text-slate-700',
    danger: 'bg-rose-50 text-rose-700',
    success: 'bg-emerald-50 text-emerald-700',
    warning: 'bg-amber-50 text-amber-700',
  };
  return <span className={`inline-flex min-w-16 justify-center rounded-lg px-2 py-1 text-xs font-bold ${value ? tones[tone] : 'text-slate-400'}`}>{durationFa(value)}</span>;
}

function dayStatus(row: AttendanceDailyRow) {
  if (row.record) return { label: statusLabels[row.record.status], tone: statusTones[row.record.status] };
  if (row.interval_count > 0) return { label: 'بازه ثبت‌شده', tone: 'blue' as const };
  if (!row.is_workday) return { label: 'روز غیرکاری', tone: 'slate' as const };
  return { label: 'ثبت نشده', tone: 'red' as const };
}

export function AttendancePage() {
  const { can } = useAuth();
  const canManage = can('attendance.manage');
  const tabs = useMemo(() => [
    { id: 'daily' as Tab, label: 'کارکرد روزانه' },
    { id: 'monthly' as Tab, label: 'گزارش ماهانه' },
    ...(canManage ? [{ id: 'settings' as Tab, label: 'پرسنل و برنامه کاری' }] : []),
  ], [canManage]);
  const [tab, setTab] = useState<Tab>('daily');

  return (
    <div className="space-y-6">
      <PageHeader
        title="مدیریت حضور و غیاب"
        description="ثبت وضعیت روزانه، مدیریت مرخصی و برنامه کاری پرسنل، همراه با گزارش کارکرد و کسری ساعات."
      />
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === 'daily' ? <Daily canManage={canManage} /> : tab === 'monthly' ? <Monthly /> : <Settings />}
    </div>
  );
}

function Daily({ canManage }: { canManage: boolean }) {
  const [date, setDate] = useState(localIsoDate());
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<AttendanceDailyRow | null>(null);
  const query = useQuery({ queryKey: ['attendance', 'daily', date], queryFn: () => attendanceApi.daily(date) });
  const isToday = date === localIsoDate();
  const isFuture = date > localIsoDate();

  const filtered = useMemo(() => query.data?.filter((row) => {
    const term = search.trim();
    return !term || row.full_name.includes(term) || (row.department || '').includes(term) || (row.job_title || '').includes(term);
  }) || [], [query.data, search]);

  const stats = useMemo(() => ({
    total: query.data?.length || 0,
    present: query.data?.filter((row) => row.record?.status === 'present' || (!row.record && row.interval_count > 0)).length || 0,
    absent: query.data?.filter((row) => row.record?.status === 'absent').length || 0,
    leave: query.data?.filter((row) => row.record?.status === 'leave').length || 0,
    mission: query.data?.filter((row) => row.record?.status === 'mission').length || 0,
    missing: isFuture ? 0 : query.data?.filter((row) => row.is_workday && !row.record && row.interval_count === 0).length || 0,
  }), [query.data, isFuture]);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat icon={<UsersRound className="h-5 w-5" />} label="پرسنل فعال" value={stats.total} tone="slate" />
        <Stat icon={<UserCheck2 className="h-5 w-5" />} label="حاضر" value={stats.present} tone="green" />
        <Stat icon={<CalendarDays className="h-5 w-5" />} label="غایب" value={stats.absent} tone="red" />
        <Stat icon={<CalendarClock className="h-5 w-5" />} label="مرخصی" value={stats.leave} tone="amber" />
        <Stat icon={<Clock3 className="h-5 w-5" />} label="ثبت‌نشده" value={stats.missing} tone="blue" />
      </div>

      <Card>
        <div className="flex flex-col gap-4 border-b border-slate-100 bg-[var(--dario-surface-2)] px-4 py-4 sm:px-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-black text-slate-900">وضعیت پرسنل در روز انتخاب‌شده</h2>
              {isToday && <Badge tone="green">امروز</Badge>}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{dateFa(date)} · {stats.mission.toLocaleString('fa-IR')} مأموریت ثبت‌شده</p>
          </div>
          <div className="grid w-full min-w-0 gap-3 sm:grid-cols-[minmax(280px,1fr)_minmax(220px,256px)_auto] sm:items-end lg:w-auto">
            <Field label="روز گزارش">
              <PersianDateSelect value={date} onChange={(value) => value && setDate(value)} />
            </Field>
            {!isToday && <Button type="button" variant="secondary" onClick={() => setDate(localIsoDate())}>امروز</Button>}
            <div className="relative min-w-0">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جستجوی نام یا واحد…" className="pr-9" />
            </div>
          </div>
        </div>

        {isFuture && (
          <div className="mx-4 mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-900 sm:mx-5">
            این تاریخ در آینده است. وضعیت حضور و غیاب برای روزهای آینده ثبت نمی‌شود؛ برای تغییر ساعات آینده از بخش «برنامه کاری» استفاده کنید.
          </div>
        )}

        {query.isLoading ? <LoadingState />
          : query.isError ? <div className="p-5"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>
            : filtered.length === 0 ? <div className="p-5"><EmptyState title="پرسنلی برای نمایش پیدا نشد" description={canManage ? 'از بخش پرسنل و برنامه کاری، حضور و غیاب افراد موردنظر را فعال کنید.' : 'برای این روز اطلاعاتی وجود ندارد.'} /></div>
              : <>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full min-w-[1050px] text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500">
                      <tr>
                        <th className="px-4 py-3.5 text-right">پرسنل</th>
                        <th className="text-center">برنامه کاری</th>
                        <th className="text-center">وضعیت روز</th>
                        <th className="text-center">کارکرد</th>
                        <th className="text-center">مرخصی با حقوق</th>
                        <th className="text-center">مرخصی بدون حقوق</th>
                        <th className="text-center">تأخیر</th>
                        <th className="text-center">کسری</th>
                        {canManage && <th className="px-4 text-left">عملیات</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filtered.map((row) => {
                        const status = isFuture ? { label: 'روز آینده', tone: 'slate' as const } : dayStatus(row);
                        return (
                          <tr key={row.user_id} className="transition hover:bg-slate-50/70">
                            <td className="px-4 py-4">
                              <b className="text-slate-900">{row.full_name}</b>
                              <p className="mt-1 text-xs text-slate-500">{[row.department, row.job_title].filter(Boolean).join(' · ') || typeFa(row.user_type)}</p>
                            </td>
                            <td className="text-center">
                              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-50 px-2.5 py-1 font-mono text-xs font-bold text-slate-700" dir="ltr">{timeFa(row.shift_start)} – {timeFa(row.shift_end)}</span>
                              {!row.is_workday && <p className="mt-1 text-[10px] text-slate-400">روز استراحت</p>}
                            </td>
                            <td className="text-center"><Badge tone={status.tone}>{status.label}</Badge>{row.has_open_interval && <p className="mt-1 text-[10px] font-bold text-amber-700">کارکرد ناقص</p>}</td>
                            <td className="text-center"><Metric value={row.worked_minutes} /></td>
                            <td className="text-center"><Metric value={row.paid_leave_minutes} tone="success" /></td>
                            <td className="text-center"><Metric value={row.unpaid_leave_minutes} tone="warning" /></td>
                            <td className="text-center"><Metric value={row.late_minutes} tone="danger" /></td>
                            <td className="text-center"><Metric value={row.shortfall_minutes} tone="warning" /></td>
                            {canManage && <td className="px-4"><div className="flex justify-end"><Button size="sm" variant="secondary" disabled={isFuture} onClick={() => setEditing(row)}>ثبت / ویرایش روز</Button></div></td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid gap-3 p-3 sm:grid-cols-2 lg:hidden">
                  {filtered.map((row) => {
                    const status = isFuture ? { label: 'روز آینده', tone: 'slate' as const } : dayStatus(row);
                    return (
                      <article key={row.user_id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-black text-slate-900">{row.full_name}</h3>
                            <p className="mt-1 truncate text-[11px] text-slate-500">{[row.department, row.job_title].filter(Boolean).join(' · ') || typeFa(row.user_type)}</p>
                          </div>
                          <Badge tone={status.tone}>{status.label}</Badge>
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-2">
                          <MiniValue label="برنامه" value={`${timeFa(row.shift_start)} تا ${timeFa(row.shift_end)}`} />
                          <MiniValue label="کارکرد" value={durationFa(row.worked_minutes)} />
                          <MiniValue label="مرخصی با حقوق" value={durationFa(row.paid_leave_minutes)} />
                          <MiniValue label="مرخصی بدون حقوق" value={durationFa(row.unpaid_leave_minutes)} />
                          <MiniValue label="تأخیر" value={durationFa(row.late_minutes)} />
                          <MiniValue label="کسری" value={durationFa(row.shortfall_minutes)} />
                        </div>
                        {canManage && <Button className="mt-4 w-full" variant="secondary" disabled={isFuture} onClick={() => setEditing(row)}>ثبت / ویرایش روز</Button>}
                      </article>
                    );
                  })}
                </div>
              </>}
      </Card>

      <AttendanceDayEditor row={editing} date={date} onClose={() => setEditing(null)} />
    </div>
  );
}

function Monthly() {
  const today = jalaliPartsFromIso(localIsoDate());
  const [selected, setSelected] = useState({ year: today.year, month: today.month });
  const range = jalaliMonthRange(selected.year, selected.month);
  const query = useQuery({
    queryKey: ['attendance', 'monthly-jalali', selected.year, selected.month],
    queryFn: () => {
      if (!range) throw new Error('بازه ماه شمسی نامعتبر است');
      return attendanceApi.monthlyRange(range.start, range.end);
    },
  });
  const totals = useMemo(() => ({
    people: query.data?.length || 0,
    work: query.data?.reduce((sum, row) => sum + row.total_work_minutes, 0) || 0,
    late: query.data?.reduce((sum, row) => sum + row.total_late_minutes, 0) || 0,
    overtime: query.data?.reduce((sum, row) => sum + row.total_overtime_minutes, 0) || 0,
    leave: query.data?.reduce((sum, row) => sum + row.paid_leave_minutes + row.unpaid_leave_minutes, 0) || 0,
  }), [query.data]);
  const rangeLabel = range ? `${dateFa(range.start)} تا ${dateFa(range.end)}` : '';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat icon={<UsersRound className="h-5 w-5" />} label="افراد گزارش" value={totals.people} tone="slate" />
        <StatText icon={<Clock3 className="h-5 w-5" />} label="کل کارکرد" value={durationFa(totals.work)} tone="green" />
        <StatText icon={<TimerReset className="h-5 w-5" />} label="کل تأخیر" value={durationFa(totals.late)} tone="red" />
        <StatText icon={<CheckCircle2 className="h-5 w-5" />} label="کل اضافه‌کاری" value={durationFa(totals.overtime)} tone="blue" />
        <StatText icon={<CalendarClock className="h-5 w-5" />} label="مجموع مرخصی" value={durationFa(totals.leave)} tone="amber" />
      </div>

      <Card>
        <CardHeader
          title="گزارش ماهانه پرسنل"
          description={`گزارش ${persianMonthNames[selected.month - 1]} ${faDigits(selected.year)}${rangeLabel ? ` · ${rangeLabel}` : ''}`}
          action={<PersianMonthSelect year={selected.year} month={selected.month} onChange={(year, month) => setSelected({ year, month })} />}
        />
        {query.isLoading ? <LoadingState />
          : query.isError ? <div className="p-5"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>
            : !query.data?.length ? <div className="p-5"><EmptyState title="گزارشی برای این ماه وجود ندارد" /></div>
              : <div className="overflow-x-auto">
                <table className="w-full min-w-[1420px] text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5 text-right">پرسنل</th>
                      <th>حضور</th><th>غیبت</th><th>مرخصی</th><th>مأموریت</th><th>ثبت‌نشده</th>
                      <th>کارکرد</th><th>مرخصی با حقوق</th><th>مرخصی بدون حقوق</th><th>تأخیر</th><th>خروج زودتر</th><th>اضافه‌کاری</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {query.data.map((row: AttendanceMonthlyRow) => (
                      <tr key={row.user_id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-4"><b>{row.full_name}</b><p className="mt-1 text-xs text-slate-500">{[row.department, row.job_title].filter(Boolean).join(' · ') || '—'}</p></td>
                        <td className="text-center">{row.present_days.toLocaleString('fa-IR')}</td>
                        <td className="text-center">{row.absent_days.toLocaleString('fa-IR')}</td>
                        <td className="text-center">{row.leave_days.toLocaleString('fa-IR')}</td>
                        <td className="text-center">{row.mission_days.toLocaleString('fa-IR')}</td>
                        <td className="text-center">{row.missing_workdays.toLocaleString('fa-IR')}</td>
                        <td className="text-center"><Metric value={row.total_work_minutes} /></td>
                        <td className="text-center"><Metric value={row.paid_leave_minutes} tone="success" /></td>
                        <td className="text-center"><Metric value={row.unpaid_leave_minutes} tone="warning" /></td>
                        <td className="text-center"><Metric value={row.total_late_minutes} tone="danger" /></td>
                        <td className="text-center"><Metric value={row.total_early_leave_minutes} tone="warning" /></td>
                        <td className="text-center"><Metric value={row.total_overtime_minutes} tone="success" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
      </Card>
    </div>
  );
}

function Settings() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<AttendanceProfile | null>(null);
  const [scheduling, setScheduling] = useState<AttendanceProfile | null>(null);
  const query = useQuery({ queryKey: ['attendance', 'profiles'], queryFn: attendanceApi.profiles });
  const filtered = useMemo(() => query.data?.filter((profile) => {
    const term = search.trim();
    return !term || profile.full_name.includes(term) || (profile.department || '').includes(term) || (profile.job_title || '').includes(term);
  }).sort((a, b) => Number(b.is_enabled) - Number(a.is_enabled) || a.full_name.localeCompare(b.full_name, 'fa')) || [], [query.data, search]);
  const activeCount = query.data?.filter((profile) => profile.is_enabled).length || 0;

  const toggle = useMutation({
    mutationFn: ({ profile, value }: { profile: AttendanceProfile; value: boolean }) => attendanceApi.updateProfile(profile.user_id, { is_enabled: value }),
    onSuccess: async (_, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(variables.value ? 'حضور و غیاب این نیرو فعال شد' : 'حضور و غیاب این نیرو غیرفعال شد');
    },
    onError: (error) => toast.error('تغییر وضعیت ناموفق بود', error instanceof Error ? error.message : ''),
  });

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat icon={<UserCheck2 className="h-5 w-5" />} label="نیروهای فعال در حضور و غیاب" value={activeCount} tone="green" />
        <Stat icon={<UsersRound className="h-5 w-5" />} label="کل پرسنل قابل تنظیم" value={query.data?.length || 0} tone="slate" />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="پرسنل و برنامه کاری"
          description="فعال‌سازی حضور و غیاب، تعیین ساعات و روزهای کاری و مشاهده سابقه تغییر شیفت هر نیرو."
          action={<div className="relative w-full sm:w-64"><Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جستجوی نام یا واحد…" className="pr-9" /></div>}
        />
        {query.isLoading ? <LoadingState />
          : query.isError ? <div className="p-5"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>
            : filtered.length === 0 ? <div className="p-5"><EmptyState title="نیرویی پیدا نشد" /></div>
              : <div className="overflow-x-auto">
                <table className="w-full min-w-[950px] text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr><th className="px-4 py-3.5 text-right">پرسنل</th><th>نوع</th><th>برنامه فعلی</th><th>روزهای کاری</th><th>شروع محاسبه</th><th>وضعیت</th><th className="px-4 text-left">تنظیمات</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((profile) => (
                      <tr key={profile.user_id} className={`${profile.user_status !== 'active' ? 'opacity-55' : ''} hover:bg-slate-50/60`}>
                        <td className="px-4 py-4"><b>{profile.full_name}</b><p className="mt-1 text-xs text-slate-500">{[profile.department, profile.job_title].filter(Boolean).join(' · ') || '—'}{profile.user_status !== 'active' ? ' · حساب غیرفعال' : ''}</p></td>
                        <td className="text-center">{typeFa(profile.user_type)}</td>
                        <td className="text-center"><span className="inline-flex rounded-lg bg-slate-50 px-2.5 py-1 font-mono text-xs font-bold text-slate-700" dir="ltr">{timeFa(profile.work_start)} – {timeFa(profile.work_end)}</span></td>
                        <td className="px-3 text-center text-xs text-slate-600">{workDaysFa(profile.work_days)}</td>
                        <td className="text-center">{profile.tracking_start_date ? dateFa(profile.tracking_start_date) : 'از زمان فعال‌سازی'}</td>
                        <td className="text-center"><div className="inline-flex items-center gap-2"><Switch checked={profile.is_enabled} disabled={toggle.isPending || (profile.user_status !== 'active' && !profile.is_enabled)} onChange={(value) => toggle.mutate({ profile, value })} /><Badge tone={profile.is_enabled ? 'green' : 'slate'}>{profile.is_enabled ? 'فعال' : 'غیرفعال'}</Badge></div></td>
                        <td className="px-4"><div className="flex justify-end gap-1.5"><Button size="sm" variant="secondary" disabled={profile.user_status !== 'active'} onClick={() => setScheduling(profile)}><Clock3 className="h-3.5 w-3.5" /> برنامه کاری</Button><Button size="sm" variant="ghost" onClick={() => setEditing(profile)}><Settings2 className="h-3.5 w-3.5" /> تنظیمات</Button></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
      </Card>

      <ProfileModal profile={editing} onClose={() => setEditing(null)} />
      <ScheduleModal profile={scheduling} onClose={() => setScheduling(null)} />
    </>
  );
}

function ProfileModal({ profile, onClose }: { profile: AttendanceProfile | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<AttendanceProfileUpdate | null>(null);
  const effective = form || (profile ? {
    is_enabled: profile.is_enabled,
    tracking_start_date: profile.tracking_start_date,
    notes: profile.notes,
  } : null);

  const save = useMutation({
    mutationFn: () => profile && effective ? attendanceApi.updateProfile(profile.user_id, effective) : Promise.reject(new Error('پرسنل انتخاب نشده است')),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['attendance'] });
      setForm(null);
      onClose();
      toast.success('تنظیمات پرسنل ذخیره شد');
    },
    onError: (error) => toast.error('ذخیره تنظیمات ناموفق بود', error instanceof Error ? error.message : ''),
  });

  function set<K extends keyof AttendanceProfileUpdate>(key: K, value: AttendanceProfileUpdate[K]) {
    if (effective) setForm({ ...effective, [key]: value });
  }

  return (
    <Modal open={!!profile} onClose={() => { setForm(null); onClose(); }} title={profile ? `تنظیمات ${profile.full_name}` : 'تنظیمات پرسنل'} description="این تنظیمات مستقل از سابقه روزانه و نسخه‌های برنامه کاری هستند.">
      {effective && (
        <form className="space-y-5" onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate(); }}>
          <div className={`rounded-2xl border p-4 ${effective.is_enabled ? 'border-emerald-200 bg-emerald-50/70' : 'border-slate-200 bg-slate-50'}`}>
            <Switch checked={!!effective.is_enabled} disabled={profile?.user_status !== 'active' && !effective.is_enabled} onChange={(value) => set('is_enabled', value)} label="حضور و غیاب برای این نیرو فعال باشد" />
            <p className="mt-2 text-xs leading-6 text-slate-500">با غیرفعال‌کردن، سوابق قبلی حذف نمی‌شوند و فقط ثبت روزهای جدید متوقف می‌شود.</p>
          </div>
          <Field label="شروع محاسبه حضور و غیاب" hint="روزهای پیش از این تاریخ در محاسبه غیبت و کارکرد وارد نمی‌شوند.">
            <PersianDateSelect value={effective.tracking_start_date || null} allowEmpty onChange={(value) => set('tracking_start_date', value)} />
          </Field>
          <Field label="یادداشت داخلی"><Textarea value={effective.notes || ''} onChange={(event) => set('notes', event.target.value || null)} placeholder="توضیح کوتاه درباره وضعیت همکاری یا تنظیمات پرسنل" /></Field>
          <div className="border-t border-slate-100 pt-4"><Button className="w-full" type="submit" loading={save.isPending}><CheckCircle2 className="h-4 w-4" /> ذخیره تنظیمات</Button></div>
        </form>
      )}
    </Modal>
  );
}

function ScheduleModal({ profile, onClose }: { profile: AttendanceProfile | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const schedules = useQuery({
    queryKey: ['workforce', 'schedules', profile?.user_id],
    queryFn: () => workforceApi.schedules(profile!.user_id),
    enabled: !!profile && profile.is_enabled,
  });
  const [effectiveFrom, setEffectiveFrom] = useState(addIsoDays(localIsoDate(), 1));
  const [dateTouched, setDateTouched] = useState(false);
  const [workStart, setWorkStart] = useState('08:00');
  const [workEnd, setWorkEnd] = useState('17:00');
  const [workDays, setWorkDays] = useState<number[]>([0, 1, 2, 3, 5, 6]);
  const [graceMinutes, setGraceMinutes] = useState(10);
  const [breakMinutes, setBreakMinutes] = useState(0);

  useEffect(() => {
    if (!profile) return;
    setEffectiveFrom(addIsoDays(localIsoDate(), 1));
    setDateTouched(false);
    setWorkStart(profile.work_start.slice(0, 5));
    setWorkEnd(profile.work_end.slice(0, 5));
    setWorkDays(profile.work_days);
    setGraceMinutes(profile.grace_minutes);
    setBreakMinutes(profile.break_minutes);
  }, [profile?.user_id]);

  useEffect(() => {
    if (dateTouched || !schedules.data?.length) return;
    const latest = schedules.data[0];
    const tomorrow = addIsoDays(localIsoDate(), 1);
    if (latest.effective_from >= tomorrow) setEffectiveFrom(addIsoDays(latest.effective_from, 1));
  }, [schedules.data, dateTouched]);

  const save = useMutation({
    mutationFn: () => {
      if (!profile) throw new Error('پرسنل انتخاب نشده است');
      if (!workDays.length) throw new Error('حداقل یک روز کاری انتخاب کنید');
      if (workStart === workEnd) throw new Error('ساعت شروع و پایان شیفت نمی‌تواند یکسان باشد');
      const startMinutes = Number(workStart.slice(0, 2)) * 60 + Number(workStart.slice(3, 5));
      const endMinutes = Number(workEnd.slice(0, 2)) * 60 + Number(workEnd.slice(3, 5));
      const shiftMinutes = (endMinutes - startMinutes + 1440) % 1440;
      if (breakMinutes >= shiftMinutes) throw new Error('زمان استراحت باید از طول شیفت کمتر باشد');
      const payload: WorkSchedulePayload = {
        effective_from: effectiveFrom,
        work_start: workStart,
        work_end: workEnd,
        work_days: [...workDays].sort((a, b) => a - b),
        grace_minutes: graceMinutes,
        break_minutes: breakMinutes,
      };
      return workforceApi.createSchedule(profile.user_id, payload);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['attendance'] }),
        queryClient.invalidateQueries({ queryKey: ['workforce', 'schedules', profile?.user_id] }),
      ]);
      toast.success('برنامه کاری جدید ذخیره شد');
      onClose();
    },
    onError: (error) => toast.error('ذخیره برنامه کاری ناموفق بود', error instanceof Error ? error.message : ''),
  });

  return (
    <Modal open={!!profile} onClose={onClose} size="xl" title={profile ? `برنامه کاری ${profile.full_name}` : 'برنامه کاری'} description="هر تغییر با تاریخ اثر مستقل ذخیره می‌شود؛ برنامه روزهای گذشته و گزارش‌های قبلی بازنویسی نمی‌شوند.">
      {profile && profile.user_status !== 'active' ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">حساب این نیرو غیرفعال است؛ مشاهده و تغییر برنامه کاری برای حساب غیرفعال انجام نمی‌شود.</div>
      ) : profile && !profile.is_enabled ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">برای تعریف برنامه کاری، ابتدا حضور و غیاب این نیرو را از تنظیمات پرسنل فعال کنید.</div>
      ) : profile && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 p-4">
            <div className="mb-4 flex items-center gap-2"><Clock3 className="h-4 w-4 text-slate-500" /><h3 className="text-sm font-black text-slate-900">ثبت نسخه جدید برنامه</h3></div>
            <form className="space-y-4" onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate(); }}>
              <Field label="اعتبار از تاریخ" hint="به‌صورت پیش‌فرض از فردا اعمال می‌شود. برای تغییر امروز، فقط در صورتی امروز را انتخاب کنید که برای این روز کارکردی ثبت نشده باشد.">
                <PersianDateSelect value={effectiveFrom} onChange={(value) => { if (value) { setEffectiveFrom(value); setDateTouched(true); } }} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="شروع شیفت"><Input type="time" dir="ltr" value={workStart} onChange={(event) => setWorkStart(event.target.value)} /></Field>
                <Field label="پایان شیفت"><Input type="time" dir="ltr" value={workEnd} onChange={(event) => setWorkEnd(event.target.value)} /></Field>
                <Field label="ارفاق تأخیر (دقیقه)"><Input type="number" min={0} max={240} value={graceMinutes} onChange={(event) => setGraceMinutes(Number(event.target.value))} /></Field>
                <Field label="استراحت برنامه‌ریزی‌شده (دقیقه)"><Input type="number" min={0} max={480} value={breakMinutes} onChange={(event) => setBreakMinutes(Number(event.target.value))} /></Field>
              </div>
              <div>
                <p className="mb-2 text-[13px] font-bold text-slate-700">روزهای کاری هفته</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {weekdayOptions.map(({ day, label }) => {
                    const checked = workDays.includes(day);
                    return (
                      <label key={day} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-xs font-bold transition ${checked ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                        <input type="checkbox" checked={checked} onChange={(event) => setWorkDays(event.target.checked ? [...workDays, day].sort((a, b) => a - b) : workDays.filter((item) => item !== day))} />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>
              <Button className="w-full" type="submit" loading={save.isPending}><CheckCircle2 className="h-4 w-4" /> ذخیره برنامه از تاریخ انتخاب‌شده</Button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 p-4">
            <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-black text-slate-900">سابقه تغییر برنامه کاری</h3><Badge tone="slate">{schedules.data?.length || 0} نسخه</Badge></div>
            {schedules.isLoading ? <LoadingState />
              : schedules.isError ? <ErrorState error={schedules.error} onRetry={() => void schedules.refetch()} />
                : !schedules.data?.length ? <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">هنوز نسخه‌ای از برنامه کاری ثبت نشده است.</p>
                  : <div className="space-y-2">
                    {schedules.data.map((item) => (
                      <div key={item.id} className="flex flex-col gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div><p className="text-xs font-black text-slate-800">از {dateFa(item.effective_from)}</p><p className="mt-1 text-[11px] text-slate-500">{workDaysFa(item.work_days.split(',').map(Number))}</p></div>
                        <div className="flex flex-wrap items-center gap-2 text-xs"><span className="rounded-lg bg-white px-2.5 py-1 font-mono font-bold text-slate-700" dir="ltr">{timeFa(item.work_start)} – {timeFa(item.work_end)}</span><span className="text-slate-500">ارفاق {item.grace_minutes} دقیقه</span><span className="text-slate-500">استراحت {item.break_minutes} دقیقه</span></div>
                      </div>
                    ))}
                  </div>}
          </section>
        </div>
      )}
    </Modal>
  );
}

function Stat({ icon, label, value, tone = 'slate' }: { icon: ReactNode; label: string; value: number; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    green: 'bg-emerald-100 text-emerald-700',
    red: 'bg-rose-100 text-rose-700',
    amber: 'bg-amber-100 text-amber-700',
    blue: 'bg-sky-100 text-sky-700',
  };
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 place-items-center rounded-xl ${tones[tone]}`}>{icon}</span>
        <div><p className="text-xs font-medium text-slate-500">{label}</p><b className="mt-1 block text-2xl font-black text-slate-950">{value.toLocaleString('fa-IR')}</b></div>
      </div>
    </Card>
  );
}

function StatText({ icon, label, value, tone = 'slate' }: { icon: ReactNode; label: string; value: string; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    green: 'bg-emerald-100 text-emerald-700',
    red: 'bg-rose-100 text-rose-700',
    amber: 'bg-amber-100 text-amber-700',
    blue: 'bg-sky-100 text-sky-700',
  };
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 place-items-center rounded-xl ${tones[tone]}`}>{icon}</span>
        <div className="min-w-0"><p className="text-xs font-medium text-slate-500">{label}</p><b className="mt-1 block truncate text-base font-black text-slate-950">{value}</b></div>
      </div>
    </Card>
  );
}

function MiniValue({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-slate-50 px-3 py-2"><p className="text-[10px] text-slate-500">{label}</p><p className="mt-1 text-xs font-bold text-slate-800">{value}</p></div>;
}
