import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, RotateCcw } from 'lucide-react';
import { Button } from './Button';
import { Input, Select } from './Field';

type Parts = { year: number; month: number; day: number };
const monthNames = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const persianFormatter = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC',
});
const tehranDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
});

function todayIso() {
  const parts = Object.fromEntries(tehranDateFormatter.formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function toFaDigits(value: string | number) {
  return String(value).replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
}
function normalizeDigits(value: string) {
  return value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}
function jalaliPartsFromIso(iso: string): Parts {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  const parts = Object.fromEntries(persianFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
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
    const middle = Math.floor((low + high) / 2);
    const date = new Date(middle * dayMs);
    const parts = Object.fromEntries(persianFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    const current = { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
    const result = compare(current, target);
    if (result === 0) return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    if (result < 0) low = middle + 1;
    else high = middle - 1;
  }
  return null;
}
function monthLength(year: number, month: number) {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return isoFromJalali(year, 12, 30) ? 30 : 29;
}
function parseJalali(value: string) {
  const match = normalizeDigits(value).trim().match(/^(\d{4})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{1,2})$/);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 1300 || year > 1500 || month < 1 || month > 12 || day < 1 || day > monthLength(year, month)) return null;
  return isoFromJalali(year, month, day);
}

export function PersianDateSelect({
  value,
  onChange,
  allowEmpty = false,
  onValidityChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  allowEmpty?: boolean;
  onValidityChange?: (valid: boolean) => void;
}) {
  const today = useMemo(() => jalaliPartsFromIso(todayIso()), []);
  const activeIso = value || todayIso();
  const parts = jalaliPartsFromIso(activeIso);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const maxYear = Math.max(today.year + 2, parts.year);
  const years = Array.from({ length: Math.max(1, maxYear + 1 - 1300) }, (_, index) => maxYear - index);

  useEffect(() => {
    const p = value ? jalaliPartsFromIso(value) : null;
    setDraft(p ? toFaDigits(`${p.year}/${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}`) : '');
    setInvalid(false);
    onValidityChange?.(true);
  }, [value, onValidityChange]);

  function choose(year: number, month: number, day: number) {
    const safeDay = Math.min(day, monthLength(year, month));
    const iso = isoFromJalali(year, month, safeDay);
    if (!iso) { setInvalid(true); onValidityChange?.(false); return; }
    setDraft(toFaDigits(`${year}/${String(month).padStart(2, '0')}/${String(safeDay).padStart(2, '0')}`));
    setInvalid(false);
    onValidityChange?.(true);
    onChange(iso);
  }

  if (allowEmpty && !value) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={() => { onValidityChange?.(true); onChange(todayIso()); }}><CalendarDays className="h-4 w-4" /> انتخاب تاریخ</Button>
        <span className="text-xs text-[var(--dario-muted)]">موعدی انتخاب نشده است.</span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--dario-muted)]">تاریخ شمسی · سال/ماه/روز</span>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => choose(today.year, today.month, today.day)}><RotateCcw className="h-3.5 w-3.5" /> امروز</Button>
          {allowEmpty && <Button type="button" size="sm" variant="ghost" onClick={() => { setInvalid(false); onValidityChange?.(true); onChange(null); }}>پاک کردن</Button>}
        </div>
      </div>
      <Input value={draft || toFaDigits(`${parts.year}/${String(parts.month).padStart(2, '0')}/${String(parts.day).padStart(2, '0')}`)} onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const parsed = parseJalali(next);
        setInvalid(!parsed);
        onValidityChange?.(!!parsed);
        if (parsed) onChange(parsed);
      }} dir="ltr" inputMode="numeric" placeholder="۱۴۰۵/۱۰/۰۵" aria-invalid={invalid} className="text-center font-mono" />
      {invalid && <p className="text-xs text-[var(--dario-danger-text)]">تاریخ شمسی معتبر نیست؛ نمونه صحیح: ۱۴۰۵/۱۰/۰۵</p>}
      <div className="grid grid-cols-3 gap-2" dir="rtl">
        <Select value={parts.day} onChange={(event) => choose(parts.year, parts.month, Number(event.target.value))}>
          {Array.from({ length: monthLength(parts.year, parts.month) }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{toFaDigits(day)}</option>)}
        </Select>
        <Select value={parts.month} onChange={(event) => choose(parts.year, Number(event.target.value), parts.day)}>
          {monthNames.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
        </Select>
        <Select value={parts.year} onChange={(event) => choose(Number(event.target.value), parts.month, parts.day)}>
          {years.map((year) => <option key={year} value={year}>{toFaDigits(year)}</option>)}
        </Select>
      </div>
    </div>
  );
}
