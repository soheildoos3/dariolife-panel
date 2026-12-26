import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { workflowApi } from '../../api/workflow';
import type { SalesInvoice } from '../../api/types';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { numberFa, moneyWholeFa as moneyDisplay } from '../../lib/format';
import { jalaliToIso, isoToJalali, today, type Entry } from '../erp/WorkflowUI';
import {
  valueText,
  emptySettlementAllocation,
  addMonthsToIsoDate,
  JalaliTextInput,
  type AllocationDraft,
  type PurchaseLineDraft,
} from './TreasuryShared';

export function PurchaseOrderForm({ supplierOptions, materialOptions, locationOptions }: {
  supplierOptions: { value: string; label: string }[];
  materialOptions: { value: string; label: string }[];
  locationOptions: { value: string; label: string }[];
}) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [orderedOn, setOrderedOn] = useState(isoToJalali(today));
  const [lines, setLines] = useState<PurchaseLineDraft[]>([{ material_id: '', location_id: '', quantity: '', unit_cost: '', freight_cost: '0' }]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [ok, setOk] = useState(false);
  const estimatedTotal = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unit_cost || 0) + Number(line.freight_cost || 0), 0);
  const updateLine = (index: number, patch: Partial<PurchaseLineDraft>) => setLines((old) => old.map((line, i) => i === index ? { ...line, ...patch } : line));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setOk(false);
    const orderedDate = jalaliToIso(orderedOn);
    if (!supplierId || !orderedDate) return setMessage('تأمین‌کننده و تاریخ شمسی معتبر را وارد کن.');
    if (lines.some((line) => !line.material_id || !line.location_id || Number(line.quantity) <= 0 || Number(line.unit_cost) < 0 || Number(line.freight_cost || 0) < 0)) {
      return setMessage('برای هر ردیف، ماده اولیه، محل انبار، مقدار و قیمت معتبر وارد کن.');
    }
    setLoading(true);
    try {
      await workflowApi.submit('/treasury/purchases', {
        supplier_id: Number(supplierId), supplier_ref: supplierRef.trim() || null, ordered_on: orderedDate,
        lines: lines.map((line) => ({
          material_id: Number(line.material_id), location_id: Number(line.location_id),
          quantity: line.quantity, unit_cost: line.unit_cost, freight_cost: line.freight_cost || '0',
        })),
      });
      setOk(true); setMessage('سفارش خرید ثبت شد؛ برای ورود کالا به موجودی، ابتدا باید سفارش تأیید و سپس رسید انبار ثبت شود.');
      setSupplierRef(''); setLines([{ material_id: '', location_id: '', quantity: '', unit_cost: '', freight_cost: '0' }]);
      await queryClient.invalidateQueries({ queryKey: ['treasury'] });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ثبت سفارش خرید ناموفق بود.'); }
    finally { setLoading(false); }
  }

  return <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div><h3 className="text-sm font-black text-slate-900">ثبت سفارش خرید از تأمین‌کننده</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">یک سفارش می‌تواند چند ماده اولیه داشته باشد. قیمت واحد و هزینه حمل هر ردیف را جدا وارد کن؛ ثبت سفارش هنوز کالا را وارد انبار نمی‌کند.</p></div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-xs font-bold text-slate-600">تأمین‌کننده
        <div className="mt-2"><SearchableSelect value={supplierId} onChange={setSupplierId} options={supplierOptions} placeholder="انتخاب تأمین‌کننده"/></div>
      </label>
      <label className="text-xs font-bold text-slate-600">تاریخ سفارش (شمسی)
        <div className="mt-2"><JalaliTextInput value={orderedOn} onChange={setOrderedOn}/></div>
      </label>
      <label className="text-xs font-bold text-slate-600">شماره فاکتور فروشنده (اختیاری)
        <input value={supplierRef} onChange={(event) => setSupplierRef(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="شماره روی فاکتور خرید"/>
      </label>
    </div>
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-black text-slate-800">اقلام سفارش</h4>
        <button type="button" onClick={() => setLines((old) => [...old, { material_id: '', location_id: '', quantity: '', unit_cost: '', freight_cost: '0' }])} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold">+ افزودن ماده اولیه</button>
      </div>
      {lines.map((line, index) => <div key={index} className="space-y-3 rounded-xl bg-slate-50 p-3">
        <div className="flex items-center justify-between"><strong className="text-xs">ردیف {numberFa(index + 1)}</strong><button type="button" disabled={lines.length === 1} onClick={() => setLines((old) => old.filter((_, i) => i !== index))} className="text-xs font-bold text-rose-700 disabled:opacity-40">حذف ردیف</button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-600">ماده اولیه
            <div className="mt-1.5"><SearchableSelect value={line.material_id} onChange={(value) => updateLine(index, { material_id: value })} options={materialOptions} placeholder="جستجو و انتخاب ماده"/></div>
          </label>
          <label className="text-xs font-bold text-slate-600">انبار و محل تحویل
            <div className="mt-1.5"><SearchableSelect value={line.location_id} onChange={(value) => updateLine(index, { location_id: value })} options={locationOptions} placeholder="محل دقیق دریافت کالا"/></div>
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {([
            ['quantity', 'مقدار خرید'],
            ['unit_cost', 'قیمت هر واحد'],
            ['freight_cost', 'هزینه حمل این ردیف'],
          ] as const).map(([key, label]) => <label key={key} className="text-xs font-bold text-slate-600">{label}
            <input type="number" min={key === 'quantity' ? '0.0001' : '0'} step="any" value={line[key]} onChange={(event) => updateLine(index, { [key]: event.target.value })} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder={key === 'freight_cost' ? '۰' : 'مبلغ یا مقدار'}/>
          </label>)}
        </div>
        <p className="text-left text-xs font-bold text-slate-600">جمع این ردیف: {moneyDisplay(Number(line.quantity || 0) * Number(line.unit_cost || 0) + Number(line.freight_cost || 0))}</p>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
      <span className="text-xs text-slate-500">جمع تقریبی سفارش (قبل از تأیید)</span><strong className="text-base">{moneyDisplay(estimatedTotal)}</strong>
    </div>
    <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
      <button disabled={loading} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">{loading ? 'در حال ثبت…' : 'ثبت سفارش خرید'}</button>
      {message && <span className={`text-xs leading-6 ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
    </div>
  </form>;
}

export function InstallmentPlanForm({ invoiceOptions, invoiceId, onInvoiceChange, selectedInvoice, existingInstallments, installmentsLoading, hasExistingCollections, collectionsLoading, expectedAmount }: {
  invoiceOptions: { value: string; label: string }[];
  invoiceId: string;
  onInvoiceChange: (value: string) => void;
  selectedInvoice?: SalesInvoice;
  existingInstallments: Entry[];
  installmentsLoading: boolean;
  hasExistingCollections: boolean;
  collectionsLoading: boolean;
  expectedAmount: number;
}) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState([{ due_on: '', amount: '' }]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [ok, setOk] = useState(false);
  const total = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setOk(false);
    if (!invoiceId || !selectedInvoice) return setMessage('ابتدا فاکتور فروش را انتخاب کن.');
    if (installmentsLoading || collectionsLoading) return setMessage('در حال بررسی سوابق مالی فاکتور هستیم؛ چند لحظه صبر کن.');
    if (existingInstallments.length) return setMessage('برای این فاکتور قبلاً برنامه اقساط مشتری ثبت شده است؛ برنامه جدید نساز.');
    if (hasExistingCollections) return setMessage('برای این فاکتور قبلاً دریافت یا برنامه تسویه پلتفرم ثبت شده است؛ برنامه اقساط مشتری قابل افزودن نیست.');
    const installments = rows.map((row) => ({ due_on: jalaliToIso(row.due_on), amount: row.amount }));
    if (installments.some((row) => !row.due_on || !row.amount || Number(row.amount) <= 0)) {
      return setMessage('برای هر قسط، تاریخ شمسی معتبر و مبلغ بیشتر از صفر وارد کن.');
    }
    const dueDates = installments.map((row) => row.due_on);
    if (new Set(dueDates).size !== dueDates.length) return setMessage('تاریخ سررسید اقساط باید با هم متفاوت باشد.');
    if (dueDates.some((due, index) => index > 0 && due < dueDates[index - 1])) return setMessage('سررسید اقساط را از تاریخ زودتر به دیرتر مرتب کن.');
    if (Math.round(total * 100) !== Math.round(expectedAmount * 100)) {
      return setMessage(`جمع اقساط باید دقیقاً برابر مانده فاکتور (${moneyDisplay(expectedAmount)}) باشد.`);
    }
    setLoading(true);
    try {
      await workflowApi.submit(`/treasury/invoices/${invoiceId}/installments`, { installments });
      setOk(true); setMessage('برنامه اقساط با موفقیت ثبت شد.');
      await queryClient.invalidateQueries({ queryKey: ['treasury'] });
      await queryClient.invalidateQueries({ queryKey: ['treasury', 'installments', Number(invoiceId)] });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ثبت برنامه اقساط ناموفق بود.'); }
    finally { setLoading(false); }
  }

  return <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div><h3 className="text-sm font-black text-slate-900">تقسیم مبلغ فاکتور به چند قسط</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">این برنامه فقط وقتی است که خود مشتری مستقیماً به فروشگاه پرداخت می‌کند؛ برای واریزی اقساطی دیجی‌کالا و پلتفرم‌ها از فرم جداگانه استفاده کن.</p></div>
    <label className="block text-xs font-bold text-slate-600">فاکتور فروش
      <div className="mt-2"><SearchableSelect value={invoiceId} onChange={onInvoiceChange} options={invoiceOptions} placeholder="جستجو با شماره فاکتور یا سفارش پلتفرم" /></div>
    </label>
    {selectedInvoice && <div className="grid gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-3">
      <p>شماره فاکتور: <strong>{selectedInvoice.number}</strong></p>
      <p>شماره سفارش پلتفرم: <strong>{selectedInvoice.external_reference || '—'}</strong></p>
      <p>مانده قابل برنامه‌ریزی: <strong>{moneyDisplay(expectedAmount)}</strong></p>
    </div>}
    {existingInstallments.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">برای این فاکتور برنامه اقساط مشتری ثبت شده است؛ برنامه جدید ثبت نکن.</p>}
    {hasExistingCollections && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">برای این فاکتور قبلاً دریافت یا طلب از پلتفرم ثبت شده است. برای جلوگیری از ثبت دوباره، برنامه اقساط مشتری غیرفعال است.</p>}
    <div className="space-y-3">
      {rows.map((row, index) => <div key={index} className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs font-bold text-slate-600">سررسید قسط {numberFa(index + 1)}
          <div className="mt-1.5"><JalaliTextInput value={row.due_on} onChange={(value) => setRows((old) => old.map((item, i) => i === index ? { ...item, due_on: value } : item))} /></div>
        </label>
        <label className="text-xs font-bold text-slate-600">مبلغ قسط
          <input type="number" min="1" step="any" value={row.amount} onChange={(event) => setRows((old) => old.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder="مبلغ به واحد پولی سیستم"/>
        </label>
        <div className="flex items-end"><button type="button" disabled={rows.length === 1} onClick={() => setRows((old) => old.filter((_, i) => i !== index))} className="min-h-10 rounded-xl border border-rose-200 px-3 text-xs font-bold text-rose-700 disabled:opacity-40">حذف قسط</button></div>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <button type="button" onClick={() => setRows((old) => [...old, { due_on: '', amount: '' }])} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50">+ افزودن قسط</button>
      <p className="text-sm font-black text-slate-900">جمع اقساط: {moneyDisplay(total)}</p>
    </div>
    <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
      <button disabled={loading || installmentsLoading || collectionsLoading || !invoiceId || existingInstallments.length > 0 || hasExistingCollections} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">{loading ? 'در حال ثبت…' : existingInstallments.length || hasExistingCollections ? 'امکان ثبت برنامه جدید نیست' : 'ثبت برنامه اقساط مشتری'}</button>
      {message && <span className={`text-xs ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
    </div>
  </form>;
}

export function SettlementBatchForm({ bankOptions, collections }: {
  bankOptions: { value: string; label: string }[];
  collections: Entry[];
}) {
  const queryClient = useQueryClient();
  const [bankId, setBankId] = useState('');
  const [channel, setChannel] = useState('');
  const [date, setDate] = useState(isoToJalali(today));
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<AllocationDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const platformName = ({ digikala: 'دیجی‌کالا', snappay: 'اسنپ‌پی', torobpay: 'ترب' } as Record<string, string>)[channel];
    if (!channel) return;
    if (!platformName) { setBankId(''); return; }
    const wallet = bankOptions.find((option) => option.label.includes(platformName) && option.label.includes('کیف پول'));
    setBankId(wallet?.value || '');
  }, [channel, bankOptions]);
  const availableCollections = collections.filter((item) =>
    Number(item.pending_settlement_amount ?? item.amount ?? 0) > 0 &&
    (!channel || String(item.channel) === channel)
  );
  const collectionLabel = (id: string) => {
    const row = collections.find((item) => String(item.id) === id);
    if (!row) return 'وصول را انتخاب کن';
    const isPlatformPlan = ['digikala', 'snappay', 'torobpay', 'other'].includes(String(row.channel));
    const kind = row.installment_id ? 'قسط مشتری' : isPlatformPlan ? 'طلب از پلتفرم' : 'دریافت مستقیم';
    const due = row.due_on ? (isoToJalali(String(row.due_on)) || String(row.due_on)) : 'بدون سررسید';
    return `فاکتور ${row.invoice_number || row.invoice_id} · سفارش ${row.platform_order_number || '—'} · ${kind} · موعد ${due} · مانده ${moneyDisplay(row.pending_settlement_amount)}`;
  };
  const updateRow = (index: number, patch: Partial<AllocationDraft>) => setRows((old) => old.map((row, i) => i === index ? { ...row, ...patch } : row));
  const gross = rows.reduce((sum, row) => sum + Number(row.gross_amount || 0), 0);
  const gatewayFees = rows.reduce((sum, row) => sum + Number(row.gateway_fee_amount || 0), 0);
  const net = gross - gatewayFees;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setOk(false);
    const settlementDate = jalaliToIso(date);
    if (!bankId || !channel || !settlementDate || (reference.trim() && reference.trim().length < 4) || !rows.length) {
      return setMessage('کانال، حساب مقصد، تاریخ معتبر و حداقل یک وصول را تکمیل کن؛ شماره پیگیری اختیاری است.');
    }
    const ids = rows.map((row) => row.collection_id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) return setMessage('هر وصول را فقط یک بار انتخاب کن.');
    const allocations = rows.map((row) => ({
      collection_id: Number(row.collection_id),
      gross_amount: row.gross_amount,
      gateway_fee_amount: row.gateway_fee_amount || '0',
    }));
    if (allocations.some((row) => Number(row.gross_amount) <= 0 || Number(row.gateway_fee_amount) < 0 || Number(row.gateway_fee_amount) >= Number(row.gross_amount))) {
      return setMessage('مبلغ قابل تسویه باید بیشتر از صفر باشد و کارمزد درگاه باید از آن کمتر باشد.');
    }
    setLoading(true);
    try {
      await workflowApi.submit('/treasury/settlement-batches', {
        bank_account_id: Number(bankId), settlement_date: settlementDate,
        external_reference: reference.trim() || null, allocations, notes: notes.trim() || null,
      });
      setOk(true); setMessage('واریز واقعی ثبت شد؛ مبلغ خالص به حساب مقصد اضافه و کارمزد درگاه در سرفصل 6260 ثبت شد.');
      setRows([]); setReference(''); setNotes('');
      await queryClient.invalidateQueries({ queryKey: ['treasury'] });
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ثبت تسویه ناموفق بود.'); }
    finally { setLoading(false); }
  }

  return <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div>
      <h3 className="text-sm font-black text-slate-900">ثبت واریز واقعی به کیف پول، بانک یا صندوق</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">کمیسیون پلتفرم و سایر کسورات قبلاً هنگام ثبت سفارش ثبت شده‌اند. اینجا فقط مبلغی را که واقعاً واریز شده و کارمزد درگاه همین واریز را وارد کن.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-bold text-slate-600">پلتفرم / کانال تسویه
        <select value={channel} onChange={(event) => { setChannel(event.target.value); setRows([]); setMessage(''); }} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
          <option value="">انتخاب پلتفرم یا کانال</option>
          <option value="digikala">دیجی‌کالا</option><option value="gateway">درگاه بانکی</option>
          <option value="torobpay">ترب‌پی</option><option value="snappay">اسنپ‌پی</option>
          <option value="direct">فروش مستقیم</option><option value="other">سایر پلتفرم‌ها</option>
        </select>
      </label>
      <label className="text-xs font-bold text-slate-600">حساب مقصد واقعی
        <div className="mt-2"><SearchableSelect value={bankId} onChange={setBankId} options={bankOptions} placeholder="کیف پول پلتفرم، بانک یا صندوقی که پول به آن اضافه شده" /></div>
        <span className="mt-1 block text-[10px] font-normal leading-5 text-slate-400">اگر وجه ابتدا به کیف پول دیجی‌کالا اضافه شده، همان کیف پول را انتخاب کن.</span>
      </label>
      <label className="text-xs font-bold text-slate-600">تاریخ واقعی اضافه‌شدن وجه (شمسی)
        <div className="mt-2"><JalaliTextInput value={date} onChange={setDate}/></div>
      </label>
      <label className="text-xs font-bold text-slate-600">شماره پیگیری تسویه (اختیاری)
        <input value={reference} onChange={(event) => setReference(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="شماره گزارش یا مرجع واریز"/>
        <span className="mt-1 block text-[10px] font-normal leading-5 text-slate-400">اگر شماره نداری خالی بگذار؛ سیستم رسید داخلی یکتا می‌سازد.</span>
      </label>
      <label className="text-xs font-bold text-slate-600 sm:col-span-2">یادداشت (اختیاری)
        <input value={notes} onChange={(event) => setNotes(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="مثلاً تسویه سفارش 123 یا گزارش تسویه دوره آبان"/>
      </label>
    </div>
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="text-xs font-black text-slate-800">سفارش‌ها / وصول‌های این واریز</h4><p className="mt-1 text-[10px] text-slate-500">یک واریزی می‌تواند مربوط به یک سفارش یا چند سفارش باشد.</p></div>
        <button type="button" disabled={!channel || !availableCollections.length} onClick={() => setRows((old) => [...old, emptySettlementAllocation()])} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold disabled:opacity-40">+ افزودن سفارش / وصول</button>
      </div>
      {!rows.length && <p className="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500">{channel ? (availableCollections.length ? 'برای شروع «افزودن سفارش / وصول» را بزن.' : 'برای این کانال، طلب یا وصولِ تسویه‌نشده‌ای وجود ندارد؛ ابتدا طلب سفارش را ثبت کن.') : 'ابتدا پلتفرم را انتخاب کن.'}</p>}
      {rows.map((row, index) => <div key={index} className="space-y-3 rounded-xl border border-slate-200 p-3">
        <div className="flex items-center justify-between"><strong className="text-xs">سفارش / وصول {numberFa(index + 1)}</strong><button type="button" onClick={() => setRows((old) => old.filter((_, i) => i !== index))} className="text-xs font-bold text-rose-700">حذف</button></div>
        <label className="block text-xs font-bold text-slate-600">انتخاب فاکتور یا طلب پلتفرم
          <select value={row.collection_id} onChange={(event) => { const selected = availableCollections.find((item) => String(item.id) === event.target.value); updateRow(index, { collection_id: event.target.value, gross_amount: selected ? String(selected.pending_settlement_amount ?? selected.amount ?? '') : '' }); }} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
            <option value="">انتخاب کن…</option>
            {availableCollections.map((item) => <option key={String(item.id)} value={String(item.id)} disabled={rows.some((other, i) => i !== index && other.collection_id === String(item.id))}>{collectionLabel(String(item.id))}</option>)}
          </select>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-600">مبلغ قابل تسویه این سفارش (پس از کسورات ثبت‌شده)
            <input type="number" min="0.01" step="any" value={row.gross_amount} onChange={(event) => updateRow(index, { gross_amount: event.target.value })} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="مبلغ خالص طلب از پلتفرم"/>
          </label>
          <label className="text-xs font-bold text-slate-600">کارمزد درگاه این واریز
            <input type="number" min="0" step="any" value={row.gateway_fee_amount} onChange={(event) => updateRow(index, { gateway_fee_amount: event.target.value })} className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="اگر ندارد، صفر"/>
          </label>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-xs"><span className="text-slate-500">خالص اضافه‌شده به حساب مقصد</span><strong className="text-emerald-700">{moneyDisplay(Number(row.gross_amount || 0) - Number(row.gateway_fee_amount || 0))}</strong></div>
      </div>)}
    </div>
    <div className="grid gap-2 rounded-xl bg-slate-900 p-3 text-xs text-white sm:grid-cols-3">
      <div><p className="text-slate-300">جمع مبلغ قابل تسویه</p><p className="mt-1 text-base font-black">{moneyDisplay(gross)}</p></div>
      <div><p className="text-slate-300">جمع کارمزد درگاه</p><p className="mt-1 text-base font-black text-rose-300">{moneyDisplay(gatewayFees)}</p></div>
      <div><p className="text-slate-300">خالص واریزی به حساب مقصد</p><p className="mt-1 text-base font-black text-emerald-300">{moneyDisplay(net)}</p></div>
    </div>
    <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
      <button disabled={loading || net <= 0 || !rows.length} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">{loading ? 'در حال ثبت…' : 'ثبت واریز واقعی'}</button>
      {message && <span role={ok ? 'status' : 'alert'} className={`text-xs leading-6 ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
    </div>
  </form>;
}



export function PlatformPayoutScheduleForm({ invoiceOptions, invoiceId, onInvoiceChange, selectedInvoice, existingInstallments, installmentsLoading, hasExistingCollections, collectionsLoading, receivablesLoading, expectedAmount }: {
  invoiceOptions: { value: string; label: string }[];
  invoiceId: string;
  onInvoiceChange: (value: string) => void;
  selectedInvoice?: SalesInvoice;
  existingInstallments: Entry[];
  installmentsLoading: boolean;
  hasExistingCollections: boolean;
  collectionsLoading: boolean;
  receivablesLoading: boolean;
  expectedAmount: number;
}) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState('');
  const [recordedOn, setRecordedOn] = useState(isoToJalali(today));
  const [grossAmount, setGrossAmount] = useState(expectedAmount > 0 ? String(expectedAmount) : '');
  const [commissionAmount, setCommissionAmount] = useState('0');
  const [otherDeductionAmount, setOtherDeductionAmount] = useState('0');
  const [payoutMode, setPayoutMode] = useState<'single' | 'multiple'>('single');
  const [rows, setRows] = useState([{ due_on: '', amount: expectedAmount > 0 ? String(expectedAmount) : '' }]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const gross = Number(grossAmount || 0);
  const commission = Number(commissionAmount || 0);
  const otherDeduction = Number(otherDeductionAmount || 0);
  const netExpectedAmount = Math.max(0, gross - commission - otherDeduction);
  const total = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const busy = installmentsLoading || collectionsLoading || receivablesLoading;
  const blocked = existingInstallments.length > 0 || hasExistingCollections;

  useEffect(() => {
    if (expectedAmount > 0 && !grossAmount) setGrossAmount(String(expectedAmount));
  }, [expectedAmount, grossAmount]);

  useEffect(() => {
    if (payoutMode === 'single' && rows.length === 1) {
      setRows((current) => current.length === 1
        ? [{ ...current[0], amount: netExpectedAmount > 0 ? String(netExpectedAmount) : '' }]
        : current);
    }
  }, [netExpectedAmount, payoutMode]);

  function chooseMode(mode: 'single' | 'multiple') {
    setPayoutMode(mode);
    if (mode === 'single') {
      setRows([{ due_on: rows[0]?.due_on || '', amount: netExpectedAmount > 0 ? String(netExpectedAmount) : '' }]);
    } else if (rows.length === 0) {
      setRows([{ due_on: '', amount: netExpectedAmount > 0 ? String(netExpectedAmount) : '' }]);
    }
    setMessage('');
  }

  function splitIntoFourMonthlyPayouts() {
    const recordedDate = jalaliToIso(recordedOn);
    if (!recordedDate || netExpectedAmount <= 0) {
      setMessage('ابتدا فاکتور معتبر و مبلغ خالص قابل دریافت را وارد کن.');
      return;
    }
    const totalCents = Math.round(netExpectedAmount * 100);
    const baseCents = Math.floor(totalCents / 4);
    const remainder = totalCents - baseCents * 4;
    setRows(Array.from({ length: 4 }, (_, index) => ({
      due_on: isoToJalali(addMonthsToIsoDate(recordedDate, index + 1)),
      amount: ((baseCents + (index < remainder ? 1 : 0)) / 100).toFixed(2),
    })));
    setMessage('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setSuccess(false);
    if (!invoiceId || !selectedInvoice) return setMessage('ابتدا فاکتور فروش را انتخاب کن.');
    if (!['shipped', 'partially_returned'].includes(selectedInvoice.status)) return setMessage('ثبت برنامه تسویه فقط برای فاکتور ارسال‌شده قابل انجام است.');
    if (busy) return setMessage('در حال بررسی سوابق فاکتور هستیم؛ چند لحظه صبر کن.');
    if (blocked) return setMessage('برای این فاکتور قبلاً برنامه اقساط مشتری یا طلب/وصول پلتفرم ثبت شده است؛ برنامه جدید نساز.');
    if (!channel) return setMessage('پلتفرم پرداخت‌کننده را انتخاب کن.');
    const recordedDate = jalaliToIso(recordedOn);
    if (!recordedDate) return setMessage('تاریخ ثبت طلب معتبر نیست؛ تاریخ شمسی را بررسی کن.');
    if (!Number.isFinite(gross) || gross <= 0) return setMessage('مبلغ ناخالص تسویه باید بیشتر از صفر باشد.');
    if (Math.round(gross * 100) !== Math.round(expectedAmount * 100)) {
      return setMessage(`مبلغ ناخالص باید برابر مانده فاکتور (${moneyDisplay(expectedAmount)}) باشد.`);
    }
    if (!Number.isFinite(commission) || commission < 0 || !Number.isFinite(otherDeduction) || otherDeduction < 0) {
      return setMessage('کمیسیون و سایر کسورات نمی‌توانند منفی باشند.');
    }
    if (commission + otherDeduction >= gross) return setMessage('مجموع کمیسیون و سایر کسورات باید از مبلغ ناخالص کمتر باشد.');
    if (netExpectedAmount <= 0) return setMessage('مبلغ خالص قابل دریافت باید بیشتر از صفر باشد.');
    if (payoutMode === 'single' && rows.length !== 1) return setMessage('برای تسویه یک‌مرحله‌ای فقط یک نوبت واریز باید وجود داشته باشد.');
    const payouts = rows.map((row) => ({ due_on: jalaliToIso(row.due_on), amount: row.amount }));
    if (payouts.some((row) => !row.due_on || !row.amount || Number(row.amount) <= 0)) {
      return setMessage('برای هر نوبت واریز، موعد شمسی معتبر و مبلغ بیشتر از صفر وارد کن.');
    }
    const dueDates = payouts.map((row) => row.due_on);
    if (new Set(dueDates).size !== dueDates.length) return setMessage('موعد نوبت‌های واریز باید با هم متفاوت باشد.');
    if (dueDates.some((due, index) => index > 0 && due < dueDates[index - 1])) return setMessage('موعد واریزها را از تاریخ زودتر به دیرتر مرتب کن.');
    if (Math.round(total * 100) !== Math.round(netExpectedAmount * 100)) {
      return setMessage(`جمع واریزی‌ها باید دقیقاً برابر مبلغ خالص (${moneyDisplay(netExpectedAmount)}) باشد.`);
    }
    setLoading(true);
    try {
      await workflowApi.submit('/treasury/platform-payout-plans', {
        invoice_id: Number(invoiceId), channel, recorded_on: recordedDate,
        gross_amount: grossAmount, commission_amount: commissionAmount,
        other_deduction_amount: otherDeductionAmount, installments: payouts,
      });
      setSuccess(true);
      setMessage('طلب و کسورات سفارش ثبت شد. هنگام دریافت واقعی، فقط مبلغ دریافتی و کارمزد درگاه را ثبت کن.');
      await queryClient.invalidateQueries({ queryKey: ['treasury'] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'ثبت طلب پلتفرم ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <h3 className="text-sm font-black text-slate-900">ثبت طلب و کسورات سفارش پلتفرم</h3>
        <p className="mt-1 text-xs leading-6 text-slate-500">برای هر فاکتور، مبلغ ناخالص، کمیسیون و سایر کسورات را یک‌بار وارد کن. مبلغ خالص و برنامه واریز به‌صورت خودکار محاسبه می‌شود.</p>
      </div>
      <label className="block text-xs font-bold text-slate-600">فاکتور فروش داریو
        <div className="mt-2"><SearchableSelect value={invoiceId} onChange={(value) => { onInvoiceChange(value); setChannel(''); setGrossAmount(''); setCommissionAmount('0'); setOtherDeductionAmount('0'); setRows([{ due_on: '', amount: '' }]); setPayoutMode('single'); setMessage(''); }} options={invoiceOptions} placeholder="جستجو با شماره فاکتور یا سفارش پلتفرم" /></div>
      </label>
      {selectedInvoice && <div className="grid gap-2 rounded-xl border border-violet-100 bg-violet-50/60 p-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
        <p>شماره فاکتور: <strong>{selectedInvoice.number}</strong></p>
        <p>شماره سفارش پلتفرم: <strong>{selectedInvoice.external_reference || 'ندارد'}</strong></p>
        <p>مبلغ فاکتور: <strong>{moneyDisplay(selectedInvoice.total_amount)}</strong></p>
        <p>مانده ناخالص قابل دریافت: <strong className="text-violet-800">{moneyDisplay(expectedAmount)}</strong></p>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold text-slate-600">پلتفرم پرداخت‌کننده
          <select value={channel} onChange={(event) => setChannel(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
            <option value="">انتخاب پلتفرم</option>
            <option value="digikala">دیجی‌کالا</option>
            <option value="snappay">اسنپ‌پی</option>
            <option value="torobpay">ترب‌پی</option>
            <option value="other">سایر پلتفرم‌ها</option>
          </select>
        </label>
        <label className="text-xs font-bold text-slate-600">تاریخ ثبت طلب (شمسی)
          <div className="mt-2"><JalaliTextInput value={recordedOn} onChange={setRecordedOn} /></div>
        </label>
      </div>
      <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-bold text-slate-600">مبلغ ناخالص تسویه
          <input type="number" min="0.01" step="any" value={grossAmount} onChange={(event) => setGrossAmount(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder="مبلغ فاکتور قبل از کسورات" />
        </label>
        <label className="text-xs font-bold text-slate-600">کمیسیون پلتفرم
          <input type="number" min="0" step="any" value={commissionAmount} onChange={(event) => setCommissionAmount(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder="۰" />
        </label>
        <label className="text-xs font-bold text-slate-600">سایر کسورات
          <input type="number" min="0" step="any" value={otherDeductionAmount} onChange={(event) => setOtherDeductionAmount(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder="۰" />
        </label>
        <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2.5">
          <p className="text-xs font-bold text-emerald-800">مبلغ خالص قابل دریافت</p>
          <p className="mt-2 text-lg font-black text-emerald-800">{moneyDisplay(netExpectedAmount)}</p>
        </div>
      </div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-3">
        <p className="text-xs font-black text-slate-800">روش واریز سهم فروشگاه توسط پلتفرم</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => chooseMode('single')} className={`rounded-xl border px-3 py-3 text-right text-xs ${payoutMode === 'single' ? 'border-violet-500 bg-violet-50 text-violet-900' : 'border-slate-200 bg-white text-slate-600'}`}>
            <strong className="block">یک‌مرحله‌ای</strong><span className="mt-1 block font-normal">کل مبلغ خالص در یک تاریخ واریز می‌شود.</span>
          </button>
          <button type="button" onClick={() => chooseMode('multiple')} className={`rounded-xl border px-3 py-3 text-right text-xs ${payoutMode === 'multiple' ? 'border-violet-500 bg-violet-50 text-violet-900' : 'border-slate-200 bg-white text-slate-600'}`}>
            <strong className="block">چندمرحله‌ای</strong><span className="mt-1 block font-normal">مبلغ خالص در چند تاریخ جداگانه واریز می‌شود.</span>
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-xs font-black text-slate-800">موعد و مبلغ خالص هر واریز</strong>
        {payoutMode === 'multiple' && <div className="flex flex-wrap gap-2">
          <button type="button" onClick={splitIntoFourMonthlyPayouts} disabled={busy || blocked || netExpectedAmount <= 0} className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-800 disabled:opacity-40">تقسیم مساوی به ۴ واریزی ماهانه</button>
          <button type="button" onClick={() => setRows((old) => [...old, { due_on: '', amount: '' }])} disabled={busy || blocked} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40">+ افزودن نوبت واریز</button>
        </div>}
      </div>
      {rows.map((row, index) => <div key={index} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs font-bold text-slate-600">موعد واریز {numberFa(index + 1)} (شمسی)
          <div className="mt-1.5"><JalaliTextInput value={row.due_on} onChange={(value) => setRows((old) => old.map((item, i) => i === index ? { ...item, due_on: value } : item))} /></div>
        </label>
        <label className="text-xs font-bold text-slate-600">مبلغ خالص واریز {numberFa(index + 1)}
          <input type="number" min="0.01" step="any" value={row.amount} onChange={(event) => setRows((old) => old.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" placeholder="مبلغ پس از کسورات" />
        </label>
        {payoutMode === 'multiple' && <div className="flex items-end"><button type="button" disabled={rows.length === 1 || blocked} onClick={() => setRows((old) => old.filter((_, i) => i !== index))} className="min-h-10 rounded-xl border border-rose-200 px-3 text-xs font-bold text-rose-700 disabled:opacity-40">حذف نوبت</button></div>}
      </div>)}
      {existingInstallments.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">برای این فاکتور برنامه اقساط مستقیم مشتری وجود دارد؛ این دو روش را برای یک فاکتور با هم ثبت نکن.</p>}
      {hasExistingCollections && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-900">برای این فاکتور قبلاً دریافت یا طلب پلتفرم ثبت شده است؛ برنامه جدید ثبت نکن.</p>}
      <div className="grid gap-2 rounded-xl bg-slate-900 p-3 text-xs text-white sm:grid-cols-3">
        <div><p className="text-slate-300">مبلغ ناخالص</p><p className="mt-1 text-base font-black">{moneyDisplay(gross)}</p></div>
        <div><p className="text-slate-300">کمیسیون و سایر کسورات</p><p className="mt-1 text-base font-black text-rose-300">{moneyDisplay(commission + otherDeduction)}</p></div>
        <div><p className="text-slate-300">جمع برنامه واریز خالص</p><p className="mt-1 text-base font-black text-emerald-300">{moneyDisplay(total)} <span className="text-slate-300">/ {moneyDisplay(netExpectedAmount)}</span></p></div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
        <button disabled={loading || busy || blocked || !invoiceId || expectedAmount <= 0 || !selectedInvoice} className="rounded-lg bg-[var(--dario-brand)] px-5 py-2.5 text-sm font-semibold text-[var(--dario-on-brand)] disabled:opacity-50">{loading ? 'در حال ثبت…' : blocked ? 'امکان ثبت برنامه جدید نیست' : 'ثبت طلب و کسورات سفارش'}</button>
        {message && <span role={success ? 'status' : 'alert'} className={`text-xs leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
      </div>
    </form>
  );
}


export function CollectionReceiptForm({ invoiceOptions, invoiceId, onInvoiceChange, selectedInvoice, salesChannelName, existingInstallments, installmentsLoading, balanceLoading, outstandingAmount }: {
  invoiceOptions: { value: string; label: string }[];
  invoiceId: string;
  onInvoiceChange: (value: string) => void;
  selectedInvoice?: SalesInvoice;
  salesChannelName: string;
  existingInstallments: Entry[];
  installmentsLoading: boolean;
  balanceLoading: boolean;
  outstandingAmount: number;
}) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState('');
  const [amount, setAmount] = useState('');
  const [collectedOn, setCollectedOn] = useState(isoToJalali(today));
  const [dueOn, setDueOn] = useState('');
  const [installmentId, setInstallmentId] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const hasPlan = existingInstallments.length > 0;
  const selectedInstallment = existingInstallments.find((row) => String(row.id) === installmentId);
  const installmentRemaining = selectedInstallment
    ? Math.max(0, Number(selectedInstallment.amount || 0) - Number(selectedInstallment.paid_amount || 0))
    : 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setSuccess(false);
    const collectedDate = jalaliToIso(collectedOn);
    const dueDate = dueOn.trim() ? jalaliToIso(dueOn) : null;
    const numericAmount = Number(amount);
    if (!invoiceId || !selectedInvoice) return setMessage('ابتدا فاکتور فروش را انتخاب کن.');
    if (!['shipped', 'partially_returned'].includes(selectedInvoice.status)) {
      return setMessage('ثبت دریافت فقط برای فاکتوری مجاز است که ارسال شده باشد.');
    }
    if (!channel) return setMessage('روش واقعی دریافت از مشتری را انتخاب کن.');
    if (externalReference.trim() && externalReference.trim().length < 4) return setMessage('شماره پیگیری واردشده باید حداقل ۴ نویسه باشد؛ برای دریافت بدون مرجع فیلد را خالی بگذار.');
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return setMessage('مبلغ دریافت‌شده باید بیشتر از صفر باشد.');
    if (!collectedDate) return setMessage('تاریخ وصول را به شکل شمسی سال/ماه/روز وارد کن.');
    if (dueOn.trim() && !dueDate) return setMessage('موعد تسویه شمسی معتبر نیست.');
    if (numericAmount > outstandingAmount + 0.0001) return setMessage(`مبلغ از مانده قابل دریافت فاکتور (${moneyDisplay(outstandingAmount)}) بیشتر است.`);
    if (installmentsLoading || balanceLoading) return setMessage('در حال بارگذاری وضعیت مالی فاکتور هستیم؛ چند لحظه صبر کن.');
    if (hasPlan && !installmentId) return setMessage('برای این فاکتور برنامه اقساط وجود دارد؛ قسطی را که مشتری پرداخت کرده انتخاب کن.');
    if (installmentId && (!selectedInstallment || numericAmount > installmentRemaining + 0.0001)) {
      return setMessage(`مبلغ از مانده قسط انتخاب‌شده (${moneyDisplay(installmentRemaining)}) بیشتر است.`);
    }
    setLoading(true);
    try {
      await workflowApi.submit('/treasury/collections', {
        invoice_id: Number(invoiceId),
        channel,
        amount: String(amount),
        collected_on: collectedDate,
        due_on: dueDate,
        installment_id: installmentId ? Number(installmentId) : null,
        external_reference: externalReference.trim() || null,
      });
      setSuccess(true);
      setMessage('دریافت وجه ثبت شد. اگر پول هنوز به بانک واریز نشده، بعداً از بخش «ثبت تسویه بانکی» آن را ثبت کن.');
      setAmount('');
      setDueOn('');
      setInstallmentId('');
      setExternalReference('');
      await queryClient.invalidateQueries({ queryKey: ['treasury'] });
      await queryClient.invalidateQueries({ queryKey: ['treasury', 'installments', Number(invoiceId)] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'ثبت دریافت وجه ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <h3 className="text-sm font-black text-slate-900">ثبت دریافت مستقیم از مشتری</h3>
        <p className="mt-1 text-xs leading-6 text-slate-500">این فرم برای فروش مستقیم یا پرداختی است که مشتری مستقیماً به فروشگاه انجام داده است. واریزی پلتفرم‌ها را در برنامه تسویه پلتفرم ثبت کن.</p>
      </div>
      <label className="block text-xs font-bold text-slate-600">فاکتور فروش داریو
        <div className="mt-2"><SearchableSelect value={invoiceId} onChange={(value) => { onInvoiceChange(value); setInstallmentId(''); setChannel(''); setMessage(''); }} options={invoiceOptions} placeholder="با شماره فاکتور یا سفارش پلتفرم جستجو کن"/></div>
      </label>
      {selectedInvoice && (
        <div className="grid gap-2 rounded-xl border border-sky-100 bg-sky-50/60 p-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
          <p>شماره فاکتور: <strong>{selectedInvoice.number}</strong></p>
          <p>شماره سفارش پلتفرم: <strong>{selectedInvoice.external_reference || 'ندارد'}</strong></p>
          <p>کانال فروش فاکتور: <strong>{salesChannelName || '—'}</strong></p>
          <p>مبلغ فاکتور: <strong>{moneyDisplay(selectedInvoice.total_amount)}</strong></p>
          <p>مانده قابل دریافت: <strong className="text-amber-800">{moneyDisplay(outstandingAmount)}</strong></p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="text-xs font-bold text-slate-600">روش واقعی دریافت پول
          <select value={channel} onChange={(event) => setChannel(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
            <option value="">انتخاب روش دریافت</option>
            <option value="direct">نقدی / کارت‌خوان / انتقال مستقیم</option>
            <option value="gateway">درگاه پرداخت مستقیم</option>
          </select>
        </label>
        <label className="text-xs font-bold text-slate-600">مبلغی که مشتری مستقیماً پرداخت کرده
          <input type="number" min="0.01" step="any" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="مبلغ ناخالص به واحد پولی سیستم"/>
        </label>
        <label className="text-xs font-bold text-slate-600">تاریخ واقعی دریافت (شمسی)
          <JalaliTextInput value={collectedOn} onChange={setCollectedOn}/>
        </label>
        <label className="text-xs font-bold text-slate-600">موعد تقریبی تسویه (اختیاری)
          <JalaliTextInput value={dueOn} onChange={setDueOn} placeholder="در صورت مشخص بودن وارد کن"/>
        </label>
        {hasPlan && <label className="text-xs font-bold text-slate-600">قسطی که پرداخت شده
          <select value={installmentId} onChange={(event) => setInstallmentId(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
            <option value="">انتخاب قسط پرداخت‌شده</option>
            {existingInstallments.map((row) => {
              const remaining = Math.max(0, Number(row.amount || 0) - Number(row.paid_amount || 0));
              return <option key={String(row.id)} value={String(row.id)} disabled={remaining <= 0}>
                قسط {numberFa(row.sequence)} · سررسید {isoToJalali(row.due_on) || valueText(row.due_on)} · مانده {moneyDisplay(remaining)}
              </option>;
            })}
          </select>
        </label>}
        <label className="text-xs font-bold text-slate-600">شماره پیگیری یا مرجع پرداخت (اختیاری)
          <input value={externalReference} onChange={(event) => setExternalReference(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" placeholder="برای دریافت نقدی خالی بگذار"/>
          <span className="mt-1 block text-[10px] font-normal leading-5 text-slate-400">اگر خالی باشد، سیستم شماره رسید داخلی یکتا می‌سازد.</span>
        </label>
      </div>
      {hasPlan && !installmentId && <p className="rounded-lg bg-amber-50 p-2.5 text-xs leading-5 text-amber-900">برای این فاکتور قسط‌بندی ثبت شده؛ هنگام دریافت باید قسط مربوط را مشخص کنی.</p>}
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
        <button disabled={loading || installmentsLoading || balanceLoading || !invoiceId || outstandingAmount <= 0 || !selectedInvoice || !['shipped', 'partially_returned'].includes(selectedInvoice.status)} className="rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">{loading ? 'در حال ثبت…' : 'ثبت دریافت وجه'}</button>
        {message && <span role={success ? 'status' : 'alert'} className={`text-xs leading-6 ${success ? 'text-emerald-700' : 'text-rose-700'}`}>{message}</span>}
      </div>
    </form>
  );
}
