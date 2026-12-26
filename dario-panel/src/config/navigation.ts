import {
  Boxes,
  CalendarClock,
  ClipboardCheck,
  Gauge,
  Landmark,
  PackageSearch,
  QrCode,
  ReceiptText,
  BarChart3,
  Scissors,
  Settings2,
  ShieldCheck,
  ShieldPlus,
  Truck,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';

export type NavigationItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  group: string;
  permission?: string;
  allPermissions?: readonly string[];
  anyPermissions?: readonly string[];
  management?: boolean;
};

export const panelNavigation: NavigationItem[] = [
  { to: '/', label: 'داشبورد', icon: Gauge, permission: 'dashboard.view', group: 'نمای کلی' },
  { to: '/catalog', label: 'کاتالوگ محصولات', icon: PackageSearch, permission: 'catalog.view', group: 'کاتالوگ' },
  { to: '/warehouses', label: 'انبار و مکان‌ها', icon: Warehouse, permission: 'warehouse.view', group: 'زنجیره تأمین' },
  { to: '/inventory', label: 'موجودی و رزرو', icon: Boxes, permission: 'inventory.view', group: 'زنجیره تأمین' },
  { to: '/outbound', label: 'خروج انبار', icon: Truck, allPermissions: ['inventory.view', 'inventory.outbound'], group: 'زنجیره تأمین' },
  { to: '/operations', label: 'عملیات انبار', icon: ClipboardCheck, permission: 'inventory.view', group: 'زنجیره تأمین' },
  { to: '/quality', label: 'کنترل کیفیت', icon: ShieldCheck, permission: 'quality.view', group: 'عملیات' },
  { to: '/qr-print', label: 'چاپ QR محصولات', icon: QrCode, allPermissions: ['quality.view', 'quality.print'], group: 'عملیات' },
  { to: '/warranty', label: 'گارانتی و خدمات', icon: ShieldPlus, permission: 'warranty.view', group: 'عملیات' },
  { to: '/tailors', label: 'خیاط‌ها و همکاران', icon: Scissors, permission: 'tailors.view', group: 'عملیات' },
  { to: '/sales', label: 'فروش و مرجوعی', icon: ReceiptText, permission: 'sales.view', group: 'تجارت و مالی' },
  { to: '/sales/reports', label: 'گزارش تحلیلی فروش', icon: BarChart3, permission: 'sales.view', group: 'تجارت و مالی' },
  { to: '/accounting', label: 'حسابداری', icon: Landmark, permission: 'accounting.view', group: 'تجارت و مالی' },
  { to: '/treasury', label: 'خزانه و هزینه‌ها', icon: ReceiptText, permission: 'treasury.view', group: 'تجارت و مالی' },
  { to: '/attendance', label: 'حضور و غیاب', icon: CalendarClock, permission: 'attendance.view', group: 'منابع انسانی' },
  { to: '/users', label: 'کاربران و نقش‌ها', icon: Users, permission: 'users.view', group: 'مدیریت سیستم' },
  { to: '/management', label: 'تنظیمات سازمانی', icon: Settings2, management: true, group: 'مدیریت سیستم' },
];

export function canAccessNavigation(
  item: NavigationItem,
  can: (permission: string) => boolean,
  isAdmin: boolean,
): boolean {
  if (item.management) return isAdmin || can('channels.manage') || can('hr.manage') || can('system.backup.create') || can('system.backup.restore');
  if (item.allPermissions) return item.allPermissions.every(can);
  if (item.anyPermissions) return item.anyPermissions.some(can);
  return !item.permission || can(item.permission);
}
