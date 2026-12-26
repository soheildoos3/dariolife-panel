import { apiRequest, jsonBody } from '../lib/api';

export type TreasuryEntry = Record<string, unknown>;
export type TreasuryResource =
  | 'cash-accounts'
  | 'customers'
  | 'suppliers'
  | 'expense-categories'
  | 'expenses'
  | 'purchases'
  | 'collections'
  | 'receivables'
  | 'cash-balances'
  | 'cash-transfers'
  | 'channel-fee-rules'
  | 'settlement-batches'
  | 'settlement-allocations'
  | 'platform-expense-batches'
  | 'wallet-reconciliations';

export type TreasuryCustomer = { id: number; name: string; code: string; phone?: string | null };
export type TreasuryLedgerAccount = { id: number; code: string; name: string; account_type: 'asset' | 'expense'; parent_id: number | null; allow_posting: boolean; is_active: boolean };

export type TreasuryObligations = {
  supplier_orders: TreasuryEntry[];
  business_expenses: TreasuryEntry[];
  employees: TreasuryEntry[];
  tailors: TreasuryEntry[];
  platform_expense_batches?: TreasuryEntry[];
};

export const treasuryApi = {
  list: (resource: TreasuryResource) => apiRequest<TreasuryEntry[]>(`/treasury/${resource}`),
  ledgerAccounts: () => apiRequest<TreasuryLedgerAccount[]>('/treasury/ledger-accounts'),
  customers: () => apiRequest<TreasuryCustomer[]>('/treasury/customers'),
  obligations: () => apiRequest<TreasuryObligations>('/treasury/obligations'),
  purchaseLines: (purchaseId: number) => apiRequest<TreasuryEntry[]>(`/treasury/purchases/${purchaseId}/lines`),
  installments: (invoiceId: number) => apiRequest<TreasuryEntry[]>(`/treasury/invoices/${invoiceId}/installments`),
  createPlatformExpenseBatch: (payload: Record<string, unknown>) => apiRequest<TreasuryEntry>('/treasury/platform-expense-batches', { method: 'POST', body: jsonBody(payload) }),
  payPlatformExpenseBatch: (batchId: number, payload: Record<string, unknown>) => apiRequest<TreasuryEntry>(`/treasury/platform-expense-batches/${batchId}/payments`, { method: 'POST', body: jsonBody(payload) }),
  createWalletReconciliation: (payload: Record<string, unknown>) => apiRequest<TreasuryEntry>('/treasury/wallet-reconciliations', { method: 'POST', body: jsonBody(payload) }),

};
