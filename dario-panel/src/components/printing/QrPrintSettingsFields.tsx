import { Field, Input, Select, Switch, Textarea } from '../ui/Field';
import { Button } from '../ui/Button';
import { Plus, Trash2 } from 'lucide-react';
import type { QrPrintSettings } from '../../lib/qrPrint';

const labelPresets: Record<Exclude<QrPrintSettings['label_preset'], 'custom'>, [number, number]> = {
  '40x30': [40, 30], '50x30': [50, 30], '58x40': [58, 40], '60x40': [60, 40], '70x50': [70, 50], '100x150': [100, 150],
};

export function QrPrintSettingsFields({ value, onChange, group = false }: { value: QrPrintSettings; onChange: (next: QrPrintSettings) => void; group?: boolean }) {
  const set = <K extends keyof QrPrintSettings>(key: K, next: QrPrintSettings[K]) => onChange({ ...value, [key]: next });
  const applyPreset = (preset: QrPrintSettings['label_preset']) => {
    if (preset === 'custom') { set('label_preset', preset); return; }
    const [width, height] = labelPresets[preset];
    onChange({ ...value, label_preset: preset, label_width_mm: width, label_height_mm: height, qr_size_mm: Math.min(value.qr_size_mm, width - 2, height - 2) });
  };

  return (
    <div className="space-y-5 rounded-2xl border border-[var(--dario-border)] bg-[var(--dario-surface)] p-4">
      <div>
        <p className="text-sm font-semibold text-[var(--dario-text)]">طراحی قالب لیبل</p>
        <p className="mt-1 text-xs leading-6 text-[var(--dario-muted)]">ابعاد واقعی چاپگر را انتخاب کنید یا اندازه دلخواه وارد کنید. در حالت جایگذاری آزاد، محل QR و بلوک اطلاعات را با مختصات میلی‌متری تعیین کنید.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="مدل/سایز آماده لیبل"><Select value={value.label_preset} onChange={event => applyPreset(event.target.value as QrPrintSettings['label_preset'])}><option value="custom">اندازه سفارشی</option><option value="40x30">رول ۴۰ × ۳۰</option><option value="50x30">رول ۵۰ × ۳۰</option><option value="58x40">رول ۵۸ × ۴۰</option><option value="60x40">رول ۶۰ × ۴۰</option><option value="70x50">رول ۷۰ × ۵۰</option><option value="100x150">رول ۱۰۰ × ۱۵۰</option></Select></Field>
        <Field label="عرض لیبل (میلی‌متر)"><Input type="number" min={10} max={300} step="0.5" value={value.label_width_mm} onChange={event => onChange({ ...value, label_preset: 'custom', label_width_mm: Number(event.target.value) })} /></Field>
        <Field label="ارتفاع لیبل (میلی‌متر)"><Input type="number" min={10} max={300} step="0.5" value={value.label_height_mm} onChange={event => onChange({ ...value, label_preset: 'custom', label_height_mm: Number(event.target.value) })} /></Field>
        <Field label="اندازه QR (میلی‌متر)"><Input type="number" min={8} max={280} step="0.5" value={value.qr_size_mm} onChange={event => set('qr_size_mm', Number(event.target.value))} /></Field>
        <Field label="اندازه نوشته (پوینت)"><Input type="number" min={4} max={48} step="0.5" value={value.font_size_pt} onChange={event => set('font_size_pt', Number(event.target.value))} /></Field>
        <Field label="فاصله خطوط"><Input type="number" min={1} max={2.5} step="0.05" value={value.line_height} onChange={event => set('line_height', Number(event.target.value))} /></Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="جایگاه QR"><Select value={value.qr_position} onChange={event => set('qr_position', event.target.value as QrPrintSettings['qr_position'])}><option value="top">بالای متن</option><option value="bottom">پایین متن</option><option value="right">سمت راست متن</option><option value="left">سمت چپ متن</option><option value="center">وسط لیبل</option></Select></Field>
        <Field label="تراز متن"><Select value={value.text_align} onChange={event => set('text_align', event.target.value as QrPrintSettings['text_align'])}><option value="right">راست‌چین</option><option value="center">وسط‌چین</option><option value="left">چپ‌چین</option></Select></Field>
        <Field label="نوع چیدمان"><Select value={value.layout_mode} onChange={event => set('layout_mode', event.target.value as QrPrintSettings['layout_mode'])}><option value="flow" disabled={value.custom_elements.length > 0}>چیدمان خودکار</option><option value="absolute">جایگذاری آزاد با مختصات</option></Select></Field>
      </div>

      {value.layout_mode === 'absolute' && <div className="rounded-xl border border-[var(--dario-border)] bg-[var(--dario-surface-2)] p-3 space-y-3">
        <p className="text-xs font-semibold text-[var(--dario-text)]">جایگذاری دقیق اجزا (مبدأ از گوشه چپ بالای لیبل، برحسب میلی‌متر)</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="موقعیت افقی QR"><Input type="number" min={0} max={300} step="0.5" value={value.qr_x_mm} onChange={event => set('qr_x_mm', Number(event.target.value))}/></Field>
          <Field label="موقعیت عمودی QR"><Input type="number" min={0} max={300} step="0.5" value={value.qr_y_mm} onChange={event => set('qr_y_mm', Number(event.target.value))}/></Field>
          <Field label="موقعیت افقی اطلاعات"><Input type="number" min={0} max={300} step="0.5" value={value.content_x_mm} onChange={event => set('content_x_mm', Number(event.target.value))}/></Field>
          <Field label="موقعیت عمودی اطلاعات"><Input type="number" min={0} max={300} step="0.5" value={value.content_y_mm} onChange={event => set('content_y_mm', Number(event.target.value))}/></Field>
          <Field label="عرض بلوک اطلاعات"><Input type="number" min={0} max={300} step="0.5" value={value.content_width_mm} onChange={event => set('content_width_mm', Number(event.target.value))}/></Field>
          <Field label="ارتفاع بلوک اطلاعات"><Input type="number" min={0} max={300} step="0.5" value={value.content_height_mm} onChange={event => set('content_height_mm', Number(event.target.value))}/></Field>
        </div>
      </div>}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="عنوان اصلی لیبل"><Input maxLength={100} value={value.title_text} onChange={event => set('title_text', event.target.value)} placeholder="مثلاً DARIO PRODUCT" /></Field>
        <Field label="زیرعنوان"><Input maxLength={150} value={value.subtitle_text} onChange={event => set('subtitle_text', event.target.value)} placeholder="متن کوتاه کنار QR" /></Field>
      </div>
      <Field label="متن دلخواه و اطلاعات اضافه" hint="متغیرها: {product}، {variant}، {sku}، {serial} و {activation_code}. متن و شکست خط دلخواه را وارد کنید.">
        <Textarea rows={4} value={value.custom_text} onChange={event => set('custom_text', event.target.value)} placeholder={'مثلاً\nشناسه کالا: {serial}\nکد محصول: {sku}'} />
      </Field>

      <div className="space-y-3 rounded-xl border border-[var(--dario-border)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-sm font-semibold text-[var(--dario-text)]">اجزای متنی دلخواه</p><p className="mt-1 text-xs text-[var(--dario-muted)]">هر متن را به‌صورت یک جزء مستقل اضافه کنید و جایگاه، اندازه و تراز آن را تعیین کنید. این اجزا در چیدمان آزاد استفاده می‌شوند.</p></div>
          <Button size="sm" variant="secondary" disabled={value.custom_elements.length >= 16} onClick={() => onChange({ ...value, layout_mode: 'absolute', custom_elements: [...value.custom_elements, { id: `el-${Date.now()}-${value.custom_elements.length}`, text: 'متن دلخواه', x_mm: 2, y_mm: 2, width_mm: Math.max(10, value.label_width_mm - 4), height_mm: 8, font_size_pt: value.font_size_pt, align: 'right', bold: false }] })}><Plus className="h-4 w-4"/>افزودن جزء</Button>
        </div>
        {value.custom_elements.length === 0 ? <p className="rounded-lg bg-[var(--dario-surface-2)] p-3 text-xs text-[var(--dario-muted)]">هنوز جزء سفارشی اضافه نشده است.</p> : value.custom_elements.map((element, index) => <div key={element.id} className="grid gap-3 rounded-lg bg-[var(--dario-surface-2)] p-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between"><b className="text-xs">جزء {index + 1}</b><Button size="sm" variant="danger" onClick={() => set('custom_elements', value.custom_elements.filter(item => item.id !== element.id))}><Trash2 className="h-4 w-4"/>حذف</Button></div>
          <Field label="متن جزء"><Textarea rows={2} value={element.text} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, text: event.target.value } : item))}/></Field>
          <Field label="تراز"><Select value={element.align} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, align: event.target.value as typeof item.align } : item))}><option value="right">راست‌چین</option><option value="center">وسط‌چین</option><option value="left">چپ‌چین</option></Select></Field>
          <Field label="اندازه فونت (pt)"><Input type="number" min={4} max={48} step="0.5" value={element.font_size_pt} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, font_size_pt: Number(event.target.value) } : item))}/></Field>
          <Field label="موقعیت افقی (mm)"><Input type="number" min={0} max={300} step="0.5" value={element.x_mm} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, x_mm: Number(event.target.value) } : item))}/></Field>
          <Field label="موقعیت عمودی (mm)"><Input type="number" min={0} max={300} step="0.5" value={element.y_mm} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, y_mm: Number(event.target.value) } : item))}/></Field>
          <Field label="عرض (mm)"><Input type="number" min={1} max={300} step="0.5" value={element.width_mm} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, width_mm: Number(event.target.value) } : item))}/></Field>
          <Field label="ارتفاع (mm)"><Input type="number" min={1} max={300} step="0.5" value={element.height_mm} onChange={event => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, height_mm: Number(event.target.value) } : item))}/></Field>
          <div className="flex items-end"><Switch checked={element.bold} onChange={bold => set('custom_elements', value.custom_elements.map(item => item.id === element.id ? { ...item, bold } : item))} label="متن برجسته"/></div>
        </div>)}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="فاصله داخلی لیبل (میلی‌متر)"><Input type="number" min={0} max={20} step="0.5" value={value.padding_mm} onChange={event => set('padding_mm', Number(event.target.value))}/></Field>
        <Field label="فاصله QR و متن (میلی‌متر)"><Input type="number" min={0} max={20} step="0.5" value={value.gap_mm} onChange={event => set('gap_mm', Number(event.target.value))}/></Field>
        <Field label="ضخامت کادر (میلی‌متر)"><Input type="number" min={0} max={3} step="0.05" value={value.border_width_mm} onChange={event => set('border_width_mm', Number(event.target.value))}/></Field>
        <Field label="گردی گوشه کادر (میلی‌متر)"><Input type="number" min={0} max={20} step="0.5" value={value.border_radius_mm} onChange={event => set('border_radius_mm', Number(event.target.value))}/></Field>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Switch checked={value.show_title} onChange={checked => set('show_title', checked)} label="نمایش عنوان اصلی" />
        <Switch checked={value.show_product_name} onChange={checked => set('show_product_name', checked)} label="نمایش نام محصول" />
        <Switch checked={value.show_variant} onChange={checked => set('show_variant', checked)} label="نمایش تنوع محصول" />
        <Switch checked={value.show_sku} onChange={checked => set('show_sku', checked)} label="نمایش SKU" />
        <Switch checked={value.show_serial} onChange={checked => set('show_serial', checked)} label="نمایش سریال یکتا" />
        <Switch checked={value.show_activation_code} onChange={checked => set('show_activation_code', checked)} label="نمایش کد فعال‌سازی" />
        <Switch checked={value.show_border} onChange={checked => set('show_border', checked)} label="نمایش کادر لیبل" />
      </div>

      {group && <div className="space-y-3 border-t border-[var(--dario-divider)] pt-4">
        <p className="text-xs font-semibold text-[var(--dario-text)]">تنظیمات کاغذ و چاپ گروهی</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="تعداد ستون"><Input type="number" min={1} max={10} value={value.columns} onChange={event => set('columns', Math.max(1, Math.min(10, Number(event.target.value) || 1)))} /></Field>
          <Field label="فاصله افقی لیبل‌ها"><Input type="number" min={0} max={20} step="0.5" value={value.gap_x_mm} onChange={event => set('gap_x_mm', Number(event.target.value))} /></Field>
          <Field label="فاصله عمودی لیبل‌ها"><Input type="number" min={0} max={20} step="0.5" value={value.gap_y_mm} onChange={event => set('gap_y_mm', Number(event.target.value))} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="فرمت کاغذ"><Select value={value.page_size} onChange={event => set('page_size', event.target.value as QrPrintSettings['page_size'])}><option value="A3">A3</option><option value="A4">A4</option><option value="A5">A5</option><option value="Letter">Letter</option><option value="Legal">Legal</option><option value="Custom">سفارشی</option></Select></Field>
          <Field label="حاشیه صفحه"><Input type="number" min={0} max={30} step="0.5" value={value.margin_mm} onChange={event => set('margin_mm', Number(event.target.value))} /></Field>
          {value.page_size === 'Custom' && <><Field label="عرض کاغذ سفارشی (میلی‌متر)"><Input type="number" min={50} max={1000} step="0.5" value={value.custom_page_width_mm} onChange={event => set('custom_page_width_mm', Number(event.target.value))}/></Field><Field label="ارتفاع کاغذ سفارشی (میلی‌متر)"><Input type="number" min={50} max={1000} step="0.5" value={value.custom_page_height_mm} onChange={event => set('custom_page_height_mm', Number(event.target.value))}/></Field></>}
        </div>
        <Switch checked={value.landscape} onChange={checked => set('landscape', checked)} label="چاپ صفحه به‌صورت افقی" />
      </div>}
    </div>
  );
}
