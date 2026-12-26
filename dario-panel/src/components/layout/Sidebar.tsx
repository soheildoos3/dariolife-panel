import { ChevronLeft, LogOut, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { canAccessNavigation, panelNavigation } from '../../config/navigation';

export function Sidebar({
  open,
  onClose,
  collapsed,
  onToggleCollapsed,
}: {
  open: boolean;
  onClose: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const { auth, can, logout } = useAuth();
  const location = useLocation();
  const closeRef = useRef(onClose);
  const isAdmin = !!auth && (auth.user.is_superuser || auth.user.role?.code === 'admin');

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) closeRef.current();
  }, [location.pathname]);

  const items = panelNavigation.filter((item) => canAccessNavigation(item, can, isAdmin));
  const groups = [...new Set(items.map((item) => item.group))];
  const initials = auth?.user.full_name?.trim().slice(0, 1) || 'D';
  const roleName = auth?.user.role?.name || (auth?.user.is_superuser ? 'مدیر کل' : 'کاربر پنل');

  return (
    <>
      <button
        type="button"
        aria-label="بستن منو"
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        className={`fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-[2px] transition-opacity duration-200 lg:hidden ${open ? 'visible opacity-100' : 'invisible opacity-0'}`}
        onClick={onClose}
      />
      <aside
        id="panel-sidebar"
        aria-label="منوی اصلی پنل"
        className={`dario-sidebar fixed inset-y-0 right-0 z-50 flex w-[min(19rem,88vw)] flex-col transition-[transform,width] duration-200 ease-out ${collapsed ? 'is-collapsed lg:w-[5.5rem]' : 'lg:w-72'} lg:translate-x-0 ${open ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <div className="dario-sidebar-header">
          <div className="dario-sidebar-brand">
            <span className="dario-sidebar-logo" aria-hidden="true">D</span>
            <div className={collapsed ? 'lg:hidden' : ''}>
              <p className="dario-sidebar-title">Dario</p>
              <p className="dario-sidebar-subtitle">OPERATIONS SUITE</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="dario-sidebar-toggle"
            aria-label={collapsed ? 'باز کردن نوار کناری' : 'جمع کردن نوار کناری'}
            aria-pressed={collapsed}
            title={collapsed ? 'باز کردن نوار کناری' : 'جمع کردن نوار کناری'}
          >
            {collapsed ? <PanelRightOpen className="h-4 w-4" /> : <PanelRightClose className="h-4 w-4" />}
          </button>
          <button type="button" onClick={onClose} className="dario-sidebar-close lg:hidden" aria-label="بستن منو">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="dario-sidebar-nav panel-scrollbar" aria-label="دسترسی به بخش‌ها">
          {groups.map((group) => (
            <div key={group} className="dario-sidebar-group">
              <p className={`dario-sidebar-group-label ${collapsed ? 'lg:hidden' : ''}`}>{group}</p>
              <div className="space-y-1">
                {items.filter((item) => item.group === group).map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === '/' || to === '/sales'}
                    onClick={onClose}
                    title={collapsed ? label : undefined}
                    aria-label={label}
                    className={({ isActive }) => `dario-sidebar-link ${isActive ? 'is-active' : ''} ${collapsed ? 'lg:justify-center lg:px-2' : ''}`}
                  >
                    <span className="dario-sidebar-icon">
                      <Icon className="h-[17px] w-[17px]" strokeWidth={1.9} />
                    </span>
                    <span className={`dario-sidebar-label ${collapsed ? 'lg:hidden' : ''}`}>{label}</span>
                    <ChevronLeft className={`dario-sidebar-chevron h-4 w-4 ${collapsed ? 'hidden' : ''}`} aria-hidden="true" />
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-white/10 p-3 pb-[max(.85rem,env(safe-area-inset-bottom))]">
          <div className={`dario-sidebar-user ${collapsed ? 'lg:justify-center lg:px-1' : ''}`}>
            <span className="dario-sidebar-avatar">{initials}</span>
            <div className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : ''}`}>
              <p className="dario-sidebar-user-name">{auth?.user.full_name || 'کاربر پنل'}</p>
              <p className="dario-sidebar-user-role">{roleName}</p>
            </div>
            <span className={`h-2 w-2 shrink-0 rounded-full bg-emerald-400 ${collapsed ? 'lg:hidden' : ''}`} title="نشست فعال" />
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className={`dario-sidebar-logout ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
            title={collapsed ? 'خروج امن از حساب' : undefined}
            aria-label="خروج امن از حساب"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span className={collapsed ? 'lg:hidden' : ''}>خروج امن از حساب</span>
          </button>
        </div>
      </aside>
    </>
  );
}
