import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './components/layout/AppShell';
import { LoadingState } from './components/ui/States';

const AccountingPage = lazy(() => import('./pages/AccountingPage').then((module) => ({ default: module.AccountingPage })));
const AttendancePage = lazy(() => import('./pages/AttendancePage').then((module) => ({ default: module.AttendancePage })));
const CatalogPage = lazy(() => import('./pages/CatalogPage').then((module) => ({ default: module.CatalogPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((module) => ({ default: module.InventoryPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((module) => ({ default: module.LoginPage })));
const ManagementPage = lazy(() => import('./pages/ManagementPage').then((module) => ({ default: module.ManagementPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage })));
const OperationsPage = lazy(() => import('./pages/OperationsPage').then((module) => ({ default: module.OperationsPage })));
const OutboundPage = lazy(() => import('./pages/OutboundPage').then((module) => ({ default: module.OutboundPage })));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage').then((module) => ({ default: module.ProductDetailPage })));
const QCScanPage = lazy(() => import('./pages/QCScanPage').then((module) => ({ default: module.QCScanPage })));
const QualityPage = lazy(() => import('./pages/QualityPage').then((module) => ({ default: module.QualityPage })));
const QrPrintPage = lazy(() => import('./pages/QrPrintPage').then((module) => ({ default: module.QrPrintPage })));
const SalesPage = lazy(() => import('./pages/SalesPage').then((module) => ({ default: module.SalesPage })));
const SalesReportsPage = lazy(() => import('./pages/SalesReportsPage').then((module) => ({ default: module.SalesReportsPage })));
const TailorsPage = lazy(() => import('./pages/TailorsPage').then((module) => ({ default: module.TailorsPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((module) => ({ default: module.UsersPage })));
const WarehousePage = lazy(() => import('./pages/WarehousePage').then((module) => ({ default: module.WarehousePage })));
const WarrantyPage = lazy(() => import('./pages/WarrantyPage').then((module) => ({ default: module.WarrantyPage })));
const TreasuryPage = lazy(() => import('./pages/TreasuryPage').then((module) => ({ default: module.TreasuryPage })));

export default function App() {
  const { auth, loading, can } = useAuth();
  if (loading) return <div className="p-5 sm:p-10"><LoadingState label="در حال بررسی نشست کاربری…" /></div>;
  if (!auth) return <Suspense fallback={<div className="p-5"><LoadingState label="در حال آماده‌سازی صفحه ورود…" /></div>}><LoginPage /></Suspense>;

  const isAdmin = auth.user.is_superuser || auth.user.role?.code === 'admin';
  const canManageOrganization = isAdmin || can('channels.manage') || can('hr.manage') || can('system.backup.create') || can('system.backup.restore');
  const canOutbound = can('inventory.view') && can('inventory.outbound');

  const firstAccessible = [
    can('dashboard.view') && '/',
    can('sales.view') && '/sales',
    can('accounting.view') && '/accounting',
    can('treasury.view') && '/treasury',
    can('catalog.view') && '/catalog',
    can('warehouse.view') && '/warehouses',
    can('inventory.view') && '/inventory',
    canOutbound && '/outbound',
    can('quality.view') && '/quality',
    can('warranty.view') && '/warranty',
    can('tailors.view') && '/tailors',
    can('attendance.view') && '/attendance',
    can('users.view') && '/users',
    canManageOrganization && '/management',
  ].find(Boolean) as string | undefined;

  const fallback = firstAccessible ? <Navigate to={firstAccessible} replace /> : <NotFoundPage />;
  const loadingPage = <div className="py-8"><LoadingState label="در حال بارگذاری بخش…" /></div>;

  return (
    <AppShell>
      <Suspense fallback={loadingPage}>
        <Routes>
          <Route path="/" element={can('dashboard.view') ? <DashboardPage /> : fallback} />
          <Route path="/catalog" element={can('catalog.view') ? <CatalogPage /> : fallback} />
          <Route path="/catalog/products/:id" element={can('catalog.view') ? <ProductDetailPage /> : fallback} />
          <Route path="/warehouses" element={can('warehouse.view') ? <WarehousePage /> : fallback} />
          <Route path="/inventory" element={can('inventory.view') ? <InventoryPage /> : fallback} />
          <Route path="/outbound" element={canOutbound ? <OutboundPage /> : fallback} />
          <Route path="/operations" element={can('inventory.view') ? <OperationsPage /> : fallback} />
          <Route path="/quality" element={can('quality.view') ? <QualityPage /> : fallback} />
          <Route path="/qr-print" element={can('quality.view') && can('quality.print') ? <QrPrintPage /> : fallback} />
          <Route path="/quality/scan/:serial" element={can('quality.view') ? <QCScanPage /> : fallback} />
          <Route path="/warranty" element={can('warranty.view') ? <WarrantyPage /> : fallback} />
          <Route path="/tailors" element={can('tailors.view') ? <TailorsPage /> : fallback} />
          <Route path="/attendance" element={can('attendance.view') ? <AttendancePage /> : fallback} />
          <Route path="/sales" element={can('sales.view') ? <SalesPage /> : fallback} />
          <Route path="/sales/reports" element={can('sales.view') ? <SalesReportsPage /> : fallback} />
          <Route path="/accounting" element={can('accounting.view') ? <AccountingPage /> : fallback} />
          <Route path="/treasury" element={can('treasury.view') ? <TreasuryPage /> : fallback} />
          <Route path="/users" element={can('users.view') ? <UsersPage /> : fallback} />
          <Route path="/management" element={canManageOrganization ? <ManagementPage /> : fallback} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
