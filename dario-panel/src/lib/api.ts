export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

// Production must use the panel's own origin. The Vercel rewrites below
// proxy /api to the backend, so auth cookies are first-party and are sent on
// subsequent /auth/me requests. This intentionally ignores stale absolute
// VITE_API_BASE values that would bypass the proxy and break cookie auth.
const configuredBase = (import.meta.env.VITE_API_BASE || '/api').trim();
const normalizedConfiguredBase = configuredBase.endsWith('/')
  ? configuredBase.slice(0, -1)
  : configuredBase;
const API_BASE = import.meta.env.PROD ? '/api' : normalizedConfiguredBase;

function errorMessage(data: unknown, status?: number): string {
  const suffix = status ? ` (HTTP ${status})` : '';
  if (typeof data === 'string' && data.trim()) {
    const value = data.trim();
    if (/^(<!doctype html|<html|<head|<body)/i.test(value)) {
      return `سرور به‌جای پاسخ API صفحه HTML برگرداند؛ آدرس API و پراکسی Vite را بررسی کنید${suffix}.`;
    }
    if (value.length > 500) return `${value.slice(0, 500)}…${suffix}`;
    return `${value}${suffix}`;
  }
  if (!data || typeof data !== 'object') {
    return `پاسخ قابل‌خواندن از سرور دریافت نشد؛ لاگ بک‌اند را بررسی کنید${suffix}.`;
  }

  const record = data as Record<string, unknown>;
  const detail = record.detail;
  if (typeof detail === 'string' && detail.trim()) return `${detail}${suffix}`;
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => {
      if (item && typeof item === 'object') {
        const row = item as Record<string, unknown>;
        const location = Array.isArray(row.loc) ? row.loc.join('.') : '';
        const message = typeof row.msg === 'string' ? row.msg : JSON.stringify(row);
        return location ? `${location}: ${message}` : message;
      }
      return String(item);
    });
    if (messages.length) return `${messages.join('؛ ')}${suffix}`;
  }
  if (detail && typeof detail === 'object') {
    const nested = detail as Record<string, unknown>;
    for (const key of ['message', 'msg', 'error']) {
      if (typeof nested[key] === 'string') return `${nested[key]}${suffix}`;
    }
    return `${JSON.stringify(detail)}${suffix}`;
  }
  for (const key of ['message', 'error', 'title']) {
    if (typeof record[key] === 'string' && String(record[key]).trim()) {
      return `${String(record[key])}${suffix}`;
    }
  }
  return `سرور درخواست را نپذیرفت؛ لاگ بک‌اند را بررسی کنید${suffix}. پاسخ: ${JSON.stringify(data).slice(0, 350)}`;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');

  const method = (init.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('dario_csrf='))?.split('=')[1];
    if (csrf) headers.set('X-CSRF-Token', decodeURIComponent(csrf));
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...init, headers, credentials: 'include' });
  } catch (error) {
    throw new ApiError('ارتباط با سرور برقرار نشد. اتصال شبکه یا سرویس بک‌اند را بررسی کنید.', 0, error);
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dario:unauthorized'));
    }
    throw new ApiError(errorMessage(data, response.status), response.status, data);
  }

  return data as T;
}

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.byteLength < prefix.length) return false;
  return prefix.every((value, index) => bytes[index] === value);
}

function asciiTail(bytes: Uint8Array, maxLength = 4096): string {
  const start = Math.max(0, bytes.byteLength - maxLength);
  return new TextDecoder('latin1').decode(bytes.subarray(start));
}

function validateDownload(path: string, contentType: string, bytes: Uint8Array): void {
  const normalizedPath = path.toLowerCase().split('?', 1)[0];
  if (bytes.byteLength === 0) {
    throw new ApiError('فایل خروجی خالی است و دانلود نشد.', 502);
  }

  const normalizedType = contentType.toLowerCase();
  if (normalizedType.includes('text/html') || normalizedType.includes('application/json')) {
    const preview = new TextDecoder('utf-8').decode(bytes.subarray(0, Math.min(bytes.byteLength, 500))).trim();
    throw new ApiError(preview || 'سرور به‌جای فایل، پاسخ متنی برگرداند.', 502, preview);
  }

  if (normalizedPath.endsWith('.pdf')) {
    const headerOk = hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    const eofOk = asciiTail(bytes).includes('%%EOF');
    if (!headerOk || !eofOk) {
      throw new ApiError('فایل PDF دریافتی ناقص یا نامعتبر بود و برای جلوگیری از ذخیره فایل خراب، دانلود متوقف شد.', 502);
    }
  } else if (normalizedPath.endsWith('.xlsx')) {
    if (!hasPrefix(bytes, [0x50, 0x4b])) {
      throw new ApiError('فایل Excel دریافتی نامعتبر بود و دانلود نشد.', 502);
    }
  } else if (path.toLowerCase().split('?', 1)[0].endsWith('/system/backup/database-sql')) {
    // SQL backups are plain UTF-8 text, NOT ZIP. Check the exact endpoint
    // before checking ZIP signatures (database-sql shares the prefix).
    const header = new TextDecoder('utf-8').decode(bytes.subarray(0, Math.min(bytes.byteLength, 160)));
    const footer = new TextDecoder('utf-8').decode(bytes.subarray(Math.max(0, bytes.byteLength - 160)));
    if (!header.startsWith('-- Dario complete PostgreSQL database-only backup') ||
        !footer.trimEnd().endsWith('COMMIT;')) {
      throw new ApiError('فایل بکاپ SQL دریافتی ناقص یا نامعتبر است و ذخیره نشد.', 502);
    }
  } else if (normalizedType.includes('zip') ||
             ['/system/backup/database', '/system/backup/database-only'].includes(path.toLowerCase().split('?', 1)[0])) {
    if (!hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04])) {
      throw new ApiError('فایل بکاپ ZIP دریافتی معتبر نیست و ذخیره نشد.', 502);
    }
  } else if (path.toLowerCase().endsWith('.gz')) {
    if (!hasPrefix(bytes, [0x1f, 0x8b])) {
      throw new ApiError('فایل پشتیبان دریافتی نامعتبر بود و دانلود نشد.', 502);
    }
  }
}

export async function apiDownload(path: string, fallbackFileName = 'download'): Promise<string> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      credentials: 'include',
      cache: 'no-store',
      headers: {
        Accept: 'application/octet-stream,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/zip,application/sql,text/plain,application/gzip',
      },
    });
  } catch (error) {
    throw new ApiError('ارتباط با سرور برقرار نشد. اتصال شبکه یا سرویس بک‌اند را بررسی کنید.', 0, error);
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => '');
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dario:unauthorized'));
    }
    throw new ApiError(errorMessage(data, response.status), response.status, data);
  }

  const disposition = response.headers.get('content-disposition') || '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  let fileName = fallbackFileName;
  try {
    fileName = decodeURIComponent(utf8Match?.[1] || plainMatch?.[1] || fallbackFileName);
  } catch {
    fileName = plainMatch?.[1] || fallbackFileName;
  }

  // Read the whole body before creating the object URL. This guarantees that the
  // browser is not saving a still-streaming response and lets us verify binary
  // signatures before a corrupt PDF/XLSX reaches the user's Downloads folder.
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const contentType = (response.headers.get('content-type') || 'application/octet-stream').split(';', 1)[0].trim();
  validateDownload(path, contentType, bytes);

  const declaredLength = response.headers.get('content-length');
  const contentEncoding = response.headers.get('content-encoding');
  if (declaredLength && !contentEncoding) {
    const expectedLength = Number(declaredLength);
    if (Number.isFinite(expectedLength) && expectedLength >= 0 && expectedLength !== bytes.byteLength) {
      throw new ApiError(`فایل ناقص دریافت شد (${bytes.byteLength} از ${expectedLength} بایت). دوباره تلاش کنید.`, 502);
    }
  }

  const blob = new Blob([buffer], { type: contentType || 'application/octet-stream' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  // One second was too aggressive for some browsers/PDF viewers and could revoke
  // the object URL while the download subsystem was still opening it. Keep it
  // alive long enough for the browser to finish taking ownership of the blob.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  return fileName;
}

export function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}
