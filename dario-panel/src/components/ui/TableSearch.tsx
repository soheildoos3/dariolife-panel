import { Search, X } from 'lucide-react';
import { Input } from './Field';

export function TableSearch({ value, onChange, placeholder = 'جستجو بر اساس نام محصول، کد یا سریال…' }: {
  value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  return <div className="relative w-full max-w-xl">
    <Search aria-hidden="true" className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />
    <Input type="search" dir="auto" aria-label="جستجو" value={value}
      onChange={e => onChange(e.target.value)} placeholder={placeholder} className="pr-10 pl-10" />
    {value && <button type="button" aria-label="پاک کردن جستجو" onClick={() => onChange('')}
      className="absolute left-2 top-1.5 grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
      <X className="h-4 w-4" />
    </button>}
  </div>;
}
