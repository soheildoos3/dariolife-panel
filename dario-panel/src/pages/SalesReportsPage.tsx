import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BarChart3, CalendarRange, Download, Package, RotateCcw, ShoppingBag, Store, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { adminApi } from '../api/admin';
import { apiRequest } from '../lib/api';
import { moneyFa, numberFa } from '../lib/format';
import { gregorianIsoToJalaliText, jalaliToGregorianIso, jalaliYearStartIso, tehranTodayIso } from '../lib/salesDates';
import { Button } from '../components/ui/Button';
import { Field, Input, Select } from '../components/ui/Field';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { ErrorState, LoadingState } from '../components/ui/States';

type MetricRow = {
  quantity: number;
  returned_quantity: number;
  net_quantity: number;
  gross: string;
  returns: string;
  net: string;
  orders: number;
  return_count: number;
  name?: string;
  sku?: string | null;
  warehouse?: string;
  month?: string;
  channel_id?: number;
  product_id?: number;
  variant_id?: number;
  location_id?: number;
  product_name?: string;
  attributes?: string;
};

type Report = {
  summary: {
    order_count: number;
    quantity: number;
    returned_quantity: number;
    net_quantity: number;
    return_count: number;
    gross_amount: string;
    return_amount: string;
    net_amount: string;
    average_order_value: string;
  };
  monthly: Array<MetricRow & { month: string }>;
  monthly_channels: Array<MetricRow & { month: string; channel_id: number }>;
  channels: Array<MetricRow & { channel_id: number }>;
  products: Array<MetricRow & { product_id: number }>;
  variants: Array<MetricRow & { variant_id: number; product_name: string; attributes: string }>;
  locations: Array<MetricRow & { location_id: number }>;
  data_quality: {
    invoice_total_mismatch_count: number;
    invoice_total_mismatch_examples: Array<{
      invoice_number: string;
      header_total: string;
      lines_total: string;
      difference: string;
    }>;
    over_refund_count: number;
    over_refund_examples: Array<{
      return_number: string;
      invoice_number: string;
      refund_amount: string;
      line_total: string;
    }>;
  };
  filters: {
    channels: Array<{ id: number; name: string }>;
    products: Array<{ id: number; name: string; sku: string | null }>;
    locations: Array<{ id: number; name: string; warehouse: string }>;
  };
};

const jalaliMonthNames = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

function monthLabel(value: string) {
  const [year, month] = value.split('-').map(Number);
  if (!year || month < 1 || month > 12) return value;
  return `${jalaliMonthNames[month - 1]} ${new Intl.NumberFormat('fa-IR').format(year)}`;
}

function JalaliDateField({
  label,
  value,
  onChange,
  onValidityChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const [draft, setDraft] = useState(gregorianIsoToJalaliText(value));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(gregorianIsoToJalaliText(value));
    setInvalid(false);
    onValidityChange(true);
  }, [value, onValidityChange]);

  function updateDraft(nextValue: string) {
    setDraft(nextValue);
    const parsed = jalaliToGregorianIso(nextValue);
    const valid = parsed !== null;
    setInvalid(!valid);
    onValidityChange(valid);
    if (parsed) onChange(parsed);
  }

  return (
    <Field label={label}>
      <Input
        dir="ltr"
        inputMode="numeric"
        placeholder="۱۴۰۵/۰۱/۰۱"
        value={draft}
        onChange={(event) => updateDraft(event.target.value)}
        aria-invalid={invalid}
      />
      {invalid && <span className="mt-1 block text-xs text-rose-600">تاریخ شمسی معتبر وارد کن؛ مانند ۱۴۰۵/۰۹/۲۴.</span>}
    </Field>
  );
}

export function SalesReportsPage() {
  const today = tehranTodayIso();
  const [from, setFrom] = useState(() => jalaliYearStartIso(today));
  const [to, setTo] = useState(today);
  const [fromValid, setFromValid] = useState(true);
  const [toValid, setToValid] = useState(true);
  const [channel, setChannel] = useState('');
  const [location, setLocation] = useState('');
  const [product, setProduct] = useState('');

  const validRange = fromValid && toValid && !!from && !!to && from <= to;
  const channels = useQuery({ queryKey: ['channels'], queryFn: adminApi.channels });
  const query = useMemo(() => new URLSearchParams({
    date_from: from,
    date_to: to,
    ...(channel ? { channel_id: channel } : {}),
    ...(location ? { location_id: location } : {}),
    ...(product ? { product_id: product } : {}),
  }).toString(), [from, to, channel, location, product]);

  const report = useQuery({
    queryKey: ['sales', 'analytics', query],
    queryFn: () => apiRequest<Report>(`/sales/reports/analytics?${query}`),
    enabled: validRange,
  });

  const data = validRange ? report.data : undefined;
  const monthlyRows = useMemo(
    () => [...(data?.monthly || [])].sort((a, b) => b.month.localeCompare(a.month)),
    [data?.monthly],
  );
  const maxMonth = Math.max(1, ...monthlyRows.map((row) => Math.abs(Number(row.net))));
  const maxProduct = Math.max(1, ...(data?.products || []).slice(0, 8).map((row) => Math.abs(Number(row.net))));
  const maxChannel = Math.max(1, ...(data?.channels || []).map((row) => Math.abs(Number(row.net))));

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['ماه شمسی', 'تعداد سفارش', 'واحد ارسال‌شده', 'واحد مرجوع‌شده', 'فروش ناخالص', 'مبلغ مرجوعی', 'فروش خالص'],
      ...monthlyRows.map((row) => [
        monthLabel(row.month), row.orders, row.quantity, row.returned_quantity,
        row.gross, row.returns, row.net,
      ]),
    ];
    const csv = '\uFEFF' + rows.map((row) => row.join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'dario-sales-report.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="گزارش تحلیلی فروش"
        description="فروش فاکتورهای ارسال‌شده بر اساس تاریخ سفارش و مرجوعی بر اساس تاریخ واقعی ثبت آن"
        action={<Button variant="secondary" onClick={exportCsv} disabled={!data}><Download className="h-4 w-4" />خروجی CSV</Button>}
      />

      <Card className="p-4">
        <div className="mb-3 flex items-center gap-2 font-bold"><CalendarRange className="h-5 w-5 text-sky-600" />فیلتر گزارش</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <JalaliDateField label="از تاریخ (شمسی)" value={from} onChange={setFrom} onValidityChange={setFromValid} />
          <JalaliDateField label="تا تاریخ (شمسی)" value={to} onChange={setTo} onValidityChange={setToValid} />
          <Field label="پلتفرم فروش">
            <Select value={channel} onChange={(event) => setChannel(event.target.value)}>
              <option value="">همه پلتفرم‌ها</option>
              {(data?.filters.channels || channels.data || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </Field>
          <Field label="محل خروج کالا">
            <Select value={location} onChange={(event) => setLocation(event.target.value)}>
              <option value="">همه انبارها و مکان‌ها</option>
              {(data?.filters.locations || []).map((item) => <option key={item.id} value={item.id}>{item.warehouse} · {item.name}</option>)}
            </Select>
          </Field>
          <Field label="محصول">
            <Select value={product} onChange={(event) => setProduct(event.target.value)}>
              <option value="">همه محصولات</option>
              {(data?.filters.products || []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ''}</option>)}
            </Select>
          </Field>
        </div>
        <p className="mt-2 text-xs leading-6 text-slate-500">
          فاکتورهای پیش‌نویس، تأییدشده و لغوشده در فروش محاسبه نمی‌شوند. فروش بر اساس تاریخ شمسی ثبت‌شده روی فاکتور و مرجوعی بر اساس زمان ثبت مرجوعی در ساعت تهران محاسبه می‌شود. تاریخ‌های روزانه در دیتابیس به‌صورت DATE میلادی ذخیره می‌شوند.
        </p>
        {!validRange && <p className="mt-2 text-xs font-semibold text-rose-600">بازه تاریخ معتبر نیست؛ تاریخ شروع باید قبل یا مساوی تاریخ پایان باشد.</p>}
      </Card>

      {!validRange ? (
        <Card className="p-5 text-sm text-slate-500">برای مشاهده گزارش، ابتدا بازه شمسی معتبری وارد کن.</Card>
      ) : report.isLoading ? (
        <LoadingState label="در حال محاسبه گزارش فروش…" />
      ) : report.isError ? (
        <ErrorState title="دریافت گزارش ناموفق بود" description={report.error instanceof Error ? report.error.message : 'خطای نامشخص'} />
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[
              { label: 'فروش خالص', value: moneyFa(data.summary.net_amount), icon: TrendingUp },
              { label: 'فروش ناخالص', value: moneyFa(data.summary.gross_amount), icon: ShoppingBag },
              { label: 'مبلغ مرجوعی ثبت‌شده', value: moneyFa(data.summary.return_amount), icon: RotateCcw },
              { label: 'تعداد سفارش ارسال‌شده', value: numberFa(data.summary.order_count), icon: Store },
              { label: 'واحد ارسال‌شده', value: numberFa(data.summary.quantity), icon: Package },
              { label: 'واحد مرجوع‌شده', value: numberFa(data.summary.returned_quantity), icon: RotateCcw },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Card key={item.label} className="p-4">
                  <div className="flex items-center justify-between text-sm text-slate-500"><span>{item.label}</span><Icon className="h-5 w-5 text-sky-600" /></div>
                  <div className="mt-3 text-xl font-black">{item.value}</div>
                </Card>
              );
            })}
          </div>

          {(data.data_quality.invoice_total_mismatch_count > 0 || data.data_quality.over_refund_count > 0) && (
            <Card className="border border-amber-300 bg-amber-50/50 p-4">
              <div className="flex items-center gap-2 font-bold text-amber-800"><AlertTriangle className="h-5 w-5" />موارد نیازمند کنترل مالی</div>
              {data.data_quality.invoice_total_mismatch_count > 0 && <>
                <p className="mt-2 text-sm text-amber-800">برای {numberFa(data.data_quality.invoice_total_mismatch_count)} فاکتور، مبلغ سربرگ با مجموع ردیف‌های فاکتور یکسان نیست. گزارش فروش از مجموع ردیف‌ها محاسبه می‌شود.</p>
                <div className="mt-3 space-y-2 text-xs text-amber-900">
                  {data.data_quality.invoice_total_mismatch_examples.map((item) => <div key={item.invoice_number} className="rounded-lg border border-amber-200 bg-white/70 p-2"><b>{item.invoice_number}</b> · سربرگ: {moneyFa(item.header_total)} · ردیف‌ها: {moneyFa(item.lines_total)} · اختلاف: {moneyFa(item.difference)}</div>)}
                </div>
              </>}
              {data.data_quality.over_refund_count > 0 && <>
                <p className="mt-3 text-sm text-amber-800">برای {numberFa(data.data_quality.over_refund_count)} ردیف مرجوعی، مبلغ بازپرداخت از مبلغ ردیف اصلی فاکتور بیشتر است.</p>
                <div className="mt-3 space-y-2 text-xs text-amber-900">
                  {data.data_quality.over_refund_examples.map((item) => <div key={item.return_number} className="rounded-lg border border-amber-200 bg-white/70 p-2"><b>{item.return_number}</b> · فاکتور: {item.invoice_number} · بازپرداخت: {moneyFa(item.refund_amount)} · مبلغ ردیف: {moneyFa(item.line_total)}</div>)}
                </div>
              </>}
            </Card>
          )}

          <Card className="p-5">
            <CardHeader title="روند فروش ماهانه" description="جدیدترین ماه در سمت راست؛ مبالغ خالص پس از کسر مرجوعی‌های ثبت‌شده در همان ماه" />
            <div className="mt-5 flex h-64 items-end gap-2 overflow-x-auto border-b border-slate-200 pb-2">
              {monthlyRows.map((row) => {
                const net = Number(row.net);
                return (
                  <div key={row.month} className="flex h-full min-w-14 flex-1 flex-col items-center justify-end gap-2">
                    <div
                      className={`w-full rounded-t-lg ${net < 0 ? 'bg-rose-500' : 'bg-[var(--dario-brand)]'}`}
                      style={{ height: `${Math.max(2, Math.abs(net) / maxMonth * 82)}%` }}
                      title={`خالص: ${moneyFa(row.net)} | ناخالص: ${moneyFa(row.gross)} | مرجوعی: ${moneyFa(row.returns)}`}
                    />
                    <span className="whitespace-nowrap text-[10px] text-slate-500">{monthLabel(row.month)}</span>
                  </div>
                );
              })}
              {!monthlyRows.length && <p className="m-auto text-sm text-slate-400">در این بازه فروشی ثبت نشده است.</p>}
            </div>
          </Card>

          <Card className="p-5">
            <CardHeader title="جزئیات ماهانه و کنترل ارقام" description="این جدول برای تطبیق نمودار با مبلغ ناخالص، مرجوعی و فروش خالص هر ماه است." />
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr>
                  <th className="p-3 text-right">ماه شمسی</th><th>سفارش</th><th>واحد ارسال</th><th>واحد مرجوع</th><th>ناخالص</th><th>مرجوعی</th><th>خالص</th>
                </tr></thead>
                <tbody>{monthlyRows.map((row) => <tr key={row.month} className="border-t">
                  <td className="p-3 font-bold">{monthLabel(row.month)}</td>
                  <td className="text-center">{numberFa(row.orders)}</td>
                  <td className="text-center">{numberFa(row.quantity)}</td>
                  <td className="text-center">{numberFa(row.returned_quantity)}</td>
                  <td className="whitespace-nowrap text-center">{moneyFa(row.gross)}</td>
                  <td className="whitespace-nowrap text-center">{moneyFa(row.returns)}</td>
                  <td className="whitespace-nowrap text-center font-bold">{moneyFa(row.net)}</td>
                </tr>)}
                {!monthlyRows.length && <tr><td colSpan={7} className="p-5 text-center text-slate-400">داده‌ای وجود ندارد.</td></tr>}</tbody>
              </table>
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="p-5">
              <CardHeader title="فروش به تفکیک پلتفرم" description="مقایسه مبلغ خالص و تعداد سفارش‌ها" />
              <div className="mt-4 space-y-4">
                {data.channels.map((item) => <div key={item.channel_id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm"><b>{item.name}</b><span>{moneyFa(item.net)} · {numberFa(item.orders)} سفارش</span></div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${Number(item.net) < 0 ? 'bg-rose-500' : 'bg-indigo-500'}`} style={{ width: `${Math.max(1, Math.abs(Number(item.net)) / maxChannel * 100)}%` }} /></div>
                </div>)}
                {!data.channels.length && <p className="text-sm text-slate-400">داده‌ای وجود ندارد.</p>}
              </div>
            </Card>

            <Card className="p-5">
              <CardHeader title="پرفروش‌ترین محصولات" description="۸ محصول برتر بر اساس مبلغ فروش خالص" />
              <div className="mt-4 space-y-3">
                {data.products.slice(0, 8).map((item, index) => <div key={item.product_id} className="flex items-center gap-3">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs font-black">{numberFa(index + 1)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2 text-sm"><b className="truncate">{item.name}</b><span className="whitespace-nowrap">{moneyFa(item.net)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${Number(item.net) < 0 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.max(1, Math.abs(Number(item.net)) / maxProduct * 100)}%` }} /></div>
                    <p className="mt-1 text-[11px] text-slate-500">{numberFa(item.quantity)} ارسال · {numberFa(item.returned_quantity)} مرجوع · {numberFa(item.orders)} سفارش</p>
                  </div>
                </div>)}
                {!data.products.length && <p className="text-sm text-slate-400">داده‌ای وجود ندارد.</p>}
              </div>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="p-5"><CardHeader title="فروش به تفکیک محل خروج" description="انبار و مکان اصلی خروج کالای فروخته‌شده" /><DataTable rows={data.locations.map((item) => ({ name: `${item.warehouse} · ${item.name}`, qty: item.quantity, returned: item.returned_quantity, orders: item.orders, net: item.net }))} /></Card>
            <Card className="p-5"><CardHeader title="جدول محصولات" description="تعداد ارسال، مرجوعی، سفارش و فروش خالص محصولات" /><DataTable rows={data.products.map((item) => ({ name: `${item.name}${item.sku ? ` · ${item.sku}` : ''}`, qty: item.quantity, returned: item.returned_quantity, orders: item.orders, net: item.net }))} /></Card>
            <Card className="p-5"><CardHeader title="فروش به تفکیک تنوع محصول" description="مقایسه رنگ، سایز، مدل یا سایر ویژگی‌های هر تنوع" /><DataTable rows={data.variants.map((item) => ({ name: `${item.product_name} · ${item.name}${item.sku ? ` · ${item.sku}` : ''}`, qty: item.quantity, returned: item.returned_quantity, orders: item.orders, net: item.net }))} /></Card>
          </div>

          <Card className="p-5">
            <CardHeader title="فروش ماهانه به تفکیک پلتفرم" description="برای بررسی عملکرد هر کانال در ماه ثبت فروش و ماه ثبت مرجوعی" />
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3 text-right">ماه</th><th>پلتفرم</th><th>ارسال</th><th>مرجوع</th><th>سفارش</th><th>فروش خالص</th></tr></thead>
                <tbody>{data.monthly_channels.map((item) => <tr key={`${item.month}-${item.channel_id}`} className="border-t">
                  <td className="p-3 font-bold">{monthLabel(item.month)}</td><td>{item.name}</td>
                  <td className="text-center">{numberFa(item.quantity)}</td><td className="text-center">{numberFa(item.returned_quantity)}</td>
                  <td className="text-center">{numberFa(item.orders)}</td><td className="text-center font-bold">{moneyFa(item.net)}</td>
                </tr>)}
                {!data.monthly_channels.length && <tr><td colSpan={6} className="p-5 text-center text-slate-400">داده‌ای وجود ندارد.</td></tr>}</tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function DataTable({ rows }: { rows: Array<{ name: string; qty: number; returned: number; orders: number; net: string }> }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-slate-500"><tr><th className="p-2 text-right">عنوان</th><th>ارسال</th><th>مرجوع</th><th>سفارش</th><th>فروش خالص</th></tr></thead>
        <tbody>{rows.map((item, index) => <tr key={`${item.name}-${index}`} className="border-t">
          <td className="p-2 font-semibold">{item.name}</td><td className="text-center">{numberFa(item.qty)}</td>
          <td className="text-center">{numberFa(item.returned)}</td><td className="text-center">{numberFa(item.orders)}</td>
          <td className="text-center font-bold">{moneyFa(item.net)}</td>
        </tr>)}
        {!rows.length && <tr><td colSpan={5} className="p-5 text-center text-slate-400">داده‌ای وجود ندارد.</td></tr>}</tbody>
      </table>
    </div>
  );
}
