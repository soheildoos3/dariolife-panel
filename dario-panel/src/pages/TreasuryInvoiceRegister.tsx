import { useMemo, useState } from 'react';
import type { Product, ProductVariant, SalesInvoice } from '../api/types';
import { numberFa, moneyWholeFa as moneyDisplay } from '../lib/format';
import { isoToJalali, type Entry } from './erp/WorkflowUI';

const invoiceStatusLabels: Record<string, string> = {
  draft: 'پیش‌نویس',
  confirmed: 'تأیید شده',
  shipped: 'ارسال شده',
  partially_returned: 'مرجوعی بخشی',
  returned: 'مرجوع کامل',
  cancelled: 'لغو شده',
};

export function SalesInvoiceRegister({ invoices, channels, collections, receivables, products, variants, selectedInvoiceId, onSelectInvoice }: {
  invoices: SalesInvoice[];
  channels: { id: number; name: string; code: string }[];
  collections: Entry[];
  receivables: Entry[];
  products: Product[] | undefined;
  variants: ProductVariant[] | undefined;
  selectedInvoiceId: string;
  onSelectInvoice: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const rows = useMemo(() => invoices.map((invoice) => {
    const invoiceCollections = collections.filter((row) => Number(row.invoice_id) === invoice.id);
    const collected = invoiceCollections.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const settledGross = invoiceCollections.reduce((sum, row) => sum + Number(row.settled_gross_amount || 0), 0);
    const pendingSettlement = invoiceCollections.reduce((sum, row) =>
      sum + Math.max(0, Number(row.amount || 0) - Number(row.settled_gross_amount || 0)), 0);
    const receivable = receivables.find((row) => Number(row.invoice_id) === invoice.id);
    const outstanding = receivable
      ? Math.max(0, Number(receivable.open || 0))
      : Math.max(0, Number(invoice.total_amount || 0) - collected);
    const channel = channels.find((item) => item.id === invoice.channel_id);
    const hasPlatformPayoutPlan = invoiceCollections.some((row) => ['digikala', 'snappay', 'torobpay', 'other'].includes(String(row.channel)));
    const paymentStatus = outstanding > 0
      ? (collected > 0 ? 'دریافت ناقص' : 'در انتظار دریافت')
      : pendingSettlement > 0
        ? (hasPlatformPayoutPlan ? 'طلب از پلتفرم؛ در انتظار واریز' : 'وصول شده؛ در انتظار تسویه')
        : collected > 0 ? 'تسویه کامل' : 'بدون ثبت دریافت';
    return {
      invoice,
      channelName: channel?.name || `کانال ${invoice.channel_id}`,
      channelCode: channel?.code || '',
      collected,
      settledGross,
      pendingSettlement,
      outstanding,
      paymentStatus,
      invoiceCollections,
    };
  }), [invoices, channels, collections, receivables]);

  const filtered = rows.filter((row) => {
    const invoice = row.invoice;
    const searchable = [
      invoice.number,
      invoice.external_reference || '',
      invoice.customer_name || '',
      invoice.customer_phone || '',
      row.channelName,
      row.channelCode,
    ].join(' ').toLocaleLowerCase('fa-IR');
    const matchesQuery = searchable.includes(query.trim().toLocaleLowerCase('fa-IR'));
    const matchesFilter = filter === 'all'
      || (filter === 'need_collection' && row.outstanding > 0)
      || (filter === 'need_settlement' && row.pendingSettlement > 0)
      || (filter === 'settled' && row.collected > 0 && row.pendingSettlement <= 0);
    return matchesQuery && matchesFilter;
  });

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">فهرست فاکتورهای فروش و پیگیری پرداخت</h3>
          <p className="mt-1 text-xs leading-6 text-slate-500">شماره فاکتور داریو، شماره سفارش پلتفرم، کانال فروش و وضعیت مالی هر فاکتور را یکجا ببین. برای دیدن اقلام، هر ردیف را باز کن.</p>
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600">{numberFa(filtered.length)} از {numberFa(invoices.length)} فاکتور</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
        <input value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder="جستجو با شماره فاکتور، شماره سفارش پلتفرم، مشتری یا کانال…"
          className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100"/>
        <select value={filter} onChange={(event) => setFilter(event.target.value)}
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm outline-none focus:border-sky-400">
          <option value="all">همه فاکتورها</option>
          <option value="need_collection">دارای مانده از مشتری</option>
          <option value="need_settlement">در انتظار تسویه پلتفرم / بانک</option>
          <option value="settled">تسویه‌شده</option>
        </select>
      </div>
      <div className="space-y-2">
        {filtered.map((row) => {
          const invoice = row.invoice;
          const expanded = expandedId === invoice.id;
          const statusLabel = invoiceStatusLabels[invoice.status] || invoice.status;
          return (
            <article key={invoice.id} className={`overflow-hidden rounded-xl border ${selectedInvoiceId === String(invoice.id) ? 'border-sky-300 ring-2 ring-sky-100' : 'border-slate-200'}`}>
              <button type="button" onClick={() => setExpandedId(expanded ? null : invoice.id)}
                aria-expanded={expanded}
                className="w-full p-3 text-right transition hover:bg-slate-50 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-black text-slate-950">فاکتور {invoice.number}</strong>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">{row.channelName}</span>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${row.outstanding > 0 ? 'bg-amber-50 text-amber-800' : row.pendingSettlement > 0 ? 'bg-sky-50 text-sky-800' : 'bg-emerald-50 text-emerald-800'}`}>{row.paymentStatus}</span>
                  </div>
                  <span className="text-xs font-bold text-slate-500">{expanded ? 'بستن جزئیات −' : 'مشاهده جزئیات +'}</span>
                </div>
                <div className="mt-3 grid gap-2 text-right sm:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <span className="block text-[10px] text-slate-500">شماره سفارش / مرجع پلتفرم</span>
                    <strong className="mt-1 block break-all text-xs text-slate-900">{invoice.external_reference || 'ثبت نشده'}</strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <span className="block text-[10px] text-slate-500">مشتری</span>
                    <strong className="mt-1 block text-xs text-slate-900">{invoice.customer_name || 'مشتری حضوری'}</strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <span className="block text-[10px] text-slate-500">مبلغ فاکتور</span>
                    <strong className="mt-1 block text-xs tabular-nums text-slate-900">{moneyDisplay(invoice.total_amount)}</strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <span className="block text-[10px] text-slate-500">مانده از مشتری</span>
                    <strong className={`mt-1 block text-xs tabular-nums ${row.outstanding > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>{moneyDisplay(row.outstanding)}</strong>
                  </div>
                </div>
              </button>
              {expanded && (
                <div className="space-y-3 border-t border-slate-200 bg-slate-50/70 p-3 sm:p-4">
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4 text-xs">
                    <p><span className="text-slate-500">وضعیت ارسال:</span> <strong>{statusLabel}</strong></p>
                    <p><span className="text-slate-500">تاریخ ثبت:</span> <strong>{isoToJalali(String(invoice.created_at || '').slice(0, 10)) || '—'}</strong></p>
                    <p><span className="text-slate-500">مبلغ وصول‌شده:</span> <strong>{moneyDisplay(row.collected)}</strong></p>
                    <p><span className="text-slate-500">مانده در انتظار تسویه:</span> <strong>{moneyDisplay(row.pendingSettlement)}</strong></p>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="min-w-full text-right text-xs">
                      <thead className="bg-slate-50 text-slate-500"><tr>
                        <th className="whitespace-nowrap px-3 py-2.5">محصول و تنوع</th>
                        <th className="whitespace-nowrap px-3 py-2.5">شناسه کالا</th>
                        <th className="whitespace-nowrap px-3 py-2.5">تعداد</th>
                        <th className="whitespace-nowrap px-3 py-2.5">قیمت واحد</th>
                        <th className="whitespace-nowrap px-3 py-2.5">جمع ردیف</th>
                      </tr></thead>
                      <tbody>
                        {invoice.lines.map((line) => {
                          const variant = variants?.find((item) => item.id === line.variant_id);
                          const product = products?.find((item) => item.id === variant?.product_id);
                          const attrs = variant?.resolved_attributes?.map((item) => item.value).join(' / ');
                          return <tr key={line.id} className="border-t border-slate-100">
                            <td className="px-3 py-2.5 font-semibold text-slate-800">{product?.name || `محصول ${variant?.product_id || line.variant_id}`} {attrs ? `· ${attrs}` : ''}</td>
                            <td className="px-3 py-2.5">{line.item_id}</td>
                            <td className="px-3 py-2.5">{numberFa(line.quantity)}</td>
                            <td className="px-3 py-2.5">{moneyDisplay(line.unit_sale_price)}</td>
                            <td className="px-3 py-2.5 font-bold">{moneyDisplay(line.line_total)}</td>
                          </tr>;
                        })}
                        {!invoice.lines.length && <tr><td colSpan={5} className="p-4 text-center text-slate-400">اقلامی برای نمایش وجود ندارد.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-500">برای ثبت دریافت یا برنامه اقساط، این فاکتور را انتخاب کن.</p>
                    <button type="button" onClick={() => onSelectInvoice(String(invoice.id))}
                      className={`rounded-xl px-4 py-2.5 text-xs font-bold ${selectedInvoiceId === String(invoice.id) ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-950 text-white hover:bg-slate-800'}`}>
                      {selectedInvoiceId === String(invoice.id) ? 'این فاکتور انتخاب شده' : 'انتخاب برای عملیات مالی'}
                    </button>
                  </div>
                  {invoice.notes && <p className="rounded-lg bg-white p-3 text-xs leading-6 text-slate-600">یادداشت فاکتور: {invoice.notes}</p>}
                </div>
              )}
            </article>
          );
        })}
        {!filtered.length && <p className="rounded-xl bg-slate-50 p-8 text-center text-xs text-slate-500">فاکتوری با این جستجو یا فیلتر پیدا نشد.</p>}
      </div>
    </section>
  );
}
