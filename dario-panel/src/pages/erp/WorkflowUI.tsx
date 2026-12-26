import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { Button } from '../../components/ui/Button';
import { Input, Select, Textarea } from '../../components/ui/Field';
import { Card, CardHeader } from '../../components/ui/Page';
import { Tabs } from '../../components/ui/Tabs';
import { workflowApi, type WorkflowEntry } from '../../api/workflow';

export type Entry = WorkflowEntry;
export type FieldDef = {
  name: string;
  label: string;
  kind?: 'text' | 'date' | 'time' | 'number' | 'select' | 'search' | 'textarea';
  options?: { value: string; label: string; keywords?: string }[];
  required?: boolean;
  placeholder?: string;
  initial?: string;
  hint?: string;
};


function normalizeDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

export function jalaliToIso(value: string): string | null {
  const normalized = normalizeDigits(value).trim();
  const match = normalized.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
  if (!match) return null;
  const [jy, jm, jd] = match.slice(1).map(Number);
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31) return null;
  const formatter = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {
    year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC',
  });
  const start = Date.UTC(jy + 621, 2, 19);
  for (let offset = 0; offset < 370; offset += 1) {
    const date = new Date(start + offset * 86_400_000);
    const parts = Object.fromEntries(
      formatter.formatToParts(date)
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)]),
    ) as Record<string, number>;
    if (parts.year === jy && parts.month === jm && parts.day === jd) {
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    }
  }
  return null;
}

export function isoToJalali(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function isDateField(key: string) {
  return /(^date$|_on$|_date$|^due_on$|^effective_from$|^effective_to$|^transferred_on$|^paid_on$|^collected_on$|^settlement_date$|^ordered_on$)/.test(key);
}

export function FieldForm({
  title,
  fields,
  endpoint,
  postData,
  root = 'erp',
  method = 'POST',
}: {
  title: string;
  fields: FieldDef[];
  endpoint: (values: Entry) => string;
  postData?: (values: Entry) => Entry;
  root?: string;
  method?: 'POST' | 'PATCH';
}) {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const [searchValues, setSearchValues] = useState<Record<string, string>>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setSuccess(false);

    const formData = new FormData(event.currentTarget);
    const values: Entry = {};
    for (const field of fields) {
      const rawValue = String(formData.get(field.name) ?? '');
      const value = field.kind === 'date' && rawValue.trim() ? jalaliToIso(rawValue) : rawValue;
      if (field.kind === 'date' && rawValue.trim() && !value) {
        setMessage(`تاریخ «${field.label}» معتبر نیست. تاریخ را به شکل سال/ماه/روز شمسی وارد کنید.`);
        return;
      }
      values[field.name] = value ?? '';
      if (field.required !== false && !String(value ?? '').trim()) {
        setMessage(`فیلد «${field.label}» را تکمیل کنید.`);
        return;
      }
    }

    setLoading(true);
    try {
      const path = endpoint(values);
      const payload = postData ? postData(values) : values;
      const result = await workflowApi.submit(path, payload, method);
      setSuccess(true);
      setMessage(`ثبت موفق${result && typeof result === 'object' && 'id' in result ? ` · شناسه ${result.id}` : ' · درخواست پذیرفته شد'}`);
      await queryClient.invalidateQueries({ queryKey: [root] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'خطا در ثبت داده');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="dario-card space-y-4 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600">＋</span>
        <div className="min-w-0"><h3 className="text-[13px] font-extrabold text-slate-900">{title}</h3><p className="mt-1 text-[11px] leading-5 text-slate-400">فیلدهای ستاره‌دار الزامی‌اند. تاریخ‌ها را شمسی وارد کن؛ مبلغ‌ها با واحد پولی تنظیم‌شده در سیستم ثبت می‌شوند.</p></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {fields.map((field) => (
          <label key={field.name} className="block min-w-0 text-[11px] font-bold text-slate-600">
            <span className="mb-1.5 block">{field.label}{field.required !== false && <span className="mr-1 text-rose-500">*</span>}</span>
            {field.kind === 'search' ? (
              <SearchableSelect
                name={field.name}
                required={field.required !== false}
                value={searchValues[field.name] ?? field.initial ?? ''}
                onChange={(value) => setSearchValues((current) => ({ ...current, [field.name]: value }))}
                options={field.options || []}
                placeholder={field.placeholder || 'جستجو و انتخاب کنید'}
                searchPlaceholder="جستجو در گزینه‌ها…"
              />
            ) : field.kind === 'select' ? (
              <Select required={field.required !== false} name={field.name} defaultValue={field.initial ?? ''} className="mt-0 text-[13px] font-medium">
                <option value="">انتخاب کنید</option>
                {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            ) : field.kind === 'textarea' ? (
              <Textarea required={field.required !== false} name={field.name} defaultValue={field.initial} placeholder={field.placeholder} className="mt-0 text-[13px] leading-6" />
            ) : (
              <Input
                required={field.required !== false}
                name={field.name}
                type={field.kind === 'time' ? 'time' : field.kind === 'number' ? 'number' : 'text'}
                step={field.kind === 'number' ? 'any' : undefined}
                defaultValue={field.kind === 'date' ? (field.initial ? isoToJalali(field.initial) : '') : field.initial}
                placeholder={field.kind === 'date' ? (field.placeholder || '۱۴۰۵/۰۸/۱۸') : field.placeholder}
                inputMode={field.kind === 'date' ? 'numeric' : field.kind === 'number' ? 'decimal' : undefined}
                dir={field.kind === 'date' ? 'ltr' : undefined}
                className="mt-0 text-[13px] font-medium"
              />
            )}
            {field.hint && <span className="mt-1 block text-[10px] font-normal leading-5 text-slate-400">{field.hint}</span>}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
        <Button type="submit" loading={loading} size="md">
          {loading ? 'در حال ثبت…' : 'ثبت اطلاعات'}
        </Button>
        {message && <span role={success ? 'status' : 'alert'} className={`text-[11px] leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
      </div>
    </form>
  );
}

export function Records({ title, items, columns, loading = false, error = false }: { title: string; items: Entry[] | undefined; columns: { key: string; label: string }[]; loading?: boolean; error?: boolean }) {
  return (
    <Card>
      <CardHeader
        title={title}
        action={<span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-500">{items?.length ?? 0} رکورد</span>}
      />
      <div className="max-h-[460px] overflow-auto">
        <table className="min-w-full text-right text-xs">
          <thead className="sticky top-0 bg-slate-50"><tr>{columns.map((column) => <th key={column.key} className="whitespace-nowrap px-3 py-3 text-[10px] font-extrabold text-slate-500 sm:px-4">{column.label}</th>)}</tr></thead>
          <tbody>{items?.map((item, index) => (
            <tr key={String(item.id ?? index)} className="border-t border-slate-100">
              {columns.map((column) => {
                const raw = item[column.key];
                const display = isDateField(column.key) && typeof raw === 'string'
                  ? isoToJalali(raw.slice(0, 10)) || raw
                  : typeof raw === 'object' ? JSON.stringify(raw) : String(raw ?? '—');
                return <td key={column.key} className="max-w-64 px-3 py-3.5 text-[11px] text-slate-700 sm:px-4">{display}</td>;
              })}
            </tr>
          ))}</tbody>
        </table>
        {loading && <p role="status" className="dario-records-state p-6 text-center text-sm">در حال دریافت اطلاعات…</p>}
        {!loading && error && <p role="alert" className="dario-records-state is-error p-6 text-center text-sm">دریافت اطلاعات ناموفق بود. اتصال را بررسی و صفحه را دوباره بارگذاری کن.</p>}
        {!loading && !error && !items?.length && <p className="dario-records-state p-6 text-center text-sm">رکوردی برای نمایش نیست.</p>}
      </div>
    </Card>
  );
}

export function SectionTabs({ active, onChange, tabs }: { active: string; onChange: (value: string) => void; tabs: { id: string; label: string }[] }) {
  return <Tabs value={active} onChange={onChange} items={tabs} />;
}

const localDate = new Date();
const tehranTodayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(localDate);
const tehranTodayPart = (type: string) => tehranTodayParts.find((part) => part.type === type)?.value || '';
export const today = `${tehranTodayPart('year')}-${tehranTodayPart('month')}-${tehranTodayPart('day')}`;
export const idField = (label = 'شناسه رکورد', name = 'id'): FieldDef => ({ name, label, kind: 'number' });
export const moneyField = (label = 'مبلغ', name = 'amount'): FieldDef => ({ name, label, kind: 'number', hint: 'مبلغ را با واحد پولی تنظیم‌شده در سیستم وارد کن.' });
export const dateField = (label = 'تاریخ', name = 'date', required = true): FieldDef => ({ name, label, kind: 'date', initial: today, required, placeholder: '۱۴۰۵/۰۸/۱۸', hint: 'تاریخ شمسی را به شکل سال/ماه/روز وارد کنید؛ پیش‌فرض امروز است.' });
