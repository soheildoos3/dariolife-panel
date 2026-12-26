import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banknote, ReceiptText, ShoppingCart, Wallet, ClipboardList, PackageCheck, Clock3, CircleDollarSign } from 'lucide-react';
import '../styles/treasury.css';
import { useAuth } from '../auth/AuthProvider';
import { treasuryApi, type TreasuryEntry } from '../api/treasury';
import { adminApi } from '../api/admin';
import { manufacturingApi } from '../api/manufacturing';
import { warehouseApi } from '../api/warehouse';
import { salesApi } from '../api/sales';
import type { Location, SalesInvoice, SalesReturn } from '../api/types';
import { useProducts, useVariants } from '../hooks/useReferenceData';
import { PageHeader, Card } from '../components/ui/Page';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { numberFa, moneyWholeFa as moneyDisplay } from '../lib/format';
import { SectionTabs, FieldForm, Records, dateField, moneyField, isoToJalali, type Entry } from './erp/WorkflowUI';
import {
  root,
  useTreasuryList,
  choice,
  valueText,
  accountKindLabel,
  toOptions,
  searchField,
  referenceField,
  PurchaseOrderForm,
  InstallmentPlanForm,
  SettlementBatchForm,
  PlatformPayoutScheduleForm,
  WorkflowDisclosure,
  CollectionReceiptForm,
  type TreasuryCashAccount,
  type TreasuryCashBalance,
  type PlatformExpenseCategoryOption,
  type PlatformSupplierOption,
  PlatformMonthlyExpenseForm,
  PlatformBatchPaymentForm,
  PlatformWalletReconciliationForm,
  CashTransferForm,
} from './TreasuryForms';
import { SalesInvoiceRegister } from './TreasuryInvoiceRegister';


export function TreasuryPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState('overview');
  const [purchase, setPurchase] = useState('');
  const [invoice, setInvoice] = useState('');
  const view = can('treasury.view');
  const channels = useQuery({ queryKey: ['channels'], queryFn: adminApi.channels, enabled: view && can('sales.view') });
  const products = useProducts(view && can('catalog.view'));
  const variants = useVariants(view && can('catalog.view'));

  const banks = useTreasuryList('cash-accounts', 'banks', view);
  const ledgerAccounts = useQuery({
    queryKey: [root, 'ledger-accounts'],
    queryFn: treasuryApi.ledgerAccounts,
    enabled: view,
  });
  const customers = useTreasuryList('customers', 'customers', view);
  const suppliers = useTreasuryList('suppliers', 'suppliers', view);
  const categories = useTreasuryList('expense-categories', 'categories', view);
  const expenses = useTreasuryList('expenses', 'expenses', view);
  const platformExpenseBatches = useTreasuryList('platform-expense-batches', 'platform-expense-batches', view);
  const walletReconciliations = useTreasuryList('wallet-reconciliations', 'wallet-reconciliations', view);
  const purchases = useTreasuryList('purchases', 'purchases', view);
  const collections = useTreasuryList('collections', 'collections', view);
  const receivables = useTreasuryList('receivables', 'receivables', view);
  const cashBalances = useTreasuryList('cash-balances', 'cash-balances', view);
  const transfers = useTreasuryList('cash-transfers', 'cash-transfers', view);
  const feeRules = useTreasuryList('channel-fee-rules', 'channel-fee-rules', view);
  const settlementBatches = useTreasuryList('settlement-batches', 'settlement-batches', view);
  const settlementAllocations = useTreasuryList('settlement-allocations', 'settlement-allocations', view);

  const obligations = useQuery({
    queryKey: [root, 'obligations'],
    queryFn: treasuryApi.obligations,
    enabled: view,
  });
  const materials = useQuery({ queryKey: ['manufacturing', 'materials'], queryFn: manufacturingApi.materials, enabled: view && can('manufacturing.view') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: warehouseApi.list, enabled: view && can('warehouse.view') });
  const locations = useQuery({
    queryKey: [root, 'warehouse-locations'],
    queryFn: async () => {
      const rows = await Promise.all((warehouses.data || []).map((warehouse) => warehouseApi.locations(warehouse.id)));
      return rows.flat();
    },
    enabled: view && can('warehouse.view') && !!warehouses.data,
  });
  const invoices = useQuery({ queryKey: ['sales', 'invoices'], queryFn: salesApi.invoices, enabled: view && can('sales.view') });
  const returns = useQuery({ queryKey: ['sales', 'returns'], queryFn: salesApi.returns, enabled: view && can('sales.view') });

  const purchaseId = Number(purchase) || 0;
  const invoiceId = Number(invoice) || 0;
  const poLines = useQuery({
    queryKey: [root, 'purchase-lines', purchaseId],
    queryFn: () => treasuryApi.purchaseLines(purchaseId),
    enabled: !!purchaseId && view,
  });
  const installments = useQuery({
    queryKey: [root, 'installments', invoiceId],
    queryFn: () => treasuryApi.installments(invoiceId),
    enabled: !!invoiceId && view,
  });

  const bankOptions = useMemo(() => toOptions(
    banks.data as (Entry & { id: number })[] | undefined,
    (row) => `${valueText(row.name, 'حساب خزانه')} · ${accountKindLabel(row.kind)}`,
    (row) => `${valueText(row.account_code, '')} ${valueText(row.kind, '')}`,
  ), [banks.data]);

  const cashLedgerOptions = useMemo(() => {
    const usedCodes = new Set((banks.data || []).map((row) => valueText(row.account_code, '')));
    return (ledgerAccounts.data || [])
      .filter((account) => account.account_type === 'asset' && account.allow_posting && account.is_active && !usedCodes.has(account.code))
      .map((account) => ({ value: String(account.code), label: `${account.code} · ${account.name}`, keywords: `${account.code} ${account.name}` }));
  }, [ledgerAccounts.data, banks.data]);

  const expenseLedgerOptions = useMemo(() => (ledgerAccounts.data || [])
    .filter((account) => account.account_type === 'expense' && account.allow_posting && account.is_active)
    .map((account) => ({ value: String(account.code), label: `${account.code} · ${account.name}`, keywords: `${account.code} ${account.name}` })), [ledgerAccounts.data]);

  const channelOptions = useMemo(() => toOptions(
    channels.data,
    (row) => `${row.name} · ${row.code}`,
    (row) => `${row.code} ${row.name}`,
  ), [channels.data]);

  const productOptions = useMemo(() => toOptions(
    products.data,
    (row) => `${row.name} · ${row.sku || `#${row.id}`}`,
    (row) => `${row.name} ${row.sku || ''}`,
  ), [products.data]);

  const variantOptions = useMemo(() => toOptions(
    variants.data,
    (row) => {
      const product = products.data?.find((item) => item.id === row.product_id);
      const attrs = row.resolved_attributes?.map((item) => item.value).join(' / ') || '';
      return `${product?.name || `محصول ${row.product_id}`} · ${attrs || row.sku || `تنوع ${row.id}`}`;
    },
    (row) => `${row.sku || ''} ${row.id} ${row.resolved_attributes?.map((item) => item.value).join(' ') || ''}`,
  ), [variants.data, products.data]);

  const supplierOptions = useMemo(() => toOptions(
    suppliers.data as (Entry & { id: number })[] | undefined,
    (row) => `${valueText(row.name, 'تأمین‌کننده')} · ${valueText(row.code, `#${row.id}`)}`,
    (row) => `${valueText(row.phone, '')} ${valueText(row.code, '')}`,
  ), [suppliers.data]);

  const materialOptions = useMemo(() => toOptions(
    materials.data,
    (row) => `${row.name} · ${row.code}`,
    (row) => `${row.category || ''} ${row.unit}`,
  ), [materials.data]);

  const locationOptions = useMemo(() => toOptions(
    locations.data,
    (row: Location) => {
      const warehouseName = warehouses.data?.find((warehouse) => warehouse.id === row.warehouse_id)?.name || 'انبار';
      return `${warehouseName} · ${row.path}`;
    },
    (row: Location) => `${row.code} ${row.name || ''}`,
  ), [locations.data, warehouses.data]);

  const categoryOptions = useMemo(() => toOptions(
    categories.data as (Entry & { id: number })[] | undefined,
    (row) => `${valueText(row.name, 'دسته هزینه')}`,
    (row) => `${valueText(row.code, '')} ${valueText(row.expense_account_code, '')}`,
  ), [categories.data]);

  const purchaseOptions = useMemo(() => toOptions(
    purchases.data as (Entry & { id: number })[] | undefined,
    (row) => {
      const supplier = suppliers.data?.find((item) => Number(item.id) === Number(row.supplier_id));
      return `سفارش داخلی #${row.id} · ${valueText(supplier?.name, 'تأمین‌کننده')} · فاکتور فروشنده ${valueText(row.supplier_ref, '—')} · ${moneyDisplay(row.total_amount)}`;
    },
    (row) => `${valueText(row.supplier_ref, '')} ${valueText(row.status, '')}`,
  ), [purchases.data, suppliers.data]);

  const purchaseLineOptions = useMemo(() => toOptions(
    poLines.data as (Entry & { id: number })[] | undefined,
    (row) => {
      const material = materials.data?.find((item) => item.id === Number(row.material_id));
      const remaining = Math.max(0, Number(row.quantity || 0) - Number(row.received_quantity || 0));
      const location = locationOptions.find((option) => option.value === String(row.location_id))?.label || 'محل نامشخص';
      return `${valueText(material?.name, `ماده ${row.material_id}`)} · ${location} · مانده ${numberFa(remaining)} · ردیف ${row.id}`;
    },
    (row) => `${valueText(row.quantity, '')} ${valueText(row.received_quantity, '')}`,
  ), [poLines.data, materials.data]);

  const invoiceOptions = useMemo(() => toOptions(
    invoices.data,
    (row: SalesInvoice) => {
      const channelName = channels.data?.find((item) => item.id === row.channel_id)?.name || `کانال ${row.channel_id}`;
      const orderRef = row.external_reference ? `سفارش ${row.external_reference}` : 'بدون شماره سفارش خارجی';
      const customer = row.customer_name || (row.customer_id ? `مشتری ${row.customer_id}` : 'مشتری حضوری');
      return `فاکتور ${row.number} · ${channelName} · ${orderRef} · ${customer} · ${moneyDisplay(row.total_amount)}`;
    },
    (row: SalesInvoice) => `${row.number} ${row.external_reference || ''} ${row.customer_phone || ''} ${row.customer_name || ''} ${row.status}`,
  ), [invoices.data, channels.data]);

  const returnOptions = useMemo(() => toOptions(
    returns.data,
    (row: SalesReturn) => `${row.number} · فاکتور ${row.invoice_id} · ${valueText(row.total_refund)}`,
    (row: SalesReturn) => valueText(row.reason, ''),
  ), [returns.data]);

  const expenseOptions = useMemo(() => toOptions(
    expenses.data as (Entry & { id: number })[] | undefined,
    (row) => `هزینه #${row.id} · ${valueText(row.description, 'بدون شرح')} · مانده ${moneyDisplay(Math.max(0, Number(row.amount || 0) - Number(row.paid_amount || 0)))} · ${isoToJalali(row.expense_date) || valueText(row.expense_date)}`,
    (row) => `${valueText(row.amount, '')} ${valueText(row.paid_amount, '')}`,
  ), [expenses.data]);

  const transferRows = useMemo(() => (transfers.data || []).map((row) => ({
    ...row,
    source_account: banks.data?.find((bank) => Number(bank.id) === Number(row.source_cash_id))?.name || row.source_cash_id,
    target_account: banks.data?.find((bank) => Number(bank.id) === Number(row.target_cash_id))?.name || row.target_cash_id,
  })), [transfers.data, banks.data]);

  const purchaseRows = useMemo(() => (purchases.data || []).map((row) => ({
    ...row,
    supplier_name: suppliers.data?.find((supplier) => Number(supplier.id) === Number(row.supplier_id))?.name || row.supplier_id,
    supplier_invoice_reference: row.supplier_ref || '—',
    due_amount: Math.max(0, Number(row.total_amount || 0) - Number(row.paid_amount || 0)),
    status_label: ({ draft: 'پیش‌نویس', ordered: 'تأیید و سفارش‌شده', partial: 'دریافت بخشی از کالا', received: 'دریافت کامل' } as Record<string, string>)[String(row.status)] || row.status,
  })), [purchases.data, suppliers.data]);

  const purchaseLineRows = useMemo(() => (poLines.data || []).map((row) => ({
    ...row,
    material_name: materials.data?.find((material) => material.id === Number(row.material_id))?.name || row.material_id,
    location_name: locationOptions.find((option) => option.value === String(row.location_id))?.label || row.location_id,
  })), [poLines.data, materials.data, locationOptions]);

  const selectedPurchase = purchaseRows.find((row) => Number(row.id) === purchaseId);
  const selectedPurchaseLines = poLines.data || [];
  const selectedPurchaseProgress = selectedPurchaseLines.length
    ? selectedPurchaseLines.reduce((sum, row) => sum + (Number(row.quantity || 0) > 0 ? Math.max(0, Math.min(1, Number(row.received_quantity || 0) / Number(row.quantity || 0))) : 0), 0) / selectedPurchaseLines.length * 100
    : 0;
  const purchaseDraftCount = (purchases.data || []).filter((row) => row.status === 'draft').length;
  const purchaseOpenCount = (purchases.data || []).filter((row) => ['ordered', 'partial'].includes(String(row.status))).length;
  const purchasePartialCount = (purchases.data || []).filter((row) => row.status === 'partial').length;

  const expenseRows = useMemo(() => (expenses.data || []).map((row) => ({
    ...row,
    category_name: categories.data?.find((category) => Number(category.id) === Number(row.category_id))?.name || row.category_id,
    supplier_name: suppliers.data?.find((supplier) => Number(supplier.id) === Number(row.supplier_id))?.name || 'بدون تأمین‌کننده',
    remaining_amount: Math.max(0, Number(row.amount || 0) - Number(row.paid_amount || 0)),
    payment_status: Number(row.paid_amount || 0) >= Number(row.amount || 0) ? 'تسویه کامل' : Number(row.paid_amount || 0) > 0 ? 'پرداخت بخشی' : 'پرداخت‌نشده',
  })), [expenses.data, categories.data, suppliers.data]);

  const platformExpenseBatchRows = useMemo(() => (platformExpenseBatches.data || []).map((row) => ({
    ...row,
    period_label: `${isoToJalali(String(row.period_start || '')).slice(0, 7)} تا ${isoToJalali(String(row.period_end || '')).slice(0, 7)}`,
    lines_summary: Array.isArray(row.lines) ? (row.lines as Record<string, unknown>[]).map((line) => `${valueText(line.category_name)}: ${moneyDisplay(line.amount)}`).join(' · ') : '—',
    payment_date_label: row.payment_date_label === 'تاریخ تجمیعی پایان ماه' || row.payment_date_label === 'بدون برداشت ثبت‌شده' ? row.payment_date_label : isoToJalali(String(row.payment_date_label || '')),
    status_label: ({ paid: 'تسویه کامل', partial: 'پرداخت بخشی', unpaid: 'پرداخت‌نشده' } as Record<string, string>)[String(row.status)] || String(row.status || '—'),
  })), [platformExpenseBatches.data]);

  const walletReconciliationRows = useMemo(() => (walletReconciliations.data || []).map((row) => ({
    ...row,
    period_label: isoToJalali(String(row.period_end || '')),
    difference_label: `${Number(row.difference || 0) > 0 ? '+' : ''}${moneyDisplay(row.difference)}`,
    status_label: row.status === 'matched' ? 'مطابق' : 'دارای مغایرت',
  })), [walletReconciliations.data]);

  const receivableRows = useMemo(() => (receivables.data || []).map((row) => {
    const invoice = invoices.data?.find((item) => item.id === Number(row.invoice_id));
    const channelName = channels.data?.find((item) => item.id === invoice?.channel_id)?.name || '—';
    return {
      ...row,
      invoice_number: invoice?.number || row.invoice_id,
      platform_order_number: invoice?.external_reference || '—',
      channel_name: channelName,
      customer_name: invoice?.customer_name || row.customer || 'مشتری حضوری',
    };
  }), [receivables.data, invoices.data, channels.data]);

  const collectionRows = useMemo(() => (collections.data || []).map((row) => {
    const invoice = invoices.data?.find((item) => item.id === Number(row.invoice_id));
    const channelName = channels.data?.find((item) => item.id === invoice?.channel_id)?.name;
    const channelLabel = ({ direct: 'فروش مستقیم', gateway: 'درگاه بانکی', digikala: 'دیجی‌کالا', snappay: 'اسنپ‌پی', torobpay: 'ترب‌پی', other: 'سایر' } as Record<string, string>)[String(row.channel)] || String(row.channel || '—');
    return {
      ...row,
      invoice_number: invoice?.number || row.invoice_id,
      platform_order_number: invoice?.external_reference || '—',
      customer_name: invoice?.customer_name || 'مشتری حضوری',
      channel_name: channelName || channelLabel,
      reference_display: String(row.external_reference || '').startsWith('RCV-')
        ? `رسید داخلی سیستم: ${row.external_reference}`
        : (row.external_reference || '—'),
      collection_type_label: row.installment_id
        ? 'قسط مشتری'
        : ['digikala', 'snappay', 'torobpay', 'other'].includes(String(row.channel))
          ? 'طلب از پلتفرم'
          : 'دریافت مستقیم',
      due_on_jalali: row.due_on ? (isoToJalali(String(row.due_on)) || String(row.due_on)) : '—',
      platform_gross_amount: Number(row.amount || 0) + Number(row.platform_commission_amount || 0) + Number(row.platform_other_deduction_amount || 0),
      pending_settlement_amount: Math.max(0, Number(row.amount || 0) - Number(row.settled_gross_amount || 0)),
      channel_label: channelLabel,
      status_label: ({ pending: 'در انتظار تسویه', partially_settled: 'تسویه ناقص', partial: 'تسویه ناقص', settled: 'تسویه کامل' } as Record<string, string>)[String(row.status)] || row.status,
    };
  }), [collections.data, invoices.data, channels.data]);

  const feeRuleRows = useMemo(() => (feeRules.data || []).map((row) => ({
    ...row,
    channel_name: channels.data?.find((item) => item.id === Number(row.channel_id))?.name || row.channel_id,
    product_name: products.data?.find((item) => item.id === Number(row.product_id))?.name || (row.product_id ? row.product_id : 'همه محصولات'),
    scope_name: row.variant_id ? `تنوع ${row.variant_id}` : row.product_id ? 'محصول' : 'کل کانال',
    fee_label: row.fee_type === 'percent' ? `${row.fee_value}%` : `${row.fee_value} / واحد`,
  })), [feeRules.data, channels.data, products.data]);

  const supplierObligationRows = useMemo(() => (obligations.data?.supplier_orders || []).map((row) => ({
    ...row,
    supplier_name: suppliers.data?.find((item) => Number(item.id) === Number(row.supplier_id))?.name || row.supplier_id,
  })), [obligations.data, suppliers.data]);
  const settlementBatchRows = useMemo(() => (settlementBatches.data || []).map((row) => ({
    ...row,
    channel_label: ({ direct: 'فروش مستقیم', gateway: 'درگاه بانکی', digikala: 'دیجی‌کالا', snappay: 'اسنپ‌پی', torobpay: 'ترب‌پی', other: 'سایر' } as Record<string, string>)[String(row.channel)] || row.channel,
    bank_account_name: banks.data?.find((bank) => Number(bank.id) === Number(row.bank_account_id))?.name || row.bank_account_id,
  })), [settlementBatches.data, banks.data]);
  const settlementAllocationRows = useMemo(() => (settlementAllocations.data || []).map((row) => {
    const collection = collectionRows.find((item) => Number(item.id) === Number(row.collection_id));
    return {
      ...row,
      invoice_number: collection?.invoice_number || '—',
      platform_order_number: collection?.platform_order_number || '—',
      channel_label: collection?.channel_label || '—',
    };
  }), [settlementAllocations.data, collectionRows]);

  const tabs = [
    { id: 'overview', label: 'داشبورد خزانه' },
    { id: 'masters', label: 'اطلاعات پایه' },
    { id: 'purchases', label: 'خرید و تأمین‌کننده' },
    { id: 'expenses', label: 'هزینه‌ها' },
    { id: 'sales', label: 'دریافت و تسویه فروش' },
  ];

  const cashTotal = (cashBalances.data || []).reduce((sum, row) => sum + Number(row.balance || 0), 0);
  const receivableTotal = (receivables.data || []).reduce((sum, row) => sum + Number(row.open || 0), 0);
  const supplierDueTotal = (obligations.data?.supplier_orders || []).reduce((sum, row) => sum + Number(row.due || 0), 0);
  const expenseDueTotal = (obligations.data?.business_expenses || []).reduce((sum, row) => sum + Number(row.due || 0), 0);
  const platformExpenseDueTotal = (obligations.data?.platform_expense_batches || []).reduce((sum, row) => sum + Number(row.due || 0), 0);
  const summary = [
    { label: 'مانده دفتری بانک و صندوق', value: cashTotal, icon: Wallet },
    { label: 'مطالبات وصول‌نشده از فروش', value: receivableTotal, icon: Banknote },
    { label: 'بدهی پرداخت‌نشده خرید', value: supplierDueTotal, icon: ShoppingCart },
    { label: 'هزینه‌های پرداخت‌نشده', value: expenseDueTotal + platformExpenseDueTotal, icon: ReceiptText },
  ];
  const pendingReceivableCount = receivableRows.filter((row) => Number(row.open || 0) > 0).length;
  const pendingSettlementCount = collectionRows.filter((row) => Number(row.pending_settlement_amount || 0) > 0).length;
  const pendingSupplierCount = supplierObligationRows.filter((row) => Number(row.due || 0) > 0).length;
  const pendingExpenseCount = expenseRows.filter((row) => Number(row.remaining_amount || 0) > 0).length + platformExpenseBatchRows.filter((row) => Number(row.remaining_amount || 0) > 0).length;

  return (
    <div className="dario-treasury space-y-5 sm:space-y-6">
      <PageHeader
        eyebrow="مدیریت جریان نقدی و تعهدات"
        title="مدیریت مالی، خرید و خزانه"
        description="مانده نقدی، مطالبات، خریدها و هزینه‌ها را از یک فضای کاری منظم پیگیری و مدیریت کن."
      />

      <div className="dario-treasury-kpis grid grid-cols-2 gap-3 xl:grid-cols-4">
        {summary.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="dario-treasury-kpi flex items-center gap-3 p-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600"><Icon className="h-[18px] w-[18px]" /></span>
            <div className="min-w-0"><p className="text-lg font-black tabular-nums text-slate-950">{moneyDisplay(value)}</p><p className="mt-1 truncate text-[10px] font-bold text-slate-500">{label}</p></div>
          </Card>
        ))}
      </div>

      <div className="dario-treasury-tabs"><SectionTabs active={tab} onChange={setTab} tabs={tabs} /></div>

      {tab === 'overview' && (
        <div className="dario-treasury-note dario-treasury-note-info rounded-2xl border p-4 text-sm leading-7">
          <strong>راهنمای سریع:</strong> «مانده بانک و صندوق» موجودی دفتری ثبت‌شده است؛ «مطالبات فروش» پولی است که هنوز از مشتری یا پلتفرم نگرفته‌ای؛ «بدهی خرید» و «هزینه پرداخت‌نشده» مبالغی هستند که هنوز پرداخت نکرده‌ای. این اعداد جایگزین تطبیق با صورت‌حساب واقعی بانک نیستند.
        </div>
      )}
      {tab === 'overview' && (
        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">کارهایی که نیاز به پیگیری دارند</h3>
            <p className="mt-1 text-xs text-slate-500">روی هر مورد بزن تا مستقیم وارد همان بخش شوی.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <button type="button" onClick={() => setTab('sales')} className="dario-treasury-queue-card">
              <span className="text-xs font-bold text-slate-500">دریافت از مشتری</span>
              <strong className="mt-2 block text-2xl tabular-nums text-amber-800">{numberFa(pendingReceivableCount)}</strong>
              <span className="mt-1 block text-[11px] text-slate-500">فاکتور دارای مانده</span>
            </button>
            <button type="button" onClick={() => setTab('sales')} className="dario-treasury-queue-card">
              <span className="text-xs font-bold text-slate-500">تسویه بانک / پلتفرم</span>
              <strong className="mt-2 block text-2xl tabular-nums text-sky-800">{numberFa(pendingSettlementCount)}</strong>
              <span className="mt-1 block text-[11px] text-slate-500">وصول در انتظار واریز</span>
            </button>
            <button type="button" onClick={() => setTab('purchases')} className="dario-treasury-queue-card">
              <span className="text-xs font-bold text-slate-500">بدهی تأمین‌کننده</span>
              <strong className="mt-2 block text-2xl tabular-nums text-violet-800">{numberFa(pendingSupplierCount)}</strong>
              <span className="mt-1 block text-[11px] text-slate-500">سفارش دارای مانده پرداخت</span>
            </button>
            <button type="button" onClick={() => setTab('expenses')} className="dario-treasury-queue-card">
              <span className="text-xs font-bold text-slate-500">هزینه پرداخت‌نشده</span>
              <strong className="mt-2 block text-2xl tabular-nums text-rose-800">{numberFa(pendingExpenseCount)}</strong>
              <span className="mt-1 block text-[11px] text-slate-500">هزینه دارای مانده پرداخت</span>
            </button>
          </div>
        </section>
      )}
      {tab === 'purchases' && (
        <div className="dario-treasury-note dario-treasury-note-warning rounded-2xl border p-4 text-sm leading-7">
          <strong>گردش استاندارد خرید:</strong> ثبت سفارش خرید ← تأیید سفارش توسط کاربر دوم ← ثبت رسید کالا در انبار ← پرداخت کامل یا بخشی از بدهی تأمین‌کننده. ثبت سفارش به‌تنهایی موجودی انبار را زیاد نمی‌کند.
        </div>
      )}
      {tab === 'expenses' && (
        <div className="space-y-4">
          <div className="dario-treasury-note dario-treasury-note-info rounded-2xl border p-4 text-sm leading-7">
            <strong>روش ساده ماهانه:</strong> در پایان ماه، جمع هزینه‌های متغیر هر پلتفرم را یک‌بار وارد کن. لازم نیست هر برداشت کوچک را جدا ثبت کنی. کمیسیون سفارش و کارمزد درگاه را دوباره اینجا وارد نکن.
          </div>
          {can('treasury.manage') && <WorkflowDisclosure title="۱. ثبت یک‌جای هزینه‌های ماهانه پلتفرم" description="جمع هزینه‌های متغیر ماه را بر اساس دسته ثبت کن؛ تاریخ تک‌تک برداشت‌ها لازم نیست." defaultOpen>
            <PlatformMonthlyExpenseForm
              suppliers={(suppliers.data || []) as PlatformSupplierOption[]}
              categories={(categories.data || []) as PlatformExpenseCategoryOption[]}
            />
          </WorkflowDisclosure>}
          {can('treasury.pay') && <WorkflowDisclosure title="۲. ثبت برداشت بعدی از کیف پول" description="اگر هنگام ثبت گزارش، همه مبلغ از کیف پول کم نشده بود، برداشت‌های بعدی را اینجا ثبت کن.">
            <PlatformBatchPaymentForm batches={platformExpenseBatchRows as TreasuryEntry[]} accounts={(banks.data || []) as TreasuryCashAccount[]} />
          </WorkflowDisclosure>}
          <WorkflowDisclosure title="۳. مغایرت‌گیری پایان ماه کیف پول" description="موجودی واقعی پنل فروشنده را با مانده دفتر کل مقایسه کن؛ اختلاف فقط گزارش می‌شود و خودکار اصلاح نمی‌شود.">
            {can('treasury.manage') && <PlatformWalletReconciliationForm accounts={(banks.data || []) as TreasuryCashAccount[]} />}
            <Records title="سوابق مغایرت‌گیری کیف پول" items={walletReconciliationRows} columns={[
              { key: 'cash_account_name', label: 'کیف پول' }, { key: 'period_label', label: 'پایان دوره' },
              { key: 'book_balance', label: 'موجودی دفتری' }, { key: 'actual_balance', label: 'موجودی واقعی' },
              { key: 'difference_label', label: 'اختلاف' }, { key: 'status_label', label: 'وضعیت' },
            ]} />
          </WorkflowDisclosure>
          <Records title="گزارش‌های تجمیعی هزینه پلتفرم‌ها" items={platformExpenseBatchRows} columns={[
            { key: 'id', label: 'شناسه گزارش' }, { key: 'supplier_name', label: 'پلتفرم' }, { key: 'period_label', label: 'دوره' },
            { key: 'lines_summary', label: 'تفکیک هزینه‌ها' }, { key: 'total_amount', label: 'جمع هزینه' },
            { key: 'paid_amount', label: 'کسرشده از کیف پول' }, { key: 'remaining_amount', label: 'مانده' },
            { key: 'payment_date_label', label: 'تاریخ برداشت' }, { key: 'statement_reference', label: 'شماره گزارش' }, { key: 'status_label', label: 'وضعیت' },
          ]} />
        </div>
      )}

      {tab === 'sales' && (
        <div className="dario-treasury-note dario-treasury-note-info rounded-2xl border p-4 text-sm leading-7">
          <strong>دو موضوع را جدا نگه دار:</strong> اگر خود مشتری مستقیماً به فروشگاه قسط می‌دهد، از «برنامه اقساط مشتری» استفاده کن. برای دیجی‌کالا، اسنپ‌پی و سایر پلتفرم‌ها در فرم ثبت طلب، مبلغ ناخالص، کمیسیون و سایر کسورات سفارش را وارد کن؛ زمان واریز سهم فروشگاه را هم یک‌مرحله‌ای یا چندمرحله‌ای مشخص کن. لازم نیست از روی این فرم حدس بزنی مشتری نقدی خریده یا اقساطی. وقتی وجه واقعاً به کیف پول، بانک یا صندوق رسید، در «ثبت واریز واقعی» فقط مبلغ قابل دریافت و کارمزد درگاه همان واریز را وارد کن.
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-4">
          {can('treasury.pay') && <WorkflowDisclosure title="انتقال بین بانک، صندوق و کیف پول پلتفرم" description="حساب مبدأ و مقصد را با نام انتخاب کن؛ این عملیات فروش جدید نیست و فقط موجودی را جابه‌جا می‌کند.">
            <CashTransferForm
              accounts={(banks.data || []) as TreasuryCashAccount[]}
              balances={(cashBalances.data || []) as TreasuryCashBalance[]}
              accountsLoading={banks.isLoading}
              accountsError={banks.isError}
              balancesLoading={cashBalances.isLoading}
            />
          </WorkflowDisclosure>}
          <WorkflowDisclosure title="گزارش‌ها و مانده‌های خزانه" description="برای مشاهده ریز انتقال‌ها، دریافت‌ها، بدهی‌ها و مانده حساب‌ها این بخش را باز کن.">
          <div className="space-y-4">
          <Records title="انتقال‌های ثبت‌شده بانک، صندوق و کیف پول" items={transferRows} columns={[
            { key: 'id', label: 'شناسه سند' }, { key: 'source_account', label: 'حساب مبدأ' }, { key: 'target_account', label: 'حساب مقصد' },
            { key: 'amount', label: 'مبلغ ناخالص' }, { key: 'fee_amount', label: 'کارمزد' }, { key: 'transferred_on', label: 'تاریخ' }, { key: 'external_reference', label: 'مرجع' },
          ]} />
          <Records title="حساب‌های دریافتنی فروش" items={receivableRows} columns={[
            { key: 'invoice_number', label: 'شماره فاکتور داریو' }, { key: 'platform_order_number', label: 'شماره سفارش پلتفرم' },
            { key: 'channel_name', label: 'کانال فروش' }, { key: 'customer_name', label: 'مشتری' }, { key: 'total', label: 'مبلغ فاکتور' },
            { key: 'collected', label: 'وصول‌شده' }, { key: 'returned', label: 'مرجوعی' }, { key: 'open', label: 'مانده مشتری' },
          ]} />
          <Records title="پرداخت‌های در راه تسویه و تسویه‌شده" items={collectionRows} columns={[
            { key: 'invoice_number', label: 'شماره فاکتور داریو' }, { key: 'platform_order_number', label: 'شماره سفارش پلتفرم' },
            { key: 'channel_label', label: 'روش دریافت' }, { key: 'reference_display', label: 'شماره پیگیری / رسید داخلی' }, { key: 'platform_gross_amount', label: 'مبلغ ناخالص سفارش' },
            { key: 'platform_commission_amount', label: 'کمیسیون پلتفرم' }, { key: 'platform_other_deduction_amount', label: 'سایر کسورات سفارش' },
            { key: 'amount', label: 'مبلغ خالص قابل دریافت' }, { key: 'status_label', label: 'وضعیت تسویه' }, { key: 'settled_gross_amount', label: 'تسویه قبل از کارمزد درگاه' },
            { key: 'pending_settlement_amount', label: 'مانده خالص در انتظار' }, { key: 'fee_amount', label: 'کارمزد درگاه' },
            { key: 'settled_amount', label: 'واریز خالص' }, { key: 'due_on', label: 'موعد تسویه' },
          ]} />
          <Records title="مانده حساب‌های خزانه (بانک، صندوق و کیف پول) در دفتر کل" items={cashBalances.data} columns={[
            { key: 'name', label: 'نام بانک / صندوق' }, { key: 'balance', label: 'مانده دفتری' },
          ]} />
          <Records title="بدهی به تأمین‌کنندگان" items={supplierObligationRows} columns={[
            { key: 'id', label: 'سفارش' }, { key: 'supplier_name', label: 'تأمین‌کننده' }, { key: 'due', label: 'باقیمانده' },
          ]} />
          <Records title="هزینه‌های پرداخت‌نشده" items={obligations.data?.business_expenses} columns={[
            { key: 'id', label: 'هزینه' }, { key: 'due', label: 'مانده' },
          ]} />
          <Records title="هزینه‌های تجمیعی پرداخت‌نشده پلتفرم‌ها" items={obligations.data?.platform_expense_batches} columns={[
            { key: 'id', label: 'گزارش ماهانه' }, { key: 'period_start', label: 'شروع دوره' },
            { key: 'period_end', label: 'پایان دوره' }, { key: 'due', label: 'مانده' },
          ]} />
          <Records title="حقوق پرداخت‌نشده" items={obligations.data?.employees} columns={[
            { key: 'line_id', label: 'فیش' }, { key: 'user_id', label: 'کارمند' }, { key: 'due', label: 'مانده' },
          ]} />
          <Records title="مانده دستمزد خیاطان / کارگاه" items={obligations.data?.tailors} columns={[
            { key: 'labor_entry_id', label: 'کارکرد تولید' }, { key: 'user_id', label: 'خیاط' }, { key: 'due', label: 'باقیمانده پرداختنی' },
          ]} />
          <Records title="حساب‌های بانک، صندوق و کیف پول پلتفرم" items={banks.data} columns={[
            { key: 'name', label: 'نام حساب' }, { key: 'kind', label: 'نوع' }, { key: 'account_code', label: 'کد حساب معین' },
          ]} />
          </div>
          </WorkflowDisclosure>
        </div>
      )}

      {tab === 'masters' && (
        <div className="space-y-4">
          {can('treasury.manage') && (
            <WorkflowDisclosure title="افزودن اطلاعات پایه" description="مشتری، تأمین‌کننده، بانک/صندوق و دسته هزینه را فقط یک‌بار تعریف کن.">
              <p className="dario-treasury-note dario-treasury-note-neutral mb-3 rounded-xl border p-3 text-sm leading-7">کد حسابداری بانک و دسته هزینه باید از قبل در سرفصل‌های حسابداری وجود داشته باشد؛ کد نمونه یا تکراری وارد نکن.</p>
            <div className="grid gap-4 xl:grid-cols-2">
              <FieldForm root={root} title="ثبت مشتری در دفتر مستقل" endpoint={() => '/treasury/customers'} fields={[
                { name: 'code', label: 'کد مشتری' }, { name: 'name', label: 'نام مشتری' },
                { name: 'phone', label: 'تلفن', required: false }, { name: 'notes', label: 'یادداشت', required: false },
              ]} />
              <FieldForm root={root} title="افزودن تأمین‌کننده" endpoint={() => '/treasury/suppliers'} fields={[
                { name: 'code', label: 'کد یکتا' }, { name: 'name', label: 'نام تأمین‌کننده' },
                { name: 'phone', label: 'تلفن', required: false }, { name: 'contact_details', label: 'آدرس و اطلاعات', required: false },
              ]} />
              <FieldForm root={root} title="تعریف حساب بانک، صندوق یا کیف پول پلتفرم" endpoint={() => '/treasury/cash-accounts'} fields={[
                { name: 'name', label: 'عنوان حساب' },
                { name: 'kind', label: 'نوع حساب', ...choice([{ value: 'bank', label: 'بانک' }, { value: 'cash', label: 'صندوق' }, { value: 'platform_wallet', label: 'کیف پول پلتفرم' }]) },
                searchField('حسابداری متصل به این حساب خزانه', 'account_code', cashLedgerOptions, true, 'نام یا کد حساب دارایی را جست‌وجو و انتخاب کن'),
              ]} />
              <p className="dario-treasury-note dario-treasury-note-info rounded-xl border p-3 text-sm leading-7">برای دیجی‌کالا دسته‌های «انبارداری»، «پردازش سفارش»، «بسته‌بندی»، «مرجوعی»، «کمیسیون» و «سایر هزینه‌ها» را جدا بساز. حساب هر دسته را از فهرست جست‌وجوپذیر انتخاب کن؛ کد را دستی وارد نکن.</p>
              <FieldForm root={root} title="دسته هزینه و اتصال آن به سرفصل حسابداری" endpoint={() => '/treasury/expense-categories'} postData={(values) => ({ ...values, code: `EXP-${Date.now()}` })} fields={[
                { name: 'name', label: 'عنوان دسته', initial: 'انبارداری دیجی‌کالا' },
                searchField('سرفصل حسابداری هزینه', 'expense_account_code', expenseLedgerOptions, true, 'نام یا کد حساب هزینه را جست‌وجو و انتخاب کن'),
              ]} />
            </div>
            </WorkflowDisclosure>
          )}
          <p className="dario-treasury-note dario-treasury-note-info rounded-xl border p-3 text-sm leading-7">هر بانک واقعی باید حساب دارایی مستقل داشته باشد؛ یک کد حسابداری را به دو بانک اختصاص نده.</p>
          <Records title="مشتریان" items={customers.data} columns={[
            { key: 'code', label: 'کد' }, { key: 'name', label: 'نام' }, { key: 'phone', label: 'تلفن' },
          ]} />
          <Records title="تأمین‌کنندگان" items={suppliers.data} columns={[
            { key: 'code', label: 'کد' }, { key: 'name', label: 'نام' }, { key: 'phone', label: 'تلفن' },
          ]} />
          <Records title="دسته‌های هزینه" items={categories.data} columns={[
            { key: 'name', label: 'دسته' }, { key: 'expense_account_code', label: 'حساب هزینه' },
          ]} />
        </div>
      )}

      {tab === 'purchases' && (
        <div className="dario-treasury-purchases space-y-5">
          <section className="dario-treasury-purchase-summary" aria-label="خلاصه وضعیت خریدها">
            <div className="dario-treasury-section-heading">
              <div><span className="dario-treasury-overline">تأمین و تدارکات</span><h2>نمای کلی خریدها</h2><p>وضعیت سفارش‌ها، دریافت کالا و تعهد پرداخت تأمین‌کنندگان</p></div>
              <span className="dario-treasury-total-count">{numberFa(purchases.data?.length || 0)} سفارش ثبت‌شده</span>
            </div>
            <div className="dario-treasury-purchase-kpis">
              <article><span className="dario-treasury-kpi-icon"><ClipboardList size={19}/></span><div><strong>{numberFa(purchaseDraftCount)}</strong><span>در انتظار تأیید</span></div></article>
              <article><span className="dario-treasury-kpi-icon"><Clock3 size={19}/></span><div><strong>{numberFa(purchaseOpenCount)}</strong><span>در انتظار دریافت کالا</span></div></article>
              <article><span className="dario-treasury-kpi-icon"><PackageCheck size={19}/></span><div><strong>{numberFa(purchasePartialCount)}</strong><span>دریافت بخشی</span></div></article>
              <article><span className="dario-treasury-kpi-icon"><CircleDollarSign size={19}/></span><div><strong className="dario-treasury-kpi-money">{moneyDisplay(supplierDueTotal)}</strong><span>مانده بدهی خرید</span></div></article>
            </div>
          </section>
          <div className="dario-treasury-purchase-selector">
            <div className="dario-treasury-section-heading compact">
              <div><h2>پیگیری یک سفارش</h2><p>سفارش را انتخاب کن تا اقلام، دریافت‌ها و مانده آن را ببینی.</p></div>
            </div>
            <label className="dario-treasury-field-label">
              سفارش خرید
              <div className="mt-2">
                <SearchableSelect value={purchase} onChange={setPurchase} options={purchaseOptions} placeholder="جستجو با نام تأمین‌کننده، شماره سفارش یا فاکتور" />
              </div>
            </label>
            {selectedPurchase && <div className="dario-treasury-selected-purchase">
              <div><span>تأمین‌کننده</span><strong>{valueText(selectedPurchase.supplier_name)}</strong></div>
              <div><span>وضعیت سفارش</span><strong>{valueText(selectedPurchase.status_label)}</strong></div>
              <div><span>مبلغ سفارش</span><strong>{moneyDisplay(selectedPurchase.total_amount)}</strong></div>
              <div><span>مانده پرداخت</span><strong>{moneyDisplay(selectedPurchase.due_amount)}</strong></div>
              <div className="dario-treasury-receipt-progress"><div><span>میانگین پیشرفت دریافت ردیف‌های سفارش</span><strong>{selectedPurchaseLines.length ? `${numberFa(Math.round(selectedPurchaseProgress))}٪` : '—'}</strong></div><div className="dario-treasury-progress-track"><span style={{ width: `${Math.min(100, selectedPurchaseProgress)}%` }}/></div></div>
            </div>}
          </div>
          {can('treasury.manage') && <WorkflowDisclosure title="۱. ثبت سفارش خرید جدید" description="تأمین‌کننده، تاریخ و اقلام سفارش را ثبت کن. سفارش جدید تا زمان تأیید وارد موجودی انبار نمی‌شود." defaultOpen>
            <PurchaseOrderForm supplierOptions={supplierOptions} materialOptions={materialOptions} locationOptions={locationOptions} />
          </WorkflowDisclosure>}
          {can('treasury.approve') && <WorkflowDisclosure title="۲. تأیید سفارش خرید" description="سفارش ثبت‌شده را با شماره داخلی و شماره فاکتور فروشنده پیدا و تأیید کن.">
            <FieldForm root={root} title="تأیید سفارش خرید (توسط کاربر مجاز دیگر)" endpoint={(values) => `/treasury/purchases/${values.id}/approve`} postData={() => ({})} fields={[
              referenceField('سفارش خرید', 'id', purchaseOptions),
            ]} />
          </WorkflowDisclosure>}
          {can('treasury.receive') && <WorkflowDisclosure title="۳. ثبت رسید ورود کالا به انبار" description="فقط مقداری را ثبت کن که واقعاً تحویل گرفته‌ای؛ انبار با ثبت رسید به‌روزرسانی می‌شود.">
            <FieldForm root={root} title="ثبت ورود کالای خریداری‌شده به انبار" endpoint={(values) => `/treasury/purchases/lines/${values.id}/receive`} postData={(values) => ({ quantity: values.quantity, external_reference: values.external_reference })} fields={[
              referenceField('ردیف سفارش و محل تحویل', 'id', purchaseLineOptions, true, 'جستجو با نام ماده یا محل انبار'),
              { name: 'quantity', label: 'مقدار دریافت‌شده', kind: 'number' },
              {
                name: 'external_reference', label: 'شماره رسید ورود کالا (اختیاری)', required: false,
                placeholder: 'در صورت نداشتن شماره رسید خالی بگذار',
                hint: 'سیستم در صورت خالی بودن شماره داخلی یکتا تولید می‌کند.',
              },
            ]} />
          </WorkflowDisclosure>}
          {can('treasury.pay') && <WorkflowDisclosure title="۴. پرداخت بدهی تأمین‌کننده" description="پرداخت کامل یا بخشی از مبلغ سفارش را فقط پس از انتقال واقعی وجه ثبت کن.">
            <FieldForm root={root} title="پرداخت به تأمین‌کننده" endpoint={(values) => `/treasury/purchases/${values.id}/payments`} postData={(values) => ({
              amount: values.amount, paid_on: values.paid_on, bank_account_id: values.bank_account_id, external_reference: values.external_reference,
            })} fields={[
              referenceField('سفارش خرید', 'id', purchaseOptions), moneyField('مبلغ پرداختی'),
              dateField('تاریخ پرداخت', 'paid_on'), referenceField('حساب پرداخت‌کننده (بانک، صندوق یا کیف پول پلتفرم)', 'bank_account_id', bankOptions),
              {
                name: 'external_reference', label: 'شماره پیگیری پرداخت (اختیاری)', required: false,
                placeholder: 'در پرداخت نقدی خالی بگذار',
                hint: 'برای پرداخت بدون شناسه، رسید داخلی به‌صورت خودکار ساخته می‌شود.',
              },
            ]} />
          </WorkflowDisclosure>}
          <Records title="فهرست سفارش‌های خرید" items={purchaseRows} loading={purchases.isLoading} error={purchases.isError} columns={[
            { key: 'id', label: 'شناسه سفارش داخلی' }, { key: 'supplier_invoice_reference', label: 'شماره فاکتور تأمین‌کننده' },
            { key: 'supplier_name', label: 'تأمین‌کننده' }, { key: 'ordered_on', label: 'تاریخ سفارش' },
            { key: 'status_label', label: 'وضعیت سفارش' }, { key: 'total_amount', label: 'مبلغ کل' },
            { key: 'received_amount', label: 'ارزش دریافت‌شده' }, { key: 'paid_amount', label: 'پرداخت‌شده' }, { key: 'due_amount', label: 'مانده پرداخت' },
          ]} />
          {purchaseId ? <Records title="اقلام سفارش انتخاب‌شده" items={purchaseLineRows} loading={poLines.isLoading} error={poLines.isError} columns={[
            { key: 'id', label: 'ردیف' }, { key: 'material_name', label: 'ماده اولیه' }, { key: 'location_name', label: 'انبار و محل دریافت' },
            { key: 'quantity', label: 'مقدار سفارش' }, { key: 'received_quantity', label: 'مقدار دریافت‌شده' }, { key: 'unit_cost', label: 'قیمت واحد' },
          ]} /> : <p className="dario-treasury-empty-state">برای مشاهده اقلام و مقدار دریافتی، ابتدا یک سفارش را انتخاب کن.</p>}
        </div>
      )}

      {tab === 'expenses' && (
        <div className="space-y-4">
          {can('treasury.manage') && <WorkflowDisclosure title="ثبت هزینه تکی (برای هزینه‌های موردی و غیرپلتفرمی)" description="برای هزینه‌های غیرتکراری و موردی استفاده کن؛ هزینه‌های متغیر دیجی‌کالا و پلتفرم‌ها را در فرم تجمیعی ماهانه ثبت کن.">
            <FieldForm root={root} title="ثبت هزینه تکی" endpoint={() => '/treasury/expenses'} postData={(values) => ({
              ...values, supplier_id: values.supplier_id ? Number(values.supplier_id) : null,
            })} fields={[
              referenceField('دسته هزینه', 'category_id', categoryOptions),
              referenceField('تأمین‌کننده (اختیاری)', 'supplier_id', supplierOptions, false),
              dateField('تاریخ واقعی هزینه', 'expense_date'), moneyField('مبلغ کل هزینه'),
              { name: 'description', label: 'شرح هزینه و شماره سند (در صورت وجود)', hint: 'مثلاً انبارداری دیجی‌کالا · دوره آبان · گزارش شماره ... · SKU یا سفارش‌های مرتبط' },
            ]} />
          </WorkflowDisclosure>}
          {can('treasury.pay') && <WorkflowDisclosure title="پرداخت هزینه تکی" description="فقط برای هزینه‌های موردی که در فرم بالا ثبت شده‌اند؛ هزینه تجمیعی پلتفرم را از فرم برداشت ماهانه پرداخت کن.">
            <FieldForm root={root} title="پرداخت هزینه ثبت‌شده" endpoint={(values) => `/treasury/expenses/${values.id}/payments`} postData={(values) => ({
              amount: values.amount, paid_on: values.paid_on, bank_account_id: values.bank_account_id, external_reference: values.external_reference,
            })} fields={[
              referenceField('هزینه‌ای که پرداخت می‌کنی', 'id', expenseOptions), moneyField('مبلغ پرداختی'),
              dateField('تاریخ پرداخت', 'paid_on'), referenceField('حساب پرداخت‌کننده (بانک، صندوق یا کیف پول پلتفرم)', 'bank_account_id', bankOptions),
              {
                name: 'external_reference', label: 'شماره پیگیری پرداخت (اختیاری)', required: false,
                placeholder: 'اگر شماره‌ای نداری خالی بگذار',
                hint: 'شماره رسید داخلی به‌صورت خودکار ایجاد می‌شود.',
              },
            ]} />
          </WorkflowDisclosure>}
          <Records title="فهرست هزینه‌های ثبت‌شده" items={expenseRows} columns={[
            { key: 'id', label: 'شناسه هزینه' }, { key: 'category_name', label: 'دسته هزینه' }, { key: 'supplier_name', label: 'تأمین‌کننده' },
            { key: 'expense_date', label: 'تاریخ' }, { key: 'description', label: 'شرح' },
            { key: 'amount', label: 'مبلغ کل هزینه' }, { key: 'paid_amount', label: 'پرداخت‌شده' },
            { key: 'remaining_amount', label: 'مانده قابل پرداخت' }, { key: 'payment_status', label: 'وضعیت پرداخت' },
          ]} />
        </div>
      )}

      {tab === 'sales' && (
        <div className="space-y-4">
          <SalesInvoiceRegister
            invoices={invoices.data || []}
            channels={channels.data || []}
            collections={collections.data || []}
            receivables={receivables.data || []}
            products={products.data}
            variants={variants.data}
            selectedInvoiceId={invoice}
            onSelectInvoice={setInvoice}
          />
          {can('treasury.manage') && (
            <div className="space-y-3">
              <CollectionReceiptForm
                key={`direct-${invoice}`}
                invoiceOptions={invoiceOptions}
                invoiceId={invoice}
                onInvoiceChange={setInvoice}
                selectedInvoice={invoices.data?.find((item) => String(item.id) === invoice)}
                salesChannelName={channels.data?.find((item) => item.id === invoices.data?.find((row) => String(row.id) === invoice)?.channel_id)?.name || ''}
                existingInstallments={installments.data || []}
                installmentsLoading={installments.isLoading}
                balanceLoading={receivables.isLoading}
                outstandingAmount={Number(receivableRows.find((row) => Number(row.invoice_id) === Number(invoice))?.open
                  ?? invoices.data?.find((item) => String(item.id) === invoice)?.total_amount ?? 0)}
              />
              <WorkflowDisclosure title="۱. برنامه اقساط مشتری" description="فقط وقتی خود مشتری مستقیماً به فروشگاه قسط می‌دهد؛ هر پرداخت بعداً جداگانه ثبت می‌شود.">
                <InstallmentPlanForm
                  key={`customer-plan-${invoice}`}
                  invoiceOptions={invoiceOptions}
                  invoiceId={invoice}
                  onInvoiceChange={setInvoice}
                  selectedInvoice={invoices.data?.find((item) => String(item.id) === invoice)}
                  existingInstallments={installments.data || []}
                  installmentsLoading={installments.isLoading}
                  hasExistingCollections={!!collections.data?.some((row) => Number(row.invoice_id) === Number(invoice))}
                  collectionsLoading={collections.isLoading}
                  expectedAmount={Number(receivableRows.find((row) => Number(row.invoice_id) === Number(invoice))?.open
                    ?? invoices.data?.find((item) => String(item.id) === invoice)?.total_amount ?? 0)}
                />
              </WorkflowDisclosure>
              <WorkflowDisclosure title="۲. ثبت طلب، کمیسیون و کسورات سفارش پلتفرم" description="مبلغ ناخالص، کمیسیون و سایر کسورات هر فاکتور را ثبت کن؛ مبلغ خالص و زمان واریز محاسبه می‌شود.">
                <PlatformPayoutScheduleForm
                  key={`platform-plan-${invoice}`}
                  invoiceOptions={invoiceOptions}
                  invoiceId={invoice}
                  onInvoiceChange={setInvoice}
                  selectedInvoice={invoices.data?.find((item) => String(item.id) === invoice)}
                  existingInstallments={installments.data || []}
                  installmentsLoading={installments.isLoading}
                  hasExistingCollections={!!collections.data?.some((row) => Number(row.invoice_id) === Number(invoice))}
                  collectionsLoading={collections.isLoading}
                  receivablesLoading={receivables.isLoading}
                  expectedAmount={Number(receivableRows.find((row) => Number(row.invoice_id) === Number(invoice))?.open
                    ?? invoices.data?.find((item) => String(item.id) === invoice)?.total_amount ?? 0)}
                />
              </WorkflowDisclosure>
            </div>
          )}
          {can('treasury.manage') && can('sales.view') && (
            <WorkflowDisclosure title="تعریف تعرفه تخمینی کارمزد" description="این تعرفه فقط برای برآورد است؛ در تسویه، کارمزد واقعی صورت‌حساب پلتفرم را وارد کن.">
            <FieldForm root={root} title="تعریف تعرفه تخمینی کارمزد فروش" endpoint={() => '/treasury/channel-fee-rules'} postData={(values) => ({
              channel_id: Number(values.channel_id),
              product_id: values.product_id ? Number(values.product_id) : null,
              variant_id: values.variant_id ? Number(values.variant_id) : null,
              fee_type: values.fee_type,
              fee_value: values.fee_value,
              effective_from: values.effective_from || null,
              effective_to: values.effective_to || null,
              notes: values.notes || null,
            })} fields={[
              referenceField('کانال فروش', 'channel_id', channelOptions),
              referenceField('محصول (اختیاری)', 'product_id', productOptions, false),
              referenceField('تنوع (اختیاری)', 'variant_id', variantOptions, false),
              { name: 'fee_type', label: 'نوع تعرفه', kind: 'select', options: [{ value: 'percent', label: 'درصد از مبلغ ردیف' }, { value: 'fixed_per_unit', label: 'مبلغ ثابت برای هر واحد' }] },
              { name: 'fee_value', label: 'نرخ یا مبلغ کارمزد', kind: 'number' },
              { name: 'effective_from', label: 'تاریخ شروع اعتبار', kind: 'date', required: false },
              { name: 'effective_to', label: 'تاریخ پایان اعتبار', kind: 'date', required: false },
              { name: 'notes', label: 'توضیحات', required: false },
            ]} />
            </WorkflowDisclosure>
          )}
          <Records title="تعرفه‌های کارمزد تعریف‌شده" items={feeRuleRows} columns={[
            { key: 'channel_name', label: 'کانال' }, { key: 'scope_name', label: 'محدوده' },
            { key: 'product_name', label: 'محصول' }, { key: 'fee_label', label: 'تعرفه' },
            { key: 'effective_from', label: 'از تاریخ' }, { key: 'effective_to', label: 'تا تاریخ' },
            { key: 'is_active', label: 'فعال' },
          ]} />
          {can('treasury.pay') && (
            <>
              <WorkflowDisclosure title="ثبت تسویه واقعی پلتفرم به کیف پول، بانک یا صندوق" description="وقتی وجه واقعاً اضافه شد، مبلغ قابل دریافت پس از کسورات سفارش و فقط کارمزد درگاه همین واریز را ثبت کن." defaultOpen>
                <SettlementBatchForm bankOptions={bankOptions} collections={collectionRows as unknown as Entry[]} />
              </WorkflowDisclosure>

              <WorkflowDisclosure title="بازپرداخت وجه به مشتری" description="فقط برای زمانی که بابت مرجوعی، پول را واقعاً به مشتری برمی‌گردانی.">
                <FieldForm root={root} title="ثبت بازپرداخت بابت مرجوعی" endpoint={(values) => `/treasury/returns/${values.return_id}/refunds`} postData={(values) => ({
                  bank_account_id: values.bank_account_id, amount: values.amount, paid_on: values.paid_on, external_reference: values.external_reference,
                })} fields={[
                  referenceField('سند برگشت فروش', 'return_id', returnOptions), moneyField('مبلغ بازپرداخت'),
                  dateField('تاریخ واریز به مشتری', 'paid_on'), referenceField('حساب پرداخت‌کننده (بانک، صندوق یا کیف پول پلتفرم)', 'bank_account_id', bankOptions),
                  {
                    name: 'external_reference', label: 'شماره پیگیری بازپرداخت (اختیاری)', required: false,
                    placeholder: 'در صورت نداشتن شماره خالی بگذار',
                    hint: 'سیستم یک مرجع داخلی یکتا می‌سازد.',
                  },
                ]} />
              </WorkflowDisclosure>
            </>
          )}
          <WorkflowDisclosure title="سوابق دریافت و تسویه" description="برای بررسی اسناد ثبت‌شده، شماره فاکتور و سفارش پلتفرم و جزئیات تسویه را باز کن.">
          <div className="space-y-4">
          <Records title="اسناد تسویه گروهی" items={settlementBatchRows} columns={[
            { key: 'id', label: 'شناسه سند' }, { key: 'channel_label', label: 'کانال دریافت' }, { key: 'bank_account_name', label: 'حساب مقصد' },
            { key: 'external_reference', label: 'شماره پیگیری تسویه' }, { key: 'gross_amount', label: 'مبلغ قبل از کارمزد درگاه' },
            { key: 'gateway_fee_amount', label: 'کارمزد درگاه' }, { key: 'net_amount', label: 'واریز خالص' },
            { key: 'settlement_date', label: 'تاریخ واریز' },
          ]} />
          <Records title="جزئیات هر تسویه و فاکتورهای مرتبط" items={settlementAllocationRows} columns={[
            { key: 'batch_id', label: 'سند تسویه' }, { key: 'invoice_number', label: 'شماره فاکتور داریو' },
            { key: 'platform_order_number', label: 'شماره سفارش پلتفرم' }, { key: 'channel_label', label: 'کانال فروش' }, { key: 'collection_id', label: 'شناسه وصول' },
            { key: 'gross_amount', label: 'مبلغ تسویه قبل از کارمزد درگاه' },
            { key: 'gateway_fee_amount', label: 'کارمزد درگاه' }, { key: 'net_amount', label: 'خالص واریزی' },
          ]} />
          <Records title="وصول‌های فروش" items={collectionRows} columns={[
            { key: 'invoice_number', label: 'شماره فاکتور داریو' }, { key: 'platform_order_number', label: 'شماره سفارش پلتفرم' },
            { key: 'customer_name', label: 'مشتری' }, { key: 'channel_label', label: 'کانال' },
            { key: 'collection_type_label', label: 'نوع دریافت / طلب' }, { key: 'due_on_jalali', label: 'موعد واریز' },
            { key: 'reference_display', label: 'شماره پیگیری / رسید داخلی' }, { key: 'platform_gross_amount', label: 'مبلغ ناخالص سفارش' },
            { key: 'platform_commission_amount', label: 'کمیسیون پلتفرم' }, { key: 'platform_other_deduction_amount', label: 'سایر کسورات' },
            { key: 'amount', label: 'مبلغ خالص قابل دریافت' }, { key: 'status_label', label: 'وضعیت' },
            { key: 'settled_gross_amount', label: 'تسویه قبل از کارمزد درگاه' },
            { key: 'pending_settlement_amount', label: 'مانده خالص در انتظار' }, { key: 'fee_amount', label: 'کارمزد درگاه' },
            { key: 'settled_amount', label: 'واریز خالص' },
          ]} />
          <Records title="اقساط فاکتور انتخابی" items={installments.data} columns={[
            { key: 'sequence', label: 'قسط' }, { key: 'due_on', label: 'سررسید' },
            { key: 'amount', label: 'مبلغ' }, { key: 'paid_amount', label: 'وصول‌شده' },
          ]} />
          </div>
          </WorkflowDisclosure>
          <p className="dario-treasury-note dario-treasury-note-warning rounded-xl border p-3 text-sm leading-7">ثبت وصول و تسویه فقط بر اساس گزارش تأییدشده پلتفرم یا درگاه انجام می‌شود؛ این نسخه اتصال API خودکار به دیجی‌کالا، اسنپ‌پی یا درگاه‌ها ندارد. تعرفه‌های بالا صرفاً برآوردند و کارمزد واقعی باید از صورت‌حساب تسویه وارد شود.</p>
        </div>
      )}
    </div>
  );
}
