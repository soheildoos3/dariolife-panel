/**
 * Shared date helpers for sales entry and sales analytics.
 * Business dates are sent to the API as Gregorian YYYY-MM-DD strings (SQL DATE),
 * while the operator enters and sees Jalali dates. No UTC timestamp conversion
 * is applied to these date-only values.
 */

export type JalaliParts = { year: number; month: number; day: number };

const persianPartsFormatter = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  timeZone: 'UTC',
});

const persianDisplayFormatter = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'UTC',
});

const tehranDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function partsMap(formatter: Intl.DateTimeFormat, value: Date) {
  return Object.fromEntries(formatter.formatToParts(value).map((part) => [part.type, part.value]));
}

function normalizeDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

export function jalaliPartsFromGregorianIso(iso: string): JalaliParts | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
  if (Number.isNaN(date.getTime())) return null;
  const parts = partsMap(persianPartsFormatter, date);
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

export function gregorianIsoToJalaliText(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const [, year, month, day] = match;
  return persianDisplayFormatter.format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12)));
}

export function jalaliToGregorianIso(value: string): string | null {
  const normalized = normalizeDigits(value).trim();
  const match = normalized.match(/^(\d{4})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1300 || year > 1500 || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const target = year * 10000 + month * 100 + day;
  const dayMs = 86_400_000;
  let low = Math.floor(Date.UTC(year + 620, 0, 1, 12) / dayMs);
  let high = Math.floor(Date.UTC(year + 623, 0, 1, 12) / dayMs);

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const date = new Date(middle * dayMs);
    const parts = partsMap(persianPartsFormatter, date);
    const current = Number(parts.year) * 10000 + Number(parts.month) * 100 + Number(parts.day);
    if (current === target) {
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    }
    if (current < target) low = middle + 1;
    else high = middle - 1;
  }
  return null;
}

export function tehranTodayIso(): string {
  const parts = partsMap(tehranDateFormatter, new Date());
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function jalaliYearStartIso(todayIso = tehranTodayIso()): string {
  const parts = jalaliPartsFromGregorianIso(todayIso);
  return parts ? jalaliToGregorianIso(`${parts.year}/01/01`) || todayIso : todayIso;
}
