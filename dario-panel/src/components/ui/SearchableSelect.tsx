import { Check, ChevronsUpDown, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

export type SearchableOption = {
  value: string | number;
  label: string;
  keywords?: string;
  disabled?: boolean;
};

type Props = {
  value: string | number | null | undefined;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  name?: string;
  className?: string;
};

function normalize(value: string) {
  return value
    .toLocaleLowerCase('fa-IR')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'انتخاب کنید',
  searchPlaceholder = 'جستجو با نام، کد یا مشخصات…',
  emptyText = 'نتیجه‌ای پیدا نشد.',
  disabled = false,
  required = false,
  clearable = true,
  name,
  className = '',
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find((option) => String(option.value) === String(value ?? ''));

  useEffect(() => {
    if (!open) setQuery('');
    setActiveIndex(0);
  }, [value, open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = normalize(query);
    if (!needle) return options;
    return options.filter((option) => normalize(`${option.label} ${option.keywords || ''}`).includes(needle));
  }, [options, query]);

  const choose = (option: SearchableOption) => {
    if (option.disabled) return;
    onChange(String(option.value));
    setOpen(false);
    setQuery('');
  };

  const optionId = (index: number) => `${listId}-option-${index}`;

  return (
    <div ref={root} className={`relative min-w-0 ${className}`}>
      <input type="hidden" name={name} value={value ?? ''} required={required} readOnly />
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-label={selected?.label || placeholder}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((current) => !current);
          window.setTimeout(() => input.current?.focus(), 0);
        }}
        className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] px-3.5 py-2.5 text-right text-[13px] text-[var(--dario-text)] shadow-[var(--dario-shadow-card)] outline-none transition hover:border-slate-300 focus:border-[var(--dario-accent)] focus:ring-4 focus:ring-[var(--dario-accent-soft)] disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 ${selected && clearable && !disabled ? 'pl-16' : ''}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selected ? 'font-semibold' : 'text-slate-400'}`}>{selected?.label || placeholder}</span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {selected && clearable && !disabled && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute left-9 top-1/2 z-[1] grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          aria-label="پاک کردن انتخاب"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {open && !disabled && (
        <div className="absolute z-[80] mt-2 w-full min-w-[min(280px,85vw)] overflow-hidden rounded-2xl border border-[var(--dario-border)] bg-[var(--dario-surface)] shadow-xl shadow-slate-900/10">
          <div className="border-b border-slate-100 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                ref={input}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setOpen(false);
                    root.current?.querySelector<HTMLButtonElement>('button')?.focus();
                  } else if (event.key === 'ArrowDown' && filtered.length) {
                    event.preventDefault();
                    setActiveIndex((index) => Math.min(index + 1, filtered.length - 1));
                  } else if (event.key === 'ArrowUp' && filtered.length) {
                    event.preventDefault();
                    setActiveIndex((index) => Math.max(index - 1, 0));
                  } else if (event.key === 'Enter' && filtered[activeIndex] && !filtered[activeIndex].disabled) {
                    event.preventDefault();
                    choose(filtered[activeIndex]);
                  }
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-controls={listId}
                aria-activedescendant={filtered[activeIndex] ? optionId(activeIndex) : undefined}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-9 pl-3 text-[13px] outline-none transition placeholder:text-slate-400 focus:border-[var(--dario-accent)] focus:bg-[var(--dario-surface)] focus:ring-4 focus:ring-[var(--dario-accent-soft)]"
              />
            </div>
          </div>
          <div id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-slate-400">{emptyText}</p>
            ) : filtered.map((option, index) => {
              const active = String(option.value) === String(value ?? '');
              return (
                <button
                  key={String(option.value)}
                  id={optionId(index)}
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={option.disabled}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                  className={`flex w-full items-start gap-2 rounded-xl px-3 py-2.5 text-right text-[13px] transition ${active ? 'bg-sky-50 text-sky-900' : index === activeIndex ? 'bg-slate-100 text-slate-950' : 'text-slate-700 hover:bg-slate-50'} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  <span className="min-w-0 flex-1 leading-6">{option.label}</span>
                  {active && <Check className="mt-1 h-4 w-4 shrink-0 text-sky-600" />}
                </button>
              );
            })}
          </div>
          <div className="border-t border-slate-100 px-3 py-2 text-[10px] text-slate-400">{filtered.length} نتیجه · با ↑ و ↓ انتخاب کنید</div>
        </div>
      )}
    </div>
  );
}
