import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock3, RotateCcw } from 'lucide-react';
import { Field, Input, Select } from './Field';

type Parts = { year: number; month: number; day: number };
const monthNames = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const persianFormatter = new Intl.DateTimeFormat('en-US-u-ca-persian', {
  year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC',
});
const tehranFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
});
const tehranTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function partsMap(formatter: Intl.DateTimeFormat, value: Date) {
  return Object.fromEntries(formatter.formatToParts(value).map(part => [part.type, part.value]));
}
export function currentTehranDateTime() {
  const now = new Date();
  const d = partsMap(tehranFormatter, now);
  const t = partsMap(tehranTimeFormatter, now);
  return {
    date: `${d.year}-${d.month}-${d.day}`,
    time: `${t.hour}:${t.minute}`,
  };
}
function jalaliParts(iso: string): Parts {
  const [y,m,d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const p = partsMap(persianFormatter, date);
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day) };
}
function compare(a: Parts, b: Parts) {
  return a.year !== b.year ? a.year - b.year : a.month !== b.month ? a.month - b.month : a.day - b.day;
}
function isoFromJalali(year: number, month: number, day: number): string | null {
  const target = { year, month, day };
  const dayMs = 86_400_000;
  let low = Math.floor(Date.UTC(year + 620, 0, 1, 12) / dayMs);
  let high = Math.floor(Date.UTC(year + 623, 0, 1, 12) / dayMs);
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const date = new Date(mid * dayMs);
    const p = partsMap(persianFormatter, date);
    const current = { year: Number(p.year), month: Number(p.month), day: Number(p.day) };
    const cmp = compare(current, target);
    if (cmp === 0) {
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')}`;
    }
    if (cmp < 0) low = mid + 1; else high = mid - 1;
  }
  return null;
}
function monthLength(year: number, month: number) {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isoFromJalali(year, 12, 30) ? 30 : 29;
}
function faDigits(value: string | number) {
  return String(value).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}
function parseJalali(value: string): string | null {
  const normalized = value.trim()
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const match = normalized.match(/^(\d{4})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year < 1300 || year > 1500 || month < 1 || month > 12 || day < 1 || day > monthLength(year, month)) return null;
  return isoFromJalali(year, month, day);
}


export function tehranDateTimeFromIso(value: string | null | undefined) {
  if (!value) return currentTehranDateTime();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return currentTehranDateTime();
  const d = partsMap(tehranFormatter, parsed);
  const t = partsMap(tehranTimeFormatter, parsed);
  return { date: `${d.year}-${d.month}-${d.day}`, time: `${t.hour}:${t.minute}` };
}

export function tehranDateTimeIso(date: string, time: string) {
  // Iran uses UTC+03:30 year-round. Preserve the selected Tehran wall-clock time.
  return `${date}T${time || '00:00'}:00+03:30`;
}

export function PersianDateTimeField({
  date, time, onDateChange, onTimeChange, onValidityChange, label = 'تاریخ شمسی عملیات',
}: {
  date: string; time: string; onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void; onValidityChange?: (valid: boolean) => void;
  label?: string;
}) {
  const today = useMemo(() => jalaliParts(currentTehranDateTime().date), []);
  const parts = useMemo(() => jalaliParts(date), [date]);
  const [draft, setDraft] = useState(`${parts.year}/${String(parts.month).padStart(2,'0')}/${String(parts.day).padStart(2,'0')}`);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    const p = jalaliParts(date);
    setDraft(`${p.year}/${String(p.month).padStart(2,'0')}/${String(p.day).padStart(2,'0')}`);
    setInvalid(false);
    onValidityChange?.(true);
  }, [date]);
  const years = Array.from({ length: Math.max(1, today.year + 3 - 1300) }, (_, i) => today.year + 2 - i);
  function choose(year: number, month: number, day: number) {
    const safeDay = Math.min(day, monthLength(year, month));
    const next = isoFromJalali(year, month, safeDay);
    if (!next) return;
    setDraft(`${year}/${String(month).padStart(2,'0')}/${String(safeDay).padStart(2,'0')}`);
    setInvalid(false);
    onValidityChange?.(true);
    onDateChange(next);
  }
  function resetToday() {
    const current = currentTehranDateTime();
    onDateChange(current.date);
    onTimeChange(current.time);
    setDraft((() => { const p = jalaliParts(current.date); return `${p.year}/${String(p.month).padStart(2,'0')}/${String(p.day).padStart(2,'0')}`; })());
    setInvalid(false);
    onValidityChange?.(true);
  }
  function typeDate(value: string) {
    setDraft(value);
    const parsed = parseJalali(value);
    const valid = !!parsed;
    setInvalid(!valid);
    onValidityChange?.(valid);
    if (parsed) onDateChange(parsed);
  }
  return <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 text-sm font-bold text-slate-800"><CalendarDays className="h-4 w-4 text-sky-700"/>{label}</div><button type="button" onClick={resetToday} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"><RotateCcw className="h-3.5 w-3.5"/>امروز</button></div>
    <div className="rounded-xl border border-sky-200 bg-white p-2"><span className="mb-1 block text-[11px] font-semibold text-slate-500">تاریخ شمسی را وارد کنید (قابل تغییر)</span>
    <Input value={draft} onChange={e => typeDate(e.target.value)} dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۰۸/۱۷" aria-invalid={invalid} className="text-center font-mono"/>
    {invalid && <p className="text-xs font-medium text-rose-600">تاریخ شمسی معتبر نیست؛ قالب صحیح سال/ماه/روز است.</p>}
    </div>
    <div className="grid grid-cols-3 gap-2" dir="rtl">
      <Select value={parts.day} onChange={e => choose(parts.year, parts.month, Number(e.target.value))}>
        {Array.from({ length: monthLength(parts.year, parts.month) }, (_, i) => i + 1).map(day => <option key={day} value={day}>{faDigits(day)}</option>)}
      </Select>
      <Select value={parts.month} onChange={e => choose(parts.year, Number(e.target.value), parts.day)}>
        {monthNames.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </Select>
      <Select value={parts.year} onChange={e => choose(Number(e.target.value), parts.month, parts.day)}>
        {years.map(year => <option key={year} value={year}>{faDigits(year)}</option>)}
      </Select>
    </div>
    <Field label="ساعت عملیات (به وقت تهران)">
      <div className="relative"><Clock3 className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400"/><Input type="time" dir="ltr" className="pr-9" value={time} onChange={e => onTimeChange(e.target.value)} required/></div>
    </Field>
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">تاریخ پیش‌فرض امروز است. اگر ورود یا خروج کالا مربوط به روزهای قبل است، تاریخ واقعی همان عملیات را اینجا وارد کنید. تاریخ ثبت در نرم‌افزار جداگانه برای حسابرسی نگهداری می‌شود.</p>
  </div>;
}
