import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, Boxes, CalendarDays, CalendarClock, Factory, Landmark, PackageSearch,
  ReceiptText, Scissors, ShieldCheck, ShoppingCart, Truck, Users, Warehouse,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { catalogApi } from '../api/catalog';
import { inventoryApi } from '../api/inventory';
import { usersApi } from '../api/users';
import { warehouseApi } from '../api/warehouse';
import { adminApi } from '../api/admin';
import { manufacturingApi } from '../api/manufacturing';
import { accountingApi } from '../api/accounting';
import { useAuth } from '../auth/AuthProvider';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { LoadingState, ErrorState, EmptyState } from '../components/ui/States';
import { moneyFa, numberFa } from '../lib/format';

type Metric = { label: string; value: string; hint: string; to: string; icon: typeof Boxes; tone?: string };

export function DashboardPage() {
  const { can, auth } = useAuth();
  const overview = useQuery({
    queryKey: ['dashboard', 'overview', auth?.user.id],
    queryFn: async () => {
      const issues: string[] = [];
      const safe = async <T,>(label: string, task: Promise<T>, fallback: T): Promise<T> => {
        try { return await task; }
        catch { issues.push(label); return fallback; }
      };
      const [
        products, warehouses, users, stock, itemSummary, sales, tailorStats,
        productionOrders, materials, materialStock, trial, warrantySummary,
      ] = await Promise.all([
        can('catalog.view') ? safe('کاتالوگ', catalogApi.products(), []) : Promise.resolve([]),
        can('warehouse.view') ? safe('انبارها', warehouseApi.list(), []) : Promise.resolve([]),
        can('users.view') ? safe('کاربران', usersApi.list(), []) : Promise.resolve([]),
        can('inventory.view') ? safe('موجودی', inventoryApi.stock(), []) : Promise.resolve([]),
        can('inventory.view') ? safe('خلاصه موجودی', inventoryApi.summary(), { pending_qc: 0, finished_stock_cost: 0 }) : Promise.resolve({ pending_qc: 0, finished_stock_cost: 0 }),
        can('sales.view') && can('inventory.view') ? safe('فروش', inventoryApi.salesSummary(), null) : Promise.resolve(null),
        can('tailors.view') ? safe('خیاط‌ها', adminApi.stats(), []) : Promise.resolve([]),
        can('manufacturing.view') ? safe('تولید', manufacturingApi.orders(), []) : Promise.resolve([]),
        can('manufacturing.view') ? safe('مواد اولیه', manufacturingApi.materials(), []) : Promise.resolve([]),
        can('manufacturing.view') ? safe('موجودی مواد', manufacturingApi.materialStock(), []) : Promise.resolve([]),
        can('accounting.view') ? safe('تراز آزمایشی', accountingApi.trialBalance(), []) : Promise.resolve([]),
        can('warranty.view') ? safe('گارانتی', adminApi.warrantiesSummary(), { total: 0, counts: {}, expiring_soon: 0 }) : Promise.resolve({ total: 0, counts: {}, expiring_soon: 0 }),
      ]);
      return { products, warehouses, users, stock, itemSummary, sales, tailorStats, productionOrders, materials, materialStock, trial, warrantySummary, issues };
    },
    staleTime: 30_000,
  });

  if (overview.isLoading) return <LoadingState label="در حال آماده‌سازی داشبورد…" />;
  if (overview.isError || !overview.data) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;

  const d = overview.data;
  const available = d.stock.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const pendingQc = Number(d.itemSummary.pending_qc || 0);
  const materialValue = d.materialStock.reduce((sum, row) =>
    sum + Number(row.quantity || 0) * Number(d.materials.find((item) => item.id === row.material_id)?.weighted_average_cost || 0), 0);
  const finishedValue = Number(d.itemSummary.finished_stock_cost || 0);
  const activeProduction = d.productionOrders.filter((order) => !['completed', 'cancelled'].includes(order.status)).length;
  const qcPassed = d.productionOrders.reduce((sum, order) => sum + Number(order.qc_passed || 0), 0);
  const qcFailed = d.productionOrders.reduce((sum, order) => sum + Number(order.qc_failed || 0), 0);
  const qcRejectRate = qcPassed + qcFailed ? (qcFailed * 100) / (qcPassed + qcFailed) : 0;
  const balanceByCode = (code: string, prefix = false) => d.trial
    .filter((row) => prefix ? row.code.startsWith(code) : row.code === code)
    .reduce((sum, row) => sum + Number(row.balance || 0), 0);
  const grossProfit = -balanceByCode('4100') - balanceByCode('5100');
  const receivable = balanceByCode('1200');
  const payable = -balanceByCode('2100') - balanceByCode('2120', true);
  const lowMaterials = d.materials.filter((material) =>
    d.materialStock.filter((row) => row.material_id === material.id)
      .reduce((sum, row) => sum + Number(row.quantity || 0), 0) <= Number(material.reorder_point || 0)).length;
  const overdueProduction = d.productionOrders.filter((order) =>
    !['completed', 'cancelled'].includes(order.status) && order.due_at && new Date(order.due_at).getTime() < Date.now()).length;
  const today = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());

  const metrics: Metric[] = [
    can('inventory.view') && { label: 'موجودی قابل دسترس', value: numberFa(available), hint: 'تعداد واحدهای قابل دسترس', to: '/inventory', icon: Boxes },
    can('sales.view') && d.sales && { label: 'فروش خالص', value: moneyFa(d.sales.net_amount), hint: `${numberFa(d.sales.quantity)} واحد فروخته‌شده`, to: '/sales', icon: ShoppingCart },
    can('manufacturing.view') && { label: 'دستورهای تولید فعال', value: numberFa(activeProduction), hint: 'در جریان یا منتظر تکمیل', to: '/manufacturing', icon: Factory },
    can('quality.view') && can('inventory.view') && { label: 'در انتظار کنترل کیفیت', value: numberFa(pendingQc), hint: pendingQc ? 'نیازمند بررسی' : 'موردی در صف نیست', to: '/quality', icon: ShieldCheck },
    can('catalog.view') && { label: 'محصولات کاتالوگ', value: numberFa(d.products.length), hint: 'محصولات ثبت‌شده', to: '/catalog', icon: PackageSearch },
  ].filter(Boolean).slice(0, 5) as Metric[];

  const quickActions = [
    can('sales.view') && { label: 'ثبت و پیگیری فروش', to: '/sales', icon: ShoppingCart },
    can('inventory.view') && can('inventory.outbound') && { label: 'خروج انبار', to: '/outbound', icon: Truck },
    can('manufacturing.view') && { label: 'مدیریت تولید', to: '/manufacturing', icon: Factory },
    can('quality.view') && { label: 'کنترل کیفیت', to: '/quality', icon: ShieldCheck },
    can('catalog.view') && { label: 'مدیریت کاتالوگ', to: '/catalog', icon: PackageSearch },
    can('treasury.view') && { label: 'خزانه و خرید', to: '/treasury', icon: Landmark },
    can('attendance.view') && { label: 'حضور و غیاب', to: '/attendance', icon: CalendarClock },
  ].filter(Boolean) as { label: string; to: string; icon: typeof Boxes }[];

  const alerts = [
    lowMaterials > 0 && can('manufacturing.view') && { label: `${numberFa(lowMaterials)} ماده اولیه در نقطه سفارش یا پایین‌تر است`, to: '/manufacturing', tone: 'warning' },
    overdueProduction > 0 && can('manufacturing.view') && { label: `${numberFa(overdueProduction)} دستور تولید از موعد گذشته است`, to: '/manufacturing', tone: 'danger' },
    Number(d.warrantySummary.expiring_soon || 0) > 0 && can('warranty.view') && { label: `${numberFa(d.warrantySummary.expiring_soon)} گارانتی نزدیک انقضا است`, to: '/warranty', tone: 'info' },
  ].filter(Boolean) as { label: string; to: string; tone: string }[];

  const secondary: Metric[] = [
    can('warehouse.view') && { label: 'انبارها', value: numberFa(d.warehouses.length), hint: 'مکان‌های ثبت‌شده', to: '/warehouses', icon: Warehouse },
    can('users.view') && { label: 'کاربران', value: numberFa(d.users.length), hint: 'حساب‌های کاربری', to: '/users', icon: Users },
    can('tailors.view') && { label: 'همکاران تولید', value: numberFa(d.tailorStats.length), hint: 'خیاط‌ها و همکاران', to: '/tailors', icon: Scissors },
    can('manufacturing.view') && { label: 'ارزش موجودی تولید', value: moneyFa(materialValue + finishedValue), hint: 'مواد اولیه و محصول نهایی', to: '/manufacturing', icon: Factory },
    can('accounting.view') && { label: 'سود ناخالص', value: moneyFa(grossProfit), hint: 'بر اساس مانده حساب‌ها', to: '/accounting', icon: ReceiptText },
    can('accounting.view') && { label: 'دریافتنی / پرداختنی', value: `${moneyFa(receivable)} / ${moneyFa(payable)}`, hint: 'مانده حساب‌های منتخب', to: '/accounting', icon: ReceiptText },
  ].filter(Boolean) as Metric[];

  return (
    <div className="space-y-6 sm:space-y-7">
      <PageHeader
        eyebrow="DARIO · مرکز کنترل عملیات"
        title={`سلام ${auth?.user.full_name?.split(' ')[0] || 'خوش آمدید'}`}
        description="نمایی خلاصه از مهم‌ترین شاخص‌ها و کارهای نیازمند پیگیری در بخش‌هایی که به آن‌ها دسترسی دارید."
      />

      <section className="dario-dashboard-hero relative isolate overflow-hidden px-5 py-5 sm:px-7 sm:py-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-semibold text-[var(--dario-brand-hover)]">نمای عملیاتی امروز</p>
            <h2 className="mt-2 text-lg font-semibold tracking-tight sm:text-xl">وضعیت کسب‌وکار، بدون شلوغی اطلاعات</h2>
            <p className="mt-2 max-w-2xl text-xs leading-7 text-slate-300">شاخص‌های کلیدی را بررسی کنید و از همین‌جا به عملیات روزانه، تولید، فروش و کنترل کیفیت بروید.</p>
          </div>
          <div className="flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3">
            <CalendarDays className="h-5 w-5 text-[var(--dario-brand-hover)]" />
            <div><p className="text-[10px] text-slate-400">امروز</p><p className="mt-1 text-xs font-semibold text-white">{today}</p></div>
          </div>
        </div>
      </section>

      {quickActions.length > 0 && (
        <section aria-label="دسترسی سریع" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-800">دسترسی سریع</h2>
            <span className="text-xs text-slate-500">عملیات پرتکرار</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {quickActions.map(({ label, to, icon: Icon }) => (
              <Link key={to} to={to} className="group flex min-h-12 items-center justify-between gap-3 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] px-4 py-3 text-sm font-medium text-[var(--dario-text)] transition-colors hover:border-[var(--dario-brand)] hover:bg-[var(--dario-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dario-brand)]">
                <span className="flex items-center gap-3"><Icon className="h-4 w-4 text-[var(--dario-muted)]" />{label}</span>
                <ArrowLeft className="h-4 w-4 text-slate-400 transition-transform group-hover:-translate-x-1" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {metrics.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-800">شاخص‌های کلیدی</h2>
            <span className="text-xs text-slate-500">بر اساس آخرین اطلاعات ثبت‌شده</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {metrics.map(({ label, value, hint, to, icon: Icon }) => (
              <Link key={label} to={to} className="group min-w-0 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-4 transition-all hover:-translate-y-0.5 hover:border-[var(--dario-brand)] hover:shadow-[var(--dario-shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dario-brand)]">
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--dario-surface-2)] text-[var(--dario-text-secondary)]"><Icon className="h-5 w-5" /></span>
                  <ArrowLeft className="h-4 w-4 text-slate-300 transition-transform group-hover:-translate-x-1" />
                </div>
                <p className="mt-4 truncate text-2xl font-semibold tabular-nums text-[var(--dario-text)]">{value}</p>
                <p className="mt-1 text-sm font-semibold text-[var(--dario-text-secondary)]">{label}</p>
                <p className="mt-1 truncate text-xs text-[var(--dario-muted)]">{hint}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {d.issues.length > 0 && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div><p className="font-semibold">بخشی از اطلاعات داشبورد در دسترس نبود</p><p className="mt-1 text-xs leading-6">اطلاعات {d.issues.join('، ')} بارگذاری نشد؛ سایر بخش‌ها همچنان قابل استفاده‌اند. برای دریافت دوباره اطلاعات، صفحه را تازه‌سازی کنید.</p></div>
        </div>
      )}

      {alerts.length > 0 && (
        <Card>
          <CardHeader title="موارد نیازمند پیگیری" description="هشدارها بر اساس اطلاعات ثبت‌شده در سیستم نمایش داده می‌شوند." />
          <div className="space-y-2 p-4 sm:p-5">
            {alerts.map((alert) => (
              <Link key={alert.label} to={alert.to} className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:brightness-[0.98] ${alert.tone === 'danger' ? 'border-rose-200 bg-rose-50 text-rose-800' : alert.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>
                <AlertTriangle className="h-4 w-4 shrink-0" /><span className="flex-1">{alert.label}</span><ArrowLeft className="h-4 w-4 shrink-0 opacity-60" />
              </Link>
            ))}
          </div>
        </Card>
      )}

      {secondary.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-800">نمای کلی سایر بخش‌ها</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {secondary.map(({ label, value, hint, to, icon: Icon }) => (
              <Link key={label} to={to} className="flex min-w-0 items-center gap-3 rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-4 transition-colors hover:border-[var(--dario-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dario-brand)]">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--dario-surface-2)] text-[var(--dario-text-secondary)]"><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1"><span className="block text-xs text-[var(--dario-muted)]">{label}</span><strong className="mt-1 block truncate text-base font-semibold tabular-nums text-[var(--dario-text)]">{value}</strong><span className="mt-1 block truncate text-xs text-[var(--dario-muted)]">{hint}</span></span>
                <ArrowLeft className="h-4 w-4 shrink-0 text-slate-400" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {d.sales && can('sales.view') && (
        <Card>
          <CardHeader title="فروش به تفکیک کانال" description={`تعداد فروش: ${numberFa(d.sales.quantity)} · تخفیف کل: ${moneyFa(d.sales.discount_amount)}`} />
          {d.sales.channels.length === 0 ? (
            <div className="p-5"><EmptyState title="هنوز فروشی ثبت نشده" description="پس از ثبت فروش، آمار کانال‌ها در این بخش نمایش داده می‌شود." /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm">
                <thead className="bg-[var(--dario-surface-2)] text-xs text-[var(--dario-text-secondary)]"><tr><th className="p-3 text-right">کانال فروش</th><th className="p-3 text-center">تعداد</th><th className="p-3 text-center">دفعات خروج</th><th className="p-3 text-center">فروش ناخالص</th><th className="p-3 text-center">تخفیف</th><th className="p-3 text-center">فروش خالص</th></tr></thead>
                <tbody>{d.sales.channels.map((row) => <tr key={row.channel_id ?? 'none'} className="border-t border-[var(--dario-divider)] text-center"><td className="p-3 text-right font-medium text-[var(--dario-text)]">{row.channel_name}</td><td className="p-3 tabular-nums">{numberFa(row.quantity)}</td><td className="p-3 tabular-nums">{numberFa(row.outbound_count)}</td><td className="p-3 tabular-nums">{moneyFa(row.gross_amount)}</td><td className="p-3 tabular-nums">{moneyFa(row.discount_amount)}</td><td className="p-3 font-semibold tabular-nums">{moneyFa(row.net_amount)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
