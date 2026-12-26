import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

export function Modal({ open, onClose, title, description, children, size = 'lg' }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  size?: 'md' | 'lg' | 'xl';
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusInitial = () => {
      const focusable = panelRef.current?.querySelector<HTMLElement>(focusableSelector);
      focusable?.focus();
    };
    const focusTimer = window.setTimeout(focusInitial, 0);

    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(focusableSelector);
      const focusable = nodes ? Array.from(nodes).filter((node) => node.offsetWidth > 0 || node.offsetHeight > 0) : [];
      if (!focusable.length) {
        event.preventDefault();
        panelRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panelRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', listener);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', listener);
      document.body.style.overflow = previousOverflow;
      if (previous?.isConnected) previous.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const width = { md: 'max-w-xl', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6">
      <button type="button" className="absolute inset-0 cursor-default bg-slate-950/60 backdrop-blur-[3px]" aria-label="بستن پنجره" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`relative z-10 flex max-h-[94dvh] w-full ${width} flex-col overflow-hidden rounded-t-2xl border border-[var(--dario-border)] bg-[var(--dario-surface)] shadow-[var(--dario-shadow-modal)] outline-none sm:max-h-[90vh] sm:rounded-2xl`}
      >
        <div className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-4 border-b border-[var(--dario-border)] bg-[var(--dario-surface)] px-4 py-4 backdrop-blur sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-black text-[var(--dario-text)]">{title}</h2>
            {description && <p id={descriptionId} className="mt-1.5 text-[11px] leading-6 text-slate-500 sm:text-xs">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-slate-500 outline-none transition hover:bg-slate-100 hover:text-slate-950 focus-visible:ring-4 focus-visible:ring-sky-100" aria-label="بستن">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="panel-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6">{children}</div>
      </div>
    </div>
  );
}
