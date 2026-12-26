import { useQuery } from '@tanstack/react-query';
import { Command, Menu, Search, Wifi, WifiOff, X, UserRound, CalendarDays } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { panelNavigation, canAccessNavigation } from '../../config/navigation';
import { systemApi } from '../../api/system';
import { ThemeControl } from '../ui/ThemeControl';

export function Topbar({ onMenu, menuOpen = false }: { onMenu: () => void; menuOpen?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { auth, can } = useAuth();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const isAdmin = !!auth && (auth.user.is_superuser || auth.user.role?.code === 'admin');

  const health = useQuery({
    queryKey: ['system', 'health'],
    queryFn: systemApi.health,
    retry: false,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const visibleRoutes = useMemo(
    () => panelNavigation.filter((item) => canAccessNavigation(item, can, isAdmin)),
    [can, isAdmin],
  );
  const currentRoute = [...panelNavigation]
    .sort((a, b) => b.to.length - a.to.length)
    .find((item) => item.to === '/' ? location.pathname === '/' : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`));
  const title = location.pathname.startsWith('/catalog/products/')
    ? 'جزئیات محصول'
    : location.pathname.startsWith('/quality/scan/')
      ? 'بررسی کیفیت محصول'
      : currentRoute?.label || 'Dario';
  const matches = useMemo(
    () => query.trim()
      ? visibleRoutes.filter((item) => item.label.toLocaleLowerCase('fa').includes(query.trim().toLocaleLowerCase('fa')))
      : [],
    [query, visibleRoutes],
  );
  const online = health.isSuccess && health.data.status === 'ok';
  const today = useMemo(
    () => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()),
    [],
  );
  const initials = auth?.user.full_name?.trim().slice(0, 1) || 'D';

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setQuery('');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setQuery('');
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        boxRef.current?.querySelector('input')?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    setQuery('');
  }, [location.pathname]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const openMatch = (index: number) => {
    const item = matches[index];
    if (!item) return;
    navigate(item.to);
    setQuery('');
  };

  return (
    <header className="dario-topbar">
      <div className="mx-auto flex h-[4.5rem] max-w-[1600px] items-center gap-2.5 px-3 sm:px-5 lg:px-8">
        <button
          type="button"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-600 outline-none transition hover:bg-slate-100 hover:text-slate-950 focus-visible:ring-4 focus-visible:ring-sky-100 lg:hidden"
          onClick={onMenu}
          aria-label="باز کردن منوی اصلی"
          aria-controls="panel-sidebar"
          aria-expanded={menuOpen}
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="hidden min-w-[10.5rem] shrink-0 lg:block">
          <p className="truncate text-[11px] font-medium text-slate-500">{currentRoute?.group || 'فضای مدیریت'}</p>
          <p className="mt-0.5 truncate text-[14px] font-semibold text-slate-900">{title}</p>
        </div>

        <div ref={boxRef} className="relative mx-auto min-w-0 w-full max-w-2xl">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && matches.length) {
                event.preventDefault();
                setActiveIndex((index) => (index + 1) % matches.length);
              } else if (event.key === 'ArrowUp' && matches.length) {
                event.preventDefault();
                setActiveIndex((index) => (index - 1 + matches.length) % matches.length);
              } else if (event.key === 'Enter' && matches.length) {
                event.preventDefault();
                openMatch(activeIndex);
              }
            }}
            placeholder="جستجو و رفتن به بخش موردنظر…"
            aria-label="جستجو در بخش‌های پنل"
            aria-expanded={!!query.trim()}
            aria-controls="panel-search-results"
            autoComplete="off"
            className="dario-topbar-search h-11 w-full pr-10 pl-10 text-[14px] font-medium outline-none transition placeholder:font-normal placeholder:text-slate-400"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="absolute left-2.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="پاک کردن جستجو">
              <X className="h-4 w-4" />
            </button>
          )}
          {!query && (
            <span className="pointer-events-none absolute left-3 top-1/2 hidden -translate-y-1/2 items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-400 md:flex">
              <Command className="h-3 w-3" /> K
            </span>
          )}

          {query.trim() && (
            <div id="panel-search-results" role="listbox" className="dario-search-results absolute top-[calc(100%+9px)] z-40 w-full overflow-hidden p-2">
              <div className="flex items-center justify-between px-3 pb-2 pt-1">
                <span className="text-[10px] font-bold text-slate-400">بخش‌های در دسترس</span>
                <span className="text-[10px] text-slate-400">↑ ↓ برای انتخاب · Enter برای ورود</span>
              </div>
              {matches.length > 0 ? matches.map((item, index) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.to}
                    type="button"
                    role="option"
                    aria-selected={activeIndex === index}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => openMatch(index)}
                    className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-right text-[13px] font-bold transition ${activeIndex === index ? 'bg-slate-100 text-slate-950' : 'text-slate-700 hover:bg-slate-50'}`}
                  >
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-white text-slate-500 shadow-sm"><Icon className="h-4 w-4" /></span>
                    <span className="flex-1">{item.label}</span>
                    <span className="text-[10px] font-medium text-slate-400">باز کردن</span>
                  </button>
                );
              }) : (
                <div className="px-3 py-6 text-center text-[13px] text-slate-500">بخشی با این عنوان در دسترس نیست.</div>
              )}
            </div>
          )}
        </div>

        <ThemeControl />

        <div className="hidden shrink-0 items-center gap-2 rounded-xl px-2.5 py-2 xl:flex">
          <CalendarDays className="h-4 w-4 text-slate-400" />
          <span className="text-[11px] font-semibold text-slate-500">{today}</span>
        </div>

        <div
          title={online ? `اتصال برقرار${health.data?.version ? ` · API ${health.data.version}` : ''}` : health.isLoading ? 'در حال بررسی اتصال سرویس' : 'اتصال سرویس در دسترس نیست'}
          className={`hidden shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-[11px] font-bold sm:flex ${online ? 'border-emerald-200/80 bg-emerald-50/80 text-emerald-700' : health.isLoading ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-rose-200 bg-rose-50 text-rose-700'}`}
        >
          {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {online ? 'سرویس متصل' : health.isLoading ? 'بررسی اتصال' : 'عدم اتصال'}
        </div>

        <div className="hidden shrink-0 items-center gap-2.5 border-r border-slate-100 pr-3 md:flex">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-100 text-[13px] font-black text-slate-700">{initials}</span>
          <div className="hidden min-w-0 xl:block">
            <p className="max-w-28 truncate text-[11px] font-extrabold text-slate-800">{auth?.user.full_name}</p>
            <p className="mt-0.5 max-w-28 truncate text-[10px] text-slate-400">{auth?.user.role?.name || (auth?.user.is_superuser ? 'مدیر کل' : 'کاربر پنل')}</p>
          </div>
          <UserRound className="h-4 w-4 text-slate-300 xl:hidden" />
        </div>
      </div>
    </header>
  );
}
