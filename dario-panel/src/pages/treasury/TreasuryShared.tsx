import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { treasuryApi, type TreasuryResource } from '../../api/treasury';
import type { FieldDef } from '../erp/WorkflowUI';
import { Input } from '../../components/ui/Field';

export const root = 'treasury';

export function useTreasuryList(resource: TreasuryResource, key: string, enabled: boolean) {
  return useQuery({
    queryKey: [root, key],
    queryFn: () => treasuryApi.list(resource),
    enabled,
  });
}

export const choice = (options: { value: string; label: string }[]) => ({ kind: 'select' as const, options });

export function valueText(value: unknown, fallback = '—') {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

export function accountKindLabel(kind: unknown) {
  if (kind === 'platform_wallet') return 'کیف پول پلتفرم';
  if (kind === 'cash') return 'صندوق';
  if (kind === 'bank') return 'بانک';
  return valueText(kind, 'حساب');
}

export function toOptions<T extends { id: number }>(
  items: T[] | undefined,
  label: (item: T) => string,
  keywords?: (item: T) => string,
) {
  return (items || []).map((item) => ({
    value: String(item.id),
    label: label(item),
    keywords: keywords?.(item) || '',
  }));
}

export function searchField(label: string, name: string, options: { value: string; label: string; keywords?: string }[], required = true, placeholder?: string): FieldDef {
  return { name, label, kind: 'search', options, required, placeholder };
}

export function referenceField(label: string, name: string, options: { value: string; label: string; keywords?: string }[], required = true, placeholder?: string): FieldDef {
  return options.length
    ? searchField(label, name, options, required, placeholder)
    : { name, label: `${label} (شناسه)`, kind: 'number', required };
}


export type AllocationDraft = {
  collection_id: string;
  gross_amount: string;
  gateway_fee_amount: string;
};

export const emptySettlementAllocation = (): AllocationDraft => ({
  collection_id: '', gross_amount: '', gateway_fee_amount: '0',
});


export function addMonthsToIsoDate(isoDate: string, months: number) {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return '';
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const actualDay = Math.min(day, lastDay);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-${String(actualDay).padStart(2, '0')}`;
}

export function JalaliTextInput({ value, onChange, placeholder = '۱۴۰۵/۰۸/۱۸' }: {
  value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  return (
    <Input
      dir="ltr"
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      className="text-sm"
    />
  );
}


export type PurchaseLineDraft = {
  material_id: string;
  location_id: string;
  quantity: string;
  unit_cost: string;
  freight_cost: string;
};


export function WorkflowDisclosure({ title, description, defaultOpen = false, children }: {
  title: string;
  description: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={defaultOpen || undefined} className="group rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-1 py-2 outline-none focus-visible:ring-4 focus-visible:ring-sky-100">
        <span className="min-w-0">
          <strong className="block text-sm font-black text-slate-900">{title}</strong>
          <span className="mt-1 block text-xs leading-5 text-slate-500">{description}</span>
        </span>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-lg font-bold text-slate-600 group-open:rotate-45">＋</span>
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}


export type TreasuryCashAccount = {
  id: number;
  name: string;
  kind: string;
  account_code: string;
  is_active?: boolean;
};

export type TreasuryCashBalance = {
  id: number;
  name?: string;
  balance: string | number;
  code?: string;
};

export type PlatformExpenseCategoryOption = { id: number; name: string; code?: string; expense_account_code?: string; active?: boolean };
export type PlatformSupplierOption = { id: number; name: string; code?: string; active?: boolean };

export function platformWalletOptions(accounts: TreasuryCashAccount[]) {
  return accounts.filter((account) => account.kind === 'platform_wallet' && account.is_active !== false).map((account) => ({
    value: String(account.id), label: `${account.name} · ${account.account_code}`, keywords: account.account_code,
  }));
}
