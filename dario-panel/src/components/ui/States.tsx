import { Inbox, LoaderCircle, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';

export function LoadingState({ label = 'در حال دریافت اطلاعات…' }: { label?: string }) {
  return (
    <div className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-2xl border border-[var(--dario-border)] bg-[var(--dario-surface)]/80 px-5 py-8 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-sky-50 text-sky-700">
        <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
      </span>
      <span className="text-[13px] font-semibold text-slate-500">{label}</span>
    </div>
  );
}

export function EmptyState({ title = 'اطلاعاتی ثبت نشده', description, action }: { title?: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--dario-border)] bg-[var(--dario-surface)]/70 p-7 text-center sm:p-8">
      <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-slate-100 bg-white text-slate-400 shadow-sm">
        <Inbox className="h-5 w-5" />
      </span>
      <p className="text-[13px] font-extrabold text-slate-800">{title}</p>
      {description && <p className="mt-1.5 max-w-md text-[12px] leading-6 text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'خطایی در دریافت اطلاعات رخ داد';
  return (
    <div role="alert" className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-rose-100 bg-rose-50/70 p-7 text-center sm:p-8">
      <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-white text-rose-500 shadow-sm">
        <TriangleAlert className="h-5 w-5" />
      </span>
      <p className="text-[13px] font-extrabold text-rose-900">دریافت اطلاعات ناموفق بود</p>
      <p className="mt-1 max-w-xl text-[12px] leading-6 text-rose-700">{message}</p>
      {onRetry && <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={onRetry}>تلاش دوباره</Button>}
    </div>
  );
}
