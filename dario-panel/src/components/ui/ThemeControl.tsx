import { useEffect, useRef, useState } from 'react';
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { applyThemeMode, getThemeMode, saveThemeMode, type ThemeMode } from '../../lib/theme';

const options: { value: ThemeMode; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'روشن', icon: Sun },
  { value: 'dark', label: 'تاریک', icon: Moon },
  { value: 'system', label: 'هماهنگ با دستگاه', icon: Monitor },
];

export function ThemeControl() {
  const [mode, setMode] = useState<ThemeMode>(getThemeMode);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor;

  useEffect(() => {
    applyThemeMode(mode);
    saveThemeMode(mode);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemChange = () => {
      if (mode === 'system') applyThemeMode('system');
    };
    media.addEventListener?.('change', onSystemChange);
    return () => media.removeEventListener?.('change', onSystemChange);
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        className="dario-theme-trigger"
        onClick={() => setOpen((value) => !value)}
        aria-label="تنظیم پوسته پنل"
        aria-haspopup="menu"
        aria-expanded={open}
        title="تنظیم پوسته پنل"
      >
        <ThemeIcon className="h-[18px] w-[18px]" />
      </button>
      {open && (
        <div className="dario-theme-menu absolute left-0 top-[calc(100%+8px)] z-50 w-48 p-2" role="menu" aria-label="انتخاب پوسته">
          <p className="px-2 pb-1 pt-1 text-[11px] font-semibold text-slate-500">ظاهر پنل</p>
          {options.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={mode === option.value}
                className="dario-theme-option"
                onClick={() => {
                  setMode(option.value);
                  setOpen(false);
                }}
              >
                <span className="flex items-center gap-2"><Icon className="h-4 w-4" />{option.label}</span>
                {mode === option.value && <span aria-hidden="true" className="text-xs">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
