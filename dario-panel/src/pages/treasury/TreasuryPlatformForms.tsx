import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import { treasuryApi, type TreasuryEntry } from '../../api/treasury';
import { workflowApi } from '../../api/workflow';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { moneyWholeFa as moneyDisplay } from '../../lib/format';
import { jalaliToIso, isoToJalali, today } from '../erp/WorkflowUI';
import {
  root,
  accountKindLabel,
  JalaliTextInput,
  platformWalletOptions,
  type TreasuryCashAccount,
  type TreasuryCashBalance,
  type PlatformExpenseCategoryOption,
  type PlatformSupplierOption,
} from './TreasuryShared';

export function PlatformMonthlyExpenseForm({ suppliers, categories }: {
  suppliers: PlatformSupplierOption[];
  categories: PlatformExpenseCategoryOption[];
}) {
  const queryClient = useQueryClient();
  const activeSuppliers = suppliers.filter((item) => item.active !== false);
  const monthlyCategories = categories.filter((item) => {
    const accountCode = String(item.expense_account_code || '');
    const platformRelated = accountCode.startsWith('628') || /پلتفرم|بازارگاه|دیجی.?کالا|انبارداری|پردازش سفارش|بسته.?بندی|مرجوعی|جریمه/.test(item.name);
    return item.active !== false && platformRelated && !['6250', '6260', '6270'].includes(accountCode) && !/کمیسیون|کارمزد\s*درگاه/.test(item.name);
  });
  const currentJalali = isoToJalali(today);
  const [supplierId, setSupplierId] = useState(() => String(activeSuppliers.find((item) => /دیجی.?کالا/i.test(item.name))?.id || activeSuppliers[0]?.id || ''));
  const [periodOn, setPeriodOn] = useState(`${currentJalali.slice(0, 7)}/01`);
  const [statementReference, setStatementReference] = useState('');
  const [notes, setNotes] = useState('');
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const total = monthlyCategories.reduce((sum, category) => sum + Math.max(0, Number(amounts[category.id] || 0)), 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setSuccess(false);
    const period = jalaliToIso(periodOn);
    if (!supplierId) { setMessage('پلتفرم را انتخاب کن.'); return; }
    if (!period) { setMessage('ماه گزارش را با تاریخ شمسی معتبر وارد کن؛ مثلاً ۱۴۰۵/۰۸/۰۱.'); return; }
    const lines = monthlyCategories.filter((category) => Number(amounts[category.id] || 0) > 0).map((category) => ({ category_id: category.id, amount: String(Number(amounts[category.id])) }));
    if (!lines.length) { setMessage('حداقل مبلغ یک دسته هزینه را وارد کن.'); return; }
    setLoading(true);
    try {
      const payload = {
        supplier_id: Number(supplierId), period_on: period, statement_reference: statementReference.trim() || null,
        notes: notes.trim() || null, lines,
      };
      const result = await treasuryApi.createPlatformExpenseBatch(payload);
      setSuccess(true);
      setMessage(`گزارش ماهانه ثبت شد · شناسه ${String(result.id)} · جمع هزینه ${moneyDisplay(result.total_amount)} تومان. اگر این مبلغ از کیف پول کسر شده، یک‌بار در بخش بعدی برداشت تجمیعی را ثبت کن.`);
      setAmounts({}); setStatementReference(''); setNotes('');
      await queryClient.invalidateQueries({ queryKey: [root] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'ثبت گزارش ماهانه ناموفق بود.');
    } finally { setLoading(false); }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-sky-100 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <h3 className="text-sm font-extrabold text-slate-900">ثبت یک‌جای هزینه‌های ماهانه پلتفرم</h3>
        <p className="mt-1 text-xs leading-6 text-slate-500">لازم نیست برداشت‌های متعدد را دانه‌دانه وارد کنی؛ جمع هر دسته را از گزارش همان ماه وارد کن. کمیسیون سفارش و کارمزد درگاه را اینجا وارد نکن.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold text-slate-600">پلتفرم / تأمین‌کننده *
          <div className="mt-1.5"><SearchableSelect value={supplierId} onChange={setSupplierId} options={activeSuppliers.map((item) => ({ value: String(item.id), label: item.name, keywords: item.code || '' }))} placeholder="انتخاب دیجی‌کالا یا پلتفرم دیگر" /></div>
        </label>
        <label className="text-xs font-bold text-slate-600">ماه گزارش *
          <div className="mt-1.5"><JalaliTextInput value={periodOn} onChange={setPeriodOn} placeholder="۱۴۰۵/۰۸/۰۱" /></div>
          <span className="mt-1 block text-[10px] font-normal text-slate-400">هر تاریخی از ماه را وارد کنی، کل همان ماه ثبت می‌شود؛ پیشنهاد: روز اول ماه.</span>
        </label>
      </div>
      <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
        <div className="mb-3 flex items-center justify-between gap-2"><span className="text-xs font-extrabold text-slate-800">جمع ماهانه هر دسته هزینه</span><span className="text-xs font-bold text-slate-500">تومان</span></div>
        {monthlyCategories.length ? <div className="grid gap-2 sm:grid-cols-2">
          {monthlyCategories.map((category) => (
            <label key={category.id} className="grid grid-cols-[minmax(0,1fr)_130px] items-center gap-2 rounded-lg bg-white p-2.5 text-xs">
              <span className="min-w-0"><span className="block truncate font-bold text-slate-700">{category.name}</span><span className="mt-0.5 block text-[10px] text-slate-400">حساب {category.expense_account_code || '—'}</span></span>
              <input type="number" min="0" step="1" value={amounts[category.id] || ''} onChange={(event) => setAmounts((old) => ({ ...old, [category.id]: event.target.value }))} placeholder="۰" className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-left text-xs tabular-nums outline-none focus:border-sky-400" />
            </label>
          ))}
        </div> : <p className="text-xs leading-6 text-amber-700">هنوز دسته هزینه قابل استفاده برای هزینه‌های ماهانه تعریف نشده است. ابتدا دسته‌های انبارداری، پردازش، بسته‌بندی، مرجوعی، جریمه و سایر هزینه‌ها را در اطلاعات پایه بساز.</p>}
        <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3"><span className="text-xs font-bold text-slate-600">جمع هزینه‌های این ماه</span><strong className="text-base tabular-nums text-slate-950">{moneyDisplay(total)} تومان</strong></div>
      </div>
      <p className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3 text-[11px] leading-6 text-emerald-900">بعد از ثبت گزارش، اگر هزینه‌ها قبلاً از کیف پول کم شده‌اند، در بخش «ثبت برداشت بعدی از کیف پول» فقط جمع مبلغ کسرشده را یک‌بار ثبت کن. اگر هنوز کسر نشده‌اند، آن مرحله را تا زمان برداشت واقعی انجام نده.</p>
      <label className="block text-xs font-bold text-slate-600">توضیحات (اختیاری)
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} placeholder="مثلاً گزارش هزینه‌های متغیر دیجی‌کالا برای آبان" className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-sky-400" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={loading || !monthlyCategories.length || total <= 0} className="rounded-xl bg-slate-950 px-5 py-3 text-xs font-extrabold text-white disabled:opacity-50">{loading ? 'در حال ثبت گزارش…' : 'ثبت گزارش تجمیعی ماه'}</button>
        {message && <span role={success ? 'status' : 'alert'} className={`text-xs leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
      </div>
    </form>
  );
}

export function PlatformBatchPaymentForm({ batches, accounts }: { batches: TreasuryEntry[]; accounts: TreasuryCashAccount[] }) {
  const queryClient = useQueryClient();
  const openBatches = batches.filter((batch) => Number(batch.remaining_amount || 0) > 0);
  const wallets = platformWalletOptions(accounts);
  const [batchId, setBatchId] = useState('');
  const [amount, setAmount] = useState('');
  const [walletId, setWalletId] = useState(() => wallets.length === 1 ? wallets[0].value : '');
  const [paidOn, setPaidOn] = useState('');
  const [reference, setReference] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const selected = openBatches.find((batch) => String(batch.id) === batchId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setSuccess(false);
    const paidDate = paidOn.trim() ? jalaliToIso(paidOn) : null;
    if (!batchId || !walletId || Number(amount) <= 0) { setMessage('گزارش ماهانه، کیف پول و مبلغ برداشت را تکمیل کن.'); return; }
    if (selected && Number(amount) > Number(selected.remaining_amount || 0)) { setMessage('مبلغ برداشت از مانده گزارش ماهانه بیشتر است.'); return; }
    if (paidOn.trim() && !paidDate) { setMessage('تاریخ برداشت معتبر نیست.'); return; }
    setLoading(true);
    try {
      await treasuryApi.payPlatformExpenseBatch(Number(batchId), { amount, bank_account_id: Number(walletId), paid_on: paidDate, external_reference: reference.trim() || null });
      setSuccess(true); setMessage('برداشت تجمیعی ثبت شد و مانده هزینه ماهانه به‌روزرسانی شد.');
      setAmount(''); setPaidOn(''); setReference('');
      await queryClient.invalidateQueries({ queryKey: [root] });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ثبت برداشت ناموفق بود.'); }
    finally { setLoading(false); }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div><h3 className="text-xs font-extrabold text-slate-900">ثبت برداشت بعدی از کیف پول</h3><p className="mt-1 text-[10px] leading-5 text-slate-500">اگر هنگام ثبت گزارش ماهانه همه هزینه‌ها کسر نشده بود، بعداً فقط مبلغی را ثبت کن که واقعاً از کیف پول کم شده است.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold text-slate-600">گزارش ماهانه دارای مانده *<div className="mt-1.5"><SearchableSelect value={batchId} onChange={(value) => { setBatchId(value); setAmount(''); }} options={openBatches.map((batch) => ({ value: String(batch.id), label: `${batch.supplier_name} · ${isoToJalali(batch.period_start).slice(0, 7)} · مانده ${moneyDisplay(batch.remaining_amount)}` }))} placeholder="انتخاب گزارش ماهانه" /></div></label>
        <label className="text-xs font-bold text-slate-600">مبلغ برداشت واقعی *<input type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="مبلغ کسرشده" className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-left text-sm outline-none focus:border-sky-400" /></label>
        <label className="text-xs font-bold text-slate-600">کیف پول *<div className="mt-1.5"><SearchableSelect value={walletId} onChange={setWalletId} options={wallets} placeholder="انتخاب کیف پول پلتفرم" /></div></label>
        <label className="text-xs font-bold text-slate-600">تاریخ دقیق برداشت (اختیاری)<div className="mt-1.5"><JalaliTextInput value={paidOn} onChange={setPaidOn} placeholder="اگر نمی‌دانی خالی بگذار" /></div><span className="mt-1 block text-[10px] font-normal text-slate-400">در صورت خالی بودن، تاریخ پایان دوره به‌صورت تجمیعی ثبت می‌شود.</span></label>
      </div>
      {selected && <p className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">مانده این گزارش: <strong>{moneyDisplay(selected.remaining_amount)} تومان</strong></p>}
      <label className="block text-xs font-bold text-slate-600">شماره پیگیری (اختیاری)<input value={reference} onChange={(event) => setReference(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
      <div className="flex flex-wrap items-center gap-3"><button type="submit" disabled={loading || !openBatches.length} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-50">{loading ? 'در حال ثبت…' : 'ثبت برداشت از کیف پول'}</button>{message && <span role={success ? 'status' : 'alert'} className={`text-xs leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}</div>
    </form>
  );
}

export function PlatformWalletReconciliationForm({ accounts }: { accounts: TreasuryCashAccount[] }) {
  const queryClient = useQueryClient();
  const wallets = platformWalletOptions(accounts);
  const currentJalali = isoToJalali(today);
  const [walletId, setWalletId] = useState(() => wallets.length === 1 ? wallets[0].value : '');
  const [periodOn, setPeriodOn] = useState(`${currentJalali.slice(0, 7)}/01`);
  const [actualBalance, setActualBalance] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setSuccess(false);
    const period = jalaliToIso(periodOn);
    if (!walletId || !period || actualBalance.trim() === '' || Number(actualBalance) < 0) { setMessage('کیف پول، ماه گزارش و موجودی واقعی پایان ماه را تکمیل کن.'); return; }
    setLoading(true);
    try {
      const result = await treasuryApi.createWalletReconciliation({ cash_account_id: Number(walletId), period_on: period, actual_balance: actualBalance, notes: notes.trim() || null });
      const diff = Number(result.difference || 0);
      setSuccess(true); setMessage(diff === 0 ? 'مغایرت‌گیری موفق است؛ موجودی واقعی و دفتری برابرند.' : `مغایرت ثبت شد: ${moneyDisplay(Math.abs(diff))} تومان ${diff > 0 ? 'بیشتر از دفتر' : 'کمتر از دفتر'}؛ هنوز هیچ تعدیلی خودکار ثبت نشده است.`);
      setActualBalance(''); setNotes(''); await queryClient.invalidateQueries({ queryKey: [root] });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ثبت مغایرت‌گیری ناموفق بود.'); }
    finally { setLoading(false); }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
      <div><h3 className="text-xs font-extrabold text-slate-900">مغایرت‌گیری پایان ماه کیف پول</h3><p className="mt-1 text-[10px] leading-5 text-slate-500">موجودی واقعی را از پنل فروشنده وارد کن؛ داریو آن را با مانده دفتر کل تا پایان همان ماه مقایسه می‌کند. اختلاف به‌صورت خودکار اصلاح نمی‌شود.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-bold text-slate-600">کیف پول *<div className="mt-1.5"><SearchableSelect value={walletId} onChange={setWalletId} options={wallets} placeholder="انتخاب کیف پول" /></div></label>
        <label className="text-xs font-bold text-slate-600">ماه گزارش *<div className="mt-1.5"><JalaliTextInput value={periodOn} onChange={setPeriodOn} placeholder="۱۴۰۵/۰۸/۰۱" /></div></label>
        <label className="text-xs font-bold text-slate-600">موجودی واقعی پایان ماه *<input type="number" min="0" step="1" value={actualBalance} onChange={(event) => setActualBalance(event.target.value)} placeholder="موجودی پنل دیجی‌کالا" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm outline-none focus:border-amber-400" /></label>
      </div>
      <label className="block text-xs font-bold text-slate-600">یادداشت (اختیاری)<input value={notes} onChange={(event) => setNotes(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" /></label>
      <div className="flex flex-wrap items-center gap-3"><button type="submit" disabled={loading} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-extrabold text-white disabled:opacity-50">{loading ? 'در حال بررسی…' : 'مقایسه موجودی کیف پول'}</button>{message && <span role={success ? 'status' : 'alert'} className={`text-xs leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}</div>
    </form>
  );
}

export function CashTransferForm({
  accounts,
  balances,
  accountsLoading,
  accountsError,
  balancesLoading,
}: {
  accounts: TreasuryCashAccount[];
  balances: TreasuryCashBalance[];
  accountsLoading: boolean;
  accountsError: boolean;
  balancesLoading: boolean;
}) {
  const queryClient = useQueryClient();
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [amount, setAmount] = useState('');
  const [feeAmount, setFeeAmount] = useState('0');
  const [transferredOn, setTransferredOn] = useState(isoToJalali(today));
  const [externalReference, setExternalReference] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);

  const balanceFor = (accountId: string) =>
    balances.find((row) => Number(row.id) === Number(accountId));

  const accountOptions = accounts.map((account) => ({
    value: String(account.id),
    label: `${account.name} · ${accountKindLabel(account.kind)}`,
    keywords: `${account.account_code} ${account.kind} ${account.name} ${balanceFor(String(account.id))?.balance ?? ''}`,
  }));

  const source = accounts.find((row) => String(row.id) === sourceId);
  const target = accounts.find((row) => String(row.id) === targetId);
  const sourceBalance = balanceFor(sourceId);
  const targetBalance = balanceFor(targetId);
  const gross = Number(amount || 0);
  const fee = Number(feeAmount || 0);
  const net = Math.max(0, gross - fee);
  const walletOverdraw = source?.kind === 'platform_wallet'
    && !!sourceBalance
    && Number.isFinite(Number(sourceBalance.balance))
    && gross > Number(sourceBalance.balance);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setSuccess(false);

    if (accountsLoading) return setMessage('فهرست حساب‌ها هنوز بارگذاری نشده است؛ چند لحظه صبر کن.');
    if (accountsError) return setMessage('فهرست حساب‌ها بارگذاری نشد؛ صفحه را تازه‌سازی کن و دوباره تلاش کن.');
    if (!accounts.length) return setMessage('هنوز حساب بانکی، صندوق یا کیف پولی تعریف نشده است. ابتدا از اطلاعات پایه حساب بساز.');
    if (!sourceId || !targetId) return setMessage('حساب مبدأ و مقصد را از فهرست نام حساب‌ها انتخاب کن.');
    if (sourceId === targetId) return setMessage('حساب مبدأ و مقصد نمی‌توانند یکسان باشند.');
    if (!Number.isFinite(gross) || gross <= 0) return setMessage('مبلغ انتقال باید بیشتر از صفر باشد.');
    if (!Number.isFinite(fee) || fee < 0 || fee >= gross) return setMessage('کارمزد باید صفر یا بیشتر و از مبلغ انتقال کمتر باشد.');
    if (walletOverdraw) return setMessage('مبلغ انتقال از مانده دفتری کیف پول بیشتر است؛ ابتدا موجودی را بررسی کن.');
    const transferredDate = jalaliToIso(transferredOn);
    if (!transferredDate) return setMessage('تاریخ شمسی انتقال معتبر نیست.');
    if (description.trim().length < 3) return setMessage('شرح انتقال را وارد کن تا بعداً قابل پیگیری باشد.');
    if (externalReference.trim() && externalReference.trim().length < 4) {
      return setMessage('شماره پیگیری باید حداقل ۴ نویسه باشد؛ اگر شماره‌ای نداری خالی بگذار.');
    }

    setLoading(true);
    try {
      await workflowApi.submit('/treasury/cash-transfers', {
        source_cash_id: Number(sourceId),
        target_cash_id: Number(targetId),
        amount: String(gross),
        fee_amount: String(fee),
        transferred_on: transferredDate,
        external_reference: externalReference.trim() || null,
        description: description.trim(),
      });
      setSuccess(true);
      setMessage('انتقال با موفقیت ثبت شد؛ مانده حساب مبدأ و مقصد به‌روزرسانی می‌شود.');
      setAmount('');
      setFeeAmount('0');
      setExternalReference('');
      setDescription('');
      await queryClient.invalidateQueries({ queryKey: [root] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'ثبت انتقال ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }

  const AccountSummary = ({ account, balance, label }: {
    account?: TreasuryCashAccount;
    balance?: TreasuryCashBalance;
    label: string;
  }) => account ? (
    <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-extrabold text-slate-800">{account.name}</span>
        <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600">{accountKindLabel(account.kind)}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
        <span>کد حساب: {account.account_code}</span>
        <span>{balancesLoading ? 'در حال دریافت مانده…' : balance ? `مانده دفتری: ${moneyDisplay(balance.balance)} تومان` : 'مانده دفتری در دسترس نیست'}</span>
      </div>
    </div>
  ) : (
    <p className="mt-1.5 text-[10px] text-slate-400">{label}</p>
  );

  if (accountsLoading) {
    return <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">در حال دریافت فهرست حساب‌های بانک، صندوق و کیف پول…</div>;
  }

  if (accountsError) {
    return <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs leading-6 text-rose-800">فهرست حساب‌ها دریافت نشد. اتصال پنل به بک‌اند و دسترسی خزانه را بررسی کن؛ در این فرم شناسه حساب به‌صورت دستی درخواست نمی‌شود.</div>;
  }

  if (!accounts.length) {
    return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">
      هنوز حسابی برای انتقال تعریف نشده است. ابتدا به «اطلاعات پایه ← افزودن اطلاعات پایه» برو و حساب بانک، صندوق یا کیف پول پلتفرم را با نام و کد حسابداری ثبت کن؛ سپس این فرم به‌صورت خودکار فهرست نام حساب‌ها را نمایش می‌دهد.
    </div>;
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[var(--dario-shadow-card)] sm:p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-700"><Wallet className="h-5 w-5"/></span>
        <div className="min-w-0">
          <h3 className="text-sm font-extrabold text-slate-900">انتقال وجه بین حساب‌های خزانه</h3>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">حساب‌ها را با نام انتخاب کن؛ شناسه داخلی و کد حسابداری فقط برای کنترل نمایش داده می‌شوند.</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <label className="block text-[11px] font-bold text-slate-600">حساب مبدأ · پول از این حساب خارج می‌شود</label>
          <div className="mt-1.5">
            <SearchableSelect value={sourceId} onChange={setSourceId} options={accountOptions}
              placeholder="جستجو و انتخاب حساب مبدأ" searchPlaceholder="نام بانک، صندوق یا کیف پول را جستجو کن…"
              required clearable={false}/>
          </div>
          <AccountSummary account={source} balance={sourceBalance} label="پس از انتخاب، نوع حساب و مانده آن نمایش داده می‌شود."/>
          {walletOverdraw && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[10px] leading-5 text-rose-700">مبلغ واردشده از مانده دفتری این کیف پول بیشتر است.</p>}
        </div>
        <div className="min-w-0">
          <label className="block text-[11px] font-bold text-slate-600">حساب مقصد · پول به این حساب اضافه می‌شود</label>
          <div className="mt-1.5">
            <SearchableSelect value={targetId} onChange={setTargetId} options={accountOptions.map((option) => ({
              ...option, disabled: option.value === sourceId,
            }))} placeholder="جستجو و انتخاب حساب مقصد" searchPlaceholder="نام بانک، صندوق یا کیف پول را جستجو کن…"
              required clearable={false}/>
          </div>
          <AccountSummary account={target} balance={targetBalance} label="حساب مقصد را انتخاب کن تا مشخصات آن نمایش داده شود."/>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="block text-[11px] font-bold text-slate-600">مبلغ ناخالص خروج از مبدأ
          <input type="number" min="0.01" step="any" value={amount} onChange={(event) => setAmount(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100" placeholder="مبلغ به تومان"/>
        </label>
        <label className="block text-[11px] font-bold text-slate-600">کارمزد انتقال
          <input type="number" min="0" step="any" value={feeAmount} onChange={(event) => setFeeAmount(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100" placeholder="در صورت نداشتن، صفر"/>
        </label>
        <label className="block text-[11px] font-bold text-slate-600">تاریخ انتقال (شمسی)
          <JalaliTextInput value={transferredOn} onChange={setTransferredOn}/>
        </label>
        <label className="block text-[11px] font-bold text-slate-600">شماره پیگیری (اختیاری)
          <input value={externalReference} onChange={(event) => setExternalReference(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100" placeholder="اگر شماره‌ای نداری خالی بگذار"/>
        </label>
      </div>

      <label className="block text-[11px] font-bold text-slate-600">شرح انتقال
        <input value={description} onChange={(event) => setDescription(event.target.value)}
          className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100"
          placeholder="مثلاً آزادسازی موجودی کیف پول دیجی‌کالا"/>
      </label>

      <div className="grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-3">
        <div><p className="text-[10px] text-slate-500">خروج از حساب مبدأ</p><p className="mt-1 text-sm font-extrabold text-slate-800">{moneyDisplay(gross)} تومان</p></div>
        <div><p className="text-[10px] text-slate-500">کارمزد انتقال</p><p className="mt-1 text-sm font-extrabold text-rose-700">{moneyDisplay(fee)} تومان</p></div>
        <div><p className="text-[10px] text-slate-500">ورودی خالص به مقصد</p><p className="mt-1 text-sm font-extrabold text-emerald-700">{moneyDisplay(net)} تومان</p></div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
        <button type="submit" disabled={loading || !sourceId || !targetId || sourceId === targetId || walletOverdraw}
          className="inline-flex min-h-10 items-center justify-center rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50">
          {loading ? 'در حال ثبت انتقال…' : 'ثبت انتقال بین حساب‌ها'}
        </button>
        {message && <span role={success ? 'status' : 'alert'} className={`text-[11px] leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
      </div>
    </form>
  );
}
