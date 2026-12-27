const faNumber = new Intl.NumberFormat('fa-IR');
const faMoney = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
const faWholeMoney = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });

const faDateTime = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const faExactDateTime = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZone: 'Asia/Tehran',
});

const faDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function numberFa(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  const parsed = Number(value);
  return Number.isFinite(parsed) ? faNumber.format(parsed) : String(value);
}

export function moneyFa(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  const parsed = Number(value);
  return Number.isFinite(parsed) ? faMoney.format(parsed) : String(value);
}

export function moneyWholeFa(value: unknown) {
  const amount = Number(value || 0);
  return faWholeMoney.format(Number.isFinite(amount) ? amount : 0);
}

export function dateTimeFa(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : faDateTime.format(date);
}

export function exactDateTimeFa(value: string | null | undefined) {
  if (!value) return 'ثبت نشده';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : faExactDateTime.format(date);
}

export function dateFa(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : faDate.format(date);
}

export function toIsoOrNull(value: string) {
  if (!value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function nullableNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function mediaUrl(path: string) {
  if (!path) return path;

  if (/^https?:\/\//i.test(path)) {
    // Older records may contain absolute URLs to the backend. Convert those
    // to same-origin paths so the /media Vercel rewrite can proxy them too.
    if (import.meta.env.PROD) {
      try {
        const url = new URL(path);
        if (url.hostname === 'dariolife-panel-i7uy.vercel.app') {
          return `${url.pathname}${url.search}${url.hash}`;
        }
      } catch {
        // Preserve malformed/opaque URLs as-is; the browser will report them.
      }
    }
    return path;
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (import.meta.env.PROD) return normalizedPath;

  const explicitOrigin = (import.meta.env.VITE_BACKEND_ORIGIN || '').replace(/\/$/, '');
  if (explicitOrigin) return `${explicitOrigin}${normalizedPath}`;

  const apiBase = (import.meta.env.VITE_API_BASE || '/api').trim();
  if (/^https?:\/\//i.test(apiBase)) {
    const url = new URL(apiBase);
    return `${url.origin}${normalizedPath}`;
  }

  return normalizedPath;
}
