import { LoaderCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'soft';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'bg-[var(--dario-brand)] text-[var(--dario-on-brand)] shadow-sm hover:bg-[var(--dario-brand-hover)] focus-visible:ring-sky-200',
  secondary: 'border border-[var(--dario-border)] bg-[var(--dario-surface)] text-[var(--dario-text-secondary)] hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 focus-visible:ring-slate-200',
  danger: 'bg-[var(--dario-danger)] text-[var(--dario-on-danger)] shadow-sm hover:brightness-95 focus-visible:ring-rose-200',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 focus-visible:ring-slate-200',
  soft: 'border border-sky-200 bg-sky-50 text-sky-800 hover:border-sky-300 hover:bg-sky-100 focus-visible:ring-sky-100',
};

const sizes: Record<Size, string> = {
  sm: 'min-h-9 rounded-lg px-3 py-1.5 text-xs',
  md: 'min-h-11 rounded-lg px-4 py-2 text-[14px]',
  lg: 'min-h-12 rounded-lg px-5 py-2.5 text-sm',
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  disabled,
  type,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; children: ReactNode }) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex shrink-0 items-center justify-center gap-2 font-bold outline-none transition duration-200 focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-50 active:scale-[.98] ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {loading && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
