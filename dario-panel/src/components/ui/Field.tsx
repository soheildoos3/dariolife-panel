import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[14px] font-semibold text-slate-700">
        {label}{required && <span className="mr-1 text-rose-500" aria-hidden="true">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] leading-6 text-slate-500">{hint}</span>}
    </label>
  );
}

const control = 'min-h-11 w-full min-w-0 rounded-lg border border-[var(--dario-border)] bg-[var(--dario-surface)] px-3.5 py-2.5 text-[14px] text-[var(--dario-text)] outline-none transition duration-150 placeholder:text-slate-400 hover:border-slate-300 focus:border-[var(--dario-brand)] focus:ring-4 focus:ring-[var(--dario-brand-soft)] disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-500 aria-[invalid=true]:border-rose-300 aria-[invalid=true]:focus:ring-rose-100';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${control} ${props.className || ''}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${control} cursor-pointer ${props.className || ''}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${control} min-h-24 resize-y leading-7 ${props.className || ''}`} />;
}

export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex min-h-10 items-center gap-2.5 rounded-xl text-[13px] font-medium text-slate-700 outline-none focus-visible:ring-4 focus-visible:ring-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-sky-600' : 'bg-slate-300 group-hover:bg-slate-400'}`}>
        <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? '-translate-x-1 right-6' : 'right-1'}`} />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}
