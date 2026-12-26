export type QrPrintSettings = {
  label_width_mm: number;
  label_height_mm: number;
  qr_size_mm: number;
  columns: number;
  gap_x_mm: number;
  gap_y_mm: number;
  margin_mm: number;
  page_size: 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Custom';
  custom_page_width_mm: number;
  custom_page_height_mm: number;
  label_preset: 'custom' | '40x30' | '50x30' | '58x40' | '60x40' | '70x50' | '100x150';
  layout_mode: 'flow' | 'absolute';
  qr_x_mm: number;
  qr_y_mm: number;
  content_x_mm: number;
  content_y_mm: number;
  content_width_mm: number;
  content_height_mm: number;
  padding_mm: number;
  gap_mm: number;
  border_width_mm: number;
  border_radius_mm: number;
  line_height: number;
  custom_elements: Array<{ id: string; text: string; x_mm: number; y_mm: number; width_mm: number; height_mm: number; font_size_pt: number; align: 'left' | 'center' | 'right'; bold: boolean }>;
  landscape: boolean;
  show_title: boolean;
  title_text: string;
  subtitle_text: string;
  custom_text: string;
  show_product_name: boolean;
  show_variant: boolean;
  show_sku: boolean;
  show_serial: boolean;
  show_activation_code: boolean;
  show_border: boolean;
  qr_position: 'left' | 'right' | 'top' | 'bottom' | 'center';
  text_align: 'left' | 'center' | 'right';
  font_size_pt: number;
};

export type QrPrintTemplate = {
  id: string;
  name: string;
  settings: QrPrintSettings;
  updated_at: string;
};

export const defaultQrPrintSettings: QrPrintSettings = {
  label_width_mm: 45,
  label_height_mm: 50,
  qr_size_mm: 27,
  columns: 4,
  gap_x_mm: 2,
  gap_y_mm: 2,
  margin_mm: 8,
  page_size: 'A4',
  custom_page_width_mm: 210,
  custom_page_height_mm: 297,
  label_preset: 'custom',
  layout_mode: 'flow',
  qr_x_mm: 2,
  qr_y_mm: 2,
  content_x_mm: 2,
  content_y_mm: 2,
  content_width_mm: 0,
  content_height_mm: 0,
  padding_mm: 2,
  gap_mm: 1.5,
  border_width_mm: 0.15,
  border_radius_mm: 0,
  line_height: 1.3,
  custom_elements: [],
  landscape: false,
  show_title: true,
  title_text: 'DARIO PRODUCT',
  subtitle_text: '',
  custom_text: '',
  show_product_name: true,
  show_variant: true,
  show_sku: true,
  show_serial: true,
  show_activation_code: true,
  show_border: true,
  qr_position: 'top',
  text_align: 'center',
  font_size_pt: 7.5,
};

const SETTINGS_KEY = 'dario.qr.print.settings.v2';
const LEGACY_SETTINGS_KEY = 'dario.qr.print.settings.v1';
const TEMPLATES_KEY = 'dario.qr.print.templates.v1';

export function normalizeQrPrintSettings(value?: Partial<QrPrintSettings> | null): QrPrintSettings {
  const normalized = { ...defaultQrPrintSettings, ...(value || {}) };
  if (!Array.isArray(normalized.custom_elements)) normalized.custom_elements = [];
  if (normalized.custom_elements.length > 0) normalized.layout_mode = 'absolute';
  return normalized;
}

export function loadQrPrintSettings(): QrPrintSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY) || localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (!raw) return normalizeQrPrintSettings();
    const parsed = JSON.parse(raw) as Partial<QrPrintSettings>;
    return normalizeQrPrintSettings(parsed);
  } catch {
    return normalizeQrPrintSettings();
  }
}

export function saveQrPrintSettings(value: QrPrintSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
  } catch {
    // Browser storage can be disabled; printing still works for this session.
  }
}

export function loadQrPrintTemplates(): QrPrintTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QrPrintTemplate[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && item.settings);
  } catch {
    return [];
  }
}

export function saveQrPrintTemplate(name: string, settings: QrPrintSettings): QrPrintTemplate[] {
  const templates = loadQrPrintTemplates();
  const normalized = name.trim().slice(0, 60);
  if (!normalized) return templates;
  const existing = templates.find((template) => template.name.toLocaleLowerCase() === normalized.toLocaleLowerCase());
  const nextTemplate: QrPrintTemplate = {
    id: existing?.id || Date.now().toString(36),
    name: normalized,
    settings: { ...settings },
    updated_at: new Date().toISOString(),
  };
  const next = existing
    ? templates.map((template) => template.id === existing.id ? nextTemplate : template)
    : [nextTemplate, ...templates];
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(next));
  } catch {
    // The active print settings remain available even when template storage is blocked.
  }
  return next;
}

export function deleteQrPrintTemplate(id: string): QrPrintTemplate[] {
  const next = loadQrPrintTemplates().filter((template) => template.id !== id);
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(next));
  } catch {
    // Ignore unavailable browser storage.
  }
  return next;
}

export function validateQrPrintSettings(value: QrPrintSettings, group: boolean): string | null {
  const numericValues = [value.label_width_mm, value.label_height_mm, value.qr_size_mm, value.font_size_pt];
  if (group) numericValues.push(value.columns, value.gap_x_mm, value.gap_y_mm, value.margin_mm);
  if (!numericValues.every(Number.isFinite)) return 'همه اندازه‌ها باید عدد معتبر باشند.';
  if (value.label_width_mm < 10 || value.label_width_mm > 300) return 'عرض لیبل باید بین ۱۰ تا ۳۰۰ میلی‌متر باشد.';
  if (value.label_height_mm < 10 || value.label_height_mm > 300) return 'ارتفاع لیبل باید بین ۱۰ تا ۳۰۰ میلی‌متر باشد.';
  if (value.qr_size_mm < 8 || value.qr_size_mm > Math.min(value.label_width_mm, value.label_height_mm) - 2) return 'اندازه QR با ابعاد لیبل سازگار نیست.';
  if (value.font_size_pt < 4 || value.font_size_pt > 48) return 'اندازه متن باید بین ۴ تا ۴۸ پوینت باشد.';
  if (![value.qr_x_mm,value.qr_y_mm,value.content_x_mm,value.content_y_mm,value.content_width_mm,value.content_height_mm,value.padding_mm,value.gap_mm,value.border_width_mm,value.border_radius_mm,value.line_height,value.custom_page_width_mm,value.custom_page_height_mm].every(Number.isFinite)) return 'مقادیر چیدمان و ابعاد کاغذ باید عدد معتبر باشند.';
  if (value.padding_mm < 0 || value.padding_mm > 20 || value.gap_mm < 0 || value.gap_mm > 20 || value.border_width_mm < 0 || value.border_width_mm > 3 || value.border_radius_mm < 0 || value.border_radius_mm > 20) return 'فاصله داخلی، فاصله QR و مشخصات کادر خارج از محدوده است.';
  if (value.line_height < 1 || value.line_height > 2.5) return 'فاصله خطوط باید بین ۱ تا ۲٫۵ باشد.';
  if (!Array.isArray(value.custom_elements) || value.custom_elements.length > 16) return 'حداکثر ۱۶ جزء سفارشی قابل افزودن است.';
  for (const element of value.custom_elements) {
    if (!element || typeof element.text !== 'string' || element.text.length > 200 || ![element.x_mm,element.y_mm,element.width_mm,element.height_mm,element.font_size_pt].every(Number.isFinite)) return 'اطلاعات یکی از اجزای سفارشی معتبر نیست.';
    if (element.x_mm < 0 || element.y_mm < 0 || element.width_mm < 1 || element.height_mm < 1 || element.font_size_pt < 4 || element.font_size_pt > 48 || element.x_mm + element.width_mm > value.label_width_mm || element.y_mm + element.height_mm > value.label_height_mm || !['left','center','right'].includes(element.align)) return 'موقعیت یا اندازه یکی از اجزای سفارشی خارج از محدوده لیبل است.';
  }
  if (value.custom_page_width_mm < 50 || value.custom_page_width_mm > 1000 || value.custom_page_height_mm < 50 || value.custom_page_height_mm > 1000) return 'ابعاد کاغذ سفارشی باید بین ۵۰ تا ۱۰۰۰ میلی‌متر باشد.';
  if (value.layout_mode === 'absolute' && (value.qr_x_mm < 0 || value.qr_y_mm < 0 || value.content_x_mm < 0 || value.content_y_mm < 0 || value.qr_x_mm + value.qr_size_mm > value.label_width_mm || value.qr_y_mm + value.qr_size_mm > value.label_height_mm || (value.content_width_mm > 0 && value.content_x_mm + value.content_width_mm > value.label_width_mm) || (value.content_height_mm > 0 && value.content_y_mm + value.content_height_mm > value.label_height_mm))) return 'موقعیت و اندازه اجزا باید کاملاً داخل محدوده لیبل باشد.';
  if (!group) return null;
  if (value.columns < 1 || value.columns > 10) return 'تعداد ستون باید بین ۱ تا ۱۰ باشد.';
  if (value.gap_x_mm < 0 || value.gap_x_mm > 20 || value.gap_y_mm < 0 || value.gap_y_mm > 20) return 'فاصله لیبل‌ها باید بین صفر تا ۲۰ میلی‌متر باشد.';
  if (value.margin_mm < 0 || value.margin_mm > 30) return 'حاشیه صفحه باید بین صفر تا ۳۰ میلی‌متر باشد.';
  const paperSizes: Record<string, [number, number]> = { A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Custom: [value.custom_page_width_mm, value.custom_page_height_mm] };
  const dimensions = paperSizes[value.page_size] || paperSizes.A4;
  const pageWidth = value.landscape ? dimensions[1] : dimensions[0];
  const usableWidth = pageWidth - 2 * value.margin_mm;
  const neededWidth = value.columns * value.label_width_mm + (value.columns - 1) * value.gap_x_mm;
  if (neededWidth > usableWidth) return `تعداد ستون‌ها در کاغذ ${value.page_size} جا نمی‌شود؛ تعداد ستون یا عرض لیبل را کم کن.`;
  const pageHeight = value.landscape ? dimensions[0] : dimensions[1];
  if (value.label_height_mm > pageHeight - 2 * value.margin_mm) return 'ارتفاع لیبل در فضای قابل چاپ کاغذ جا نمی‌شود.';
  return null;
}

export function qrPrintQuery(value: QrPrintSettings, group: boolean): string {
  const query = new URLSearchParams({
    label_width_mm: String(value.label_width_mm),
    label_height_mm: String(value.label_height_mm),
    qr_size_mm: String(value.qr_size_mm),
    show_title: String(value.show_title),
    title_text: value.title_text,
    subtitle_text: value.subtitle_text,
    custom_text: value.custom_text,
    show_product_name: String(value.show_product_name),
    show_variant: String(value.show_variant),
    show_sku: String(value.show_sku),
    show_serial: String(value.show_serial),
    show_activation_code: String(value.show_activation_code),
    show_border: String(value.show_border),
    qr_position: value.qr_position,
    text_align: value.text_align,
    font_size_pt: String(value.font_size_pt),
    layout_mode: value.layout_mode,
    qr_x_mm: String(value.qr_x_mm),
    qr_y_mm: String(value.qr_y_mm),
    content_x_mm: String(value.content_x_mm),
    content_y_mm: String(value.content_y_mm),
    content_width_mm: String(value.content_width_mm),
    content_height_mm: String(value.content_height_mm),
    padding_mm: String(value.padding_mm),
    gap_mm: String(value.gap_mm),
    border_width_mm: String(value.border_width_mm),
    border_radius_mm: String(value.border_radius_mm),
    line_height: String(value.line_height),
    custom_elements_json: JSON.stringify(value.custom_elements || []),
  });
  if (group) {
    query.set('columns', String(value.columns));
    query.set('gap_x_mm', String(value.gap_x_mm));
    query.set('gap_y_mm', String(value.gap_y_mm));
    query.set('margin_mm', String(value.margin_mm));
    query.set('page_size', value.page_size);
    query.set('custom_page_width_mm', String(value.custom_page_width_mm));
    query.set('custom_page_height_mm', String(value.custom_page_height_mm));
    query.set('landscape', String(value.landscape));
  }
  return query.toString();
}
