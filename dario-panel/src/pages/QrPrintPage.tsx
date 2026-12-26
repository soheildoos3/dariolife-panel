import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Printer, QrCode, RotateCcw, Save, Trash2 } from 'lucide-react';
import { qualityApi, type PrintableProductItem } from '../api/quality';
import { useToast } from '../components/feedback/ToastProvider';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Field, Input, Select } from '../components/ui/Field';
import { Card, CardHeader, PageHeader } from '../components/ui/Page';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { ServerPager } from '../components/ui/ServerPager';
import { TableSearch } from '../components/ui/TableSearch';
import { QrPrintSettingsFields } from '../components/printing/QrPrintSettingsFields';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import {
  defaultQrPrintSettings,
  deleteQrPrintTemplate,
  loadQrPrintSettings,
  loadQrPrintTemplates,
  normalizeQrPrintSettings,
  saveQrPrintSettings,
  saveQrPrintTemplate,
  validateQrPrintSettings,
  type QrPrintSettings,
  type QrPrintTemplate,
} from '../lib/qrPrint';
import { dateTimeFa, numberFa } from '../lib/format';

const PAGE_SIZE = 30;
const MAX_PRINT_SELECTION = 200;

export function QrPrintPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const searchTerm = useDebouncedValue(search.trim());
  const items = useQuery({
    queryKey: ['quality', 'printable-items', offset, searchTerm],
    queryFn: () => qualityApi.printableItemsPage(offset, PAGE_SIZE, searchTerm),
  });

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [settings, setSettings] = useState<QrPrintSettings>(() => loadQrPrintSettings());
  const [templates, setTemplates] = useState<QrPrintTemplate[]>(() => loadQrPrintTemplates());
  const [templateName, setTemplateName] = useState('قالب پیش‌فرض من');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  const [logSearch, setLogSearch] = useState('');
  const [logOffset, setLogOffset] = useState(0);
  const logTerm = useDebouncedValue(logSearch.trim());
  const logs = useQuery({
    queryKey: ['quality', 'labels-page', logOffset, logTerm],
    queryFn: () => qualityApi.labelsPage(logOffset, 20, logTerm),
  });

  useEffect(() => saveQrPrintSettings(settings), [settings]);

  const logPrint = useMutation({
    mutationFn: (itemIds: number[]) => qualityApi.logSelectedLabels({ item_ids: itemIds, label_type: 'warranty' }),
    onSuccess: async result => {
      await client.invalidateQueries({ queryKey: ['quality', 'labels-page'] });
      toast.success(`${numberFa(result.count)} QR در سابقه چاپ ثبت شد`);
    },
    onError: error => toast.error('QR چاپ شد، اما ثبت سابقه چاپ ناموفق بود', error instanceof Error ? error.message : ''),
  });

  const currentPageIds = useMemo(
    () => (items.data?.items || []).filter(item => item.item_serial).map(item => item.id),
    [items.data?.items],
  );
  const allCurrentSelected = currentPageIds.length > 0 && currentPageIds.every(id => selectedIds.includes(id));

  const toggleItem = (id: number) => {
    setSelectedIds(current => {
      if (current.includes(id)) return current.filter(value => value !== id);
      if (current.length >= MAX_PRINT_SELECTION) {
        toast.error('محدودیت چاپ گروهی', `در هر نوبت حداکثر ${MAX_PRINT_SELECTION} QR قابل چاپ است.`);
        return current;
      }
      return [...current, id];
    });
  };

  const toggleCurrentPage = () => {
    setSelectedIds(current => {
      if (allCurrentSelected) return current.filter(id => !currentPageIds.includes(id));
      const additions = currentPageIds.filter(id => !current.includes(id));
      if (current.length + additions.length > MAX_PRINT_SELECTION) {
        toast.error('محدودیت چاپ گروهی', `در هر نوبت حداکثر ${MAX_PRINT_SELECTION} QR قابل چاپ است.`);
        return [...current, ...additions].slice(0, MAX_PRINT_SELECTION);
      }
      return [...current, ...additions];
    });
  };

  const openPrintWindow = (itemIds: number[], singleLabel = false) => {
    if (!itemIds.length) return;
    const validationError = validateQrPrintSettings(settings, !singleLabel);
    if (validationError) {
      toast.error('تنظیمات چاپ را بررسی کن', validationError);
      return;
    }
    if (itemIds.length > MAX_PRINT_SELECTION) {
      toast.error('تعداد انتخاب‌شده زیاد است', `حداکثر ${MAX_PRINT_SELECTION} QR را در هر نوبت چاپ کن.`);
      return;
    }
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      toast.error('پنجره چاپ باز نشد', 'اجازه باز شدن پنجره جدید را در مرورگر فعال کن.');
      return;
    }
    popup.opener = null;
    popup.location.href = singleLabel && itemIds.length === 1
      ? qualityApi.printSingleUrl(itemIds[0], 'warranty', settings)
      : qualityApi.printBatchUrl(itemIds, 'warranty', settings);
    logPrint.mutate(itemIds);
    toast.success(itemIds.length === 1 ? 'برگه چاپ QR آماده شد' : `${numberFa(itemIds.length)} برگه QR برای چاپ آماده شد`);
  };

  const saveTemplate = () => {
    const next = saveQrPrintTemplate(templateName, settings);
    setTemplates(next);
    const saved = next.find(template => template.name.toLocaleLowerCase() === templateName.trim().toLocaleLowerCase());
    if (saved) setSelectedTemplateId(saved.id);
    toast.success('قالب چاپ ذخیره شد', 'قالب در همین مرورگر برای دفعات بعد نگهداری می‌شود.');
  };

  const loadTemplate = (id: string) => {
    const template = templates.find(item => item.id === id);
    if (!template) return;
    setSettings(normalizeQrPrintSettings(template.settings));
    setTemplateName(template.name);
    setSelectedTemplateId(id);
    toast.success(`قالب «${template.name}» بارگذاری شد`);
  };

  const removeTemplate = () => {
    if (!selectedTemplateId) return;
    setTemplates(deleteQrPrintTemplate(selectedTemplateId));
    setSelectedTemplateId('');
    toast.success('قالب حذف شد');
  };

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="چاپ QR محصولات"
        description="واحدهای کالا را با جست‌وجوی نام، SKU یا سریال پیدا کن؛ یک QR یکتا برای مشاهده اطلاعات جامع هر واحد چاپ کن، یا چند QR را گروهی روی کاغذ بچین."
        action={<Badge tone="blue">حداکثر {numberFa(MAX_PRINT_SELECTION)} QR در هر نوبت</Badge>}
      />

      <div className="grid gap-6 2xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,.85fr)]">
        <Card>
          <CardHeader
            title="انتخاب محصولات برای چاپ"
            description={`${numberFa(items.data?.total || 0)} واحد دارای شناسه QR`}
            action={<div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={toggleCurrentPage} disabled={!currentPageIds.length}>{allCurrentSelected ? 'لغو انتخاب صفحه' : 'انتخاب این صفحه'}</Button><Button size="sm" variant="ghost" onClick={() => setSelectedIds([])} disabled={!selectedIds.length}>پاک‌کردن انتخاب‌ها</Button></div>}
          />
          <div className="border-b border-slate-100 p-4">
            <TableSearch value={search} onChange={value => { setSearch(value); setOffset(0); }} placeholder="نام محصول، کد SKU، سریال یا شناسه QR را جستجو کن…" />
          </div>
          {items.isLoading ? <LoadingState label="در حال جستجوی محصولات…" /> : items.isError ? <div className="p-4"><ErrorState error={items.error} onRetry={() => items.refetch()} /></div> : !items.data?.items.length ? <div className="p-4"><EmptyState title="محصولی پیدا نشد" description="نام محصول، SKU یا سریال را بررسی کن." /></div> : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3"><span className="sr-only">انتخاب</span></th><th className="p-3 text-right">محصول</th><th>شناسه یکتا</th><th>وضعیت</th><th>عملیات</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {items.data.items.map((item: PrintableProductItem) => (
                    <tr key={item.id} className={selectedIds.includes(item.id) ? 'bg-sky-50/60' : ''}>
                      <td className="p-3"><input type="checkbox" aria-label={`انتخاب ${item.product_name}`} checked={selectedIds.includes(item.id)} disabled={!item.item_serial} onChange={() => toggleItem(item.id)} className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500" /></td>
                      <td className="p-3"><b>{item.product_name}</b><span className="mt-1 block text-xs text-slate-500">{item.variant_name}{item.variant_sku ? ` · ${item.variant_sku}` : ''}</span></td>
                      <td className="p-3 text-center" dir="ltr">{item.item_serial || 'بدون شناسه'}</td>
                      <td className="p-3 text-center"><Badge tone={item.status === 'in_stock' ? 'green' : item.status === 'pending_qc' ? 'amber' : item.status === 'damaged' || item.status === 'lost' ? 'red' : 'slate'}>{itemStatusLabel(item.status)}</Badge></td>
                      <td className="p-3 text-center"><Button size="sm" variant="secondary" disabled={!item.item_serial} onClick={() => openPrintWindow([item.id], true)}><Printer className="h-4 w-4" />چاپ تکی</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ServerPager offset={offset} limit={PAGE_SIZE} total={items.data?.total || 0} onChange={setOffset} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-4">
            <p className="text-xs text-slate-500">{numberFa(selectedIds.length)} واحد برای چاپ انتخاب شده</p>
            <Button onClick={() => openPrintWindow(selectedIds)} disabled={!selectedIds.length || logPrint.isPending} loading={logPrint.isPending}><Printer className="h-4 w-4" />چاپ گروهی انتخاب‌شده‌ها</Button>
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="مدیریت قالب‌های چاپ" description="چند قالب متفاوت بساز و هر زمان لازم شد دوباره از آن‌ها استفاده کن." />
            <div className="space-y-3 p-4">
              <Field label="قالب ذخیره‌شده"><Select value={selectedTemplateId} onChange={event => loadTemplate(event.target.value)}><option value="">انتخاب قالب</option>{templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</Select></Field>
              <div className="flex flex-wrap gap-2">
                <Field label="نام قالب جدید"><Input value={templateName} onChange={event => setTemplateName(event.target.value)} maxLength={60} placeholder="مثلاً لیبل کوچک انبار" /></Field>
                <div className="flex items-end gap-2"><Button onClick={saveTemplate} disabled={!templateName.trim()}><Save className="h-4 w-4" />ذخیره قالب</Button><Button variant="ghost" onClick={removeTemplate} disabled={!selectedTemplateId}><Trash2 className="h-4 w-4" />حذف</Button></div>
              </div>
              <Button variant="secondary" onClick={() => { setSettings({ ...defaultQrPrintSettings }); setTemplateName('قالب جدید'); setSelectedTemplateId(''); }}><RotateCcw className="h-4 w-4" />بازنشانی طراحی</Button>
            </div>
          </Card>

          <Card>
            <CardHeader title="پیش‌نمایش چیدمان" description="جای QR و متن‌ها با تغییر تنظیمات به‌روزرسانی می‌شود." />
            <div className="flex justify-center bg-slate-50 p-5">
              <LabelPreview settings={settings} />
            </div>
            <div className="px-4 pb-4 text-xs leading-6 text-slate-500">این پیش‌نمایش برای بررسی جایگاه و متن‌هاست؛ اندازه نهایی چاپ بر اساس میلی‌متر و تنظیمات چاپگر اعمال می‌شود.</div>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title="تنظیم دقیق طرح چاپ" description="اندازه، جای QR، عنوان، مشخصات محصول، سریال، کد فعال‌سازی و متن دلخواه را مطابق نیازت تغییر بده." />
        <div className="p-4"><QrPrintSettingsFields value={settings} onChange={setSettings} group /></div>
        <div className="border-t border-slate-100 p-4 text-xs leading-6 text-slate-500">QR همیشه به شناسه ثابت همان واحد متصل است. با اسکن آن، صفحه اطلاعات جامع محصول و وضعیت گارانتی نمایش داده می‌شود؛ متن‌های روی لیبل صرفاً برای شناسایی سریع‌تر هستند. برای اندازه واقعی، در پنجره چاپگر دستگاه نصب‌شده را انتخاب کنید، مقیاس را روی ۱۰۰٪ بگذارید و گزینه‌های حاشیه و سربرگ/پابرگ مرورگر را خاموش کنید. اندازه رول یا کاغذ باید با اندازه تنظیم‌شده در این قالب یکسان باشد.</div>
      </Card>

      <Card>
        <CardHeader title="سابقه چاپ QR" description="آخرین چاپ‌ها برای پیگیری و چاپ مجدد قابل جستجو هستند." />
        <div className="border-b border-slate-100 p-4"><TableSearch value={logSearch} onChange={value => { setLogSearch(value); setLogOffset(0); }} placeholder="جستجو در سریال یا نام محصول…" /></div>
        {logs.isLoading ? <LoadingState label="در حال دریافت سابقه چاپ…" /> : logs.isError ? <div className="p-4"><ErrorState error={logs.error} onRetry={() => logs.refetch()} /></div> : !logs.data?.items.length ? <div className="p-4"><EmptyState title="هنوز چاپی ثبت نشده است" description="پس از اولین چاپ، سابقه آن اینجا نمایش داده می‌شود." /></div> : (
          <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead className="bg-slate-50 text-slate-500"><tr><th className="p-3 text-right">محصول</th><th>شناسه</th><th>زمان چاپ</th><th>نوع</th></tr></thead><tbody className="divide-y divide-slate-100">{logs.data.items.map(row => <tr key={row.id}><td className="p-3"><b>{row.product_name}</b><span className="mt-1 block text-xs text-slate-500">{row.variant_name}</span></td><td className="p-3 text-center" dir="ltr">{row.item_serial || `#${row.item_id}`}</td><td className="p-3 text-center text-xs text-slate-500">{dateTimeFa(row.printed_at)}</td><td className="p-3 text-center">{row.label_type === 'warranty' ? 'QR محصول' : 'برچسب QC'}</td></tr>)}</tbody></table></div>
        )}
        <ServerPager offset={logOffset} limit={20} total={logs.data?.total || 0} onChange={setLogOffset} />
      </Card>
    </div>
  );
}

function LabelPreview({ settings }: { settings: QrPrintSettings }) {
  const horizontal = settings.qr_position === 'left' || settings.qr_position === 'right';
  const qrFirst = ['left', 'top', 'center'].includes(settings.qr_position);
  const text = (
    <div dir="rtl" className="min-w-0 flex-1 space-y-1 overflow-hidden" style={{ textAlign: settings.text_align, fontSize: `${settings.font_size_pt * 1.25}px`, lineHeight: settings.line_height }}>
      {settings.show_title && settings.title_text && <p className="font-black leading-tight">{settings.title_text}</p>}
      {settings.subtitle_text && <p className="text-slate-500">{settings.subtitle_text}</p>}
      {settings.show_product_name && <p className="font-bold">نام محصول نمونه</p>}
      {settings.show_variant && <p className="text-slate-600">رنگ مشکی · سایز متوسط</p>}
      {settings.show_sku && <p dir="ltr" className="text-slate-600">SKU: DR-001</p>}
      {settings.show_serial && <p dir="ltr" className="font-bold">20261120-000001</p>}
      {settings.show_activation_code && <p dir="ltr" className="text-slate-500">Activation: DEMO-CODE</p>}
      {settings.custom_text && <p className="whitespace-pre-line text-slate-600">{settings.custom_text.replaceAll('{product}', 'نام محصول نمونه').replaceAll('{variant}', 'رنگ مشکی · سایز متوسط').replaceAll('{sku}', 'DR-001').replaceAll('{serial}', '20261120-000001').replaceAll('{activation_code}', 'DEMO-CODE')}</p>}
    </div>
  );
  const scale = Math.min(5, 520 / settings.label_width_mm, 480 / settings.label_height_mm);
  const qrPreviewSize = settings.qr_size_mm * scale;
  const previewWidth = settings.label_width_mm * scale;
  const previewHeight = settings.label_height_mm * scale;
  const qr = <div className="grid shrink-0 place-items-center border border-slate-300 bg-white" style={{ width: qrPreviewSize, height: qrPreviewSize }}><QrCode className="h-[85%] w-[85%] text-slate-900" strokeWidth={1.2} /></div>;
  const free = settings.layout_mode === 'absolute';
  return (
    <div className="dario-print-preview relative flex max-w-full items-center justify-center bg-white text-slate-900 shadow-sm" style={{ width: previewWidth, height: previewHeight, padding: `${settings.padding_mm * scale}px`, gap: `${settings.gap_mm * scale}px`, border: settings.show_border ? `${Math.max(1, settings.border_width_mm * scale)}px dashed #94a3b8` : 'none', borderRadius: `${settings.border_radius_mm * scale}px`, direction: 'ltr', overflow: 'hidden' }}>
      {free ? <><div className="absolute" style={{ left: settings.qr_x_mm * scale, top: settings.qr_y_mm * scale }}>{qr}</div><div className="absolute overflow-hidden" style={{ left: settings.content_x_mm * scale, top: settings.content_y_mm * scale, width: settings.content_width_mm ? settings.content_width_mm * scale : undefined, height: settings.content_height_mm ? settings.content_height_mm * scale : undefined, right: settings.content_width_mm ? undefined : 0 }}>{text}</div>{settings.custom_elements.map(element => <div key={element.id} className="absolute overflow-hidden whitespace-pre-wrap" style={{ left: element.x_mm * scale, top: element.y_mm * scale, width: element.width_mm * scale, height: element.height_mm * scale, fontSize: element.font_size_pt * 1.25, fontWeight: element.bold ? 700 : 400, textAlign: element.align, lineHeight: settings.line_height }}>{element.text.replaceAll('{product}', 'نام محصول نمونه').replaceAll('{variant}', 'رنگ مشکی · سایز متوسط').replaceAll('{sku}', 'DR-001').replaceAll('{serial}', '20261120-000001').replaceAll('{activation_code}', 'DEMO-CODE')}</div>)}</> : <div className={`flex min-h-0 max-h-full min-w-0 max-w-full items-center justify-center ${horizontal ? 'flex-row' : 'flex-col'}`} style={{ gap: `${settings.gap_mm * scale}px` }}>{qrFirst && qr}{text}{!qrFirst && qr}</div>}
    </div>
  );
}

function itemStatusLabel(status: string) {
  const labels: Record<string, string> = { pending_qc: 'در انتظار QC', in_stock: 'موجود', reserved: 'رزرو شده', sold: 'فروخته‌شده', returned: 'مرجوع‌شده', damaged: 'آسیب‌دیده', lost: 'مفقود' };
  return labels[status] || status;
}
