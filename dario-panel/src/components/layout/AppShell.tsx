import { useEffect, useState, type ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

const SIDEBAR_STORAGE_KEY = 'dario.sidebar.collapsed';

function getSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function AppShell({ children }: { children: ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(getSidebarCollapsed);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // Collapsing remains available for the current session if storage is unavailable.
    }
  }, [sidebarCollapsed]);

  return (
    <div className="min-h-screen min-h-[100dvh] bg-[var(--dario-page-bg)] text-[var(--dario-text)]">
      <a
        href="#main-content"
        className="sr-only z-[100] rounded-lg bg-[var(--dario-brand)] px-4 py-2 text-[var(--dario-on-brand)] focus:not-sr-only focus:fixed focus:right-4 focus:top-4"
      >
        رفتن به محتوای اصلی
      </a>
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
      />
      <div className={`min-h-screen min-h-[100dvh] min-w-0 transition-[margin] duration-200 ${sidebarCollapsed ? 'lg:mr-[5.5rem]' : 'lg:mr-72'}`}>
        <Topbar
          onMenu={() => setSidebarOpen(true)}
          menuOpen={sidebarOpen}
        />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto min-h-[calc(100dvh-4.5rem)] w-full max-w-[1600px] min-w-0 px-3 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] outline-none sm:px-5 sm:py-7 lg:px-8 lg:py-8"
        >
          {children}
        </main>
        <footer className="mx-auto flex max-w-[1600px] items-center justify-between gap-3 px-4 pb-5 pt-1 text-[11px] text-slate-400 sm:px-6 lg:px-8">
          <span>© {new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date())} Dario Operations Suite</span>
          <span className="hidden sm:inline">مدیریت یکپارچه عملیات کسب‌وکار</span>
        </footer>
      </div>
    </div>
  );
}
