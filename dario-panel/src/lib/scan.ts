/** Normalize a scanner payload so both a raw serial and the full QR URL work. */
export function normalizeScanIdentifier(input: string): string {
  const raw = input.trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/').filter(Boolean);
    const last = parts.at(-1);
    if (last) return decodeURIComponent(last);
  } catch {
    // Hardware scanners may return only the serial, which is already valid.
  }
  return raw.replace(/\/+$/, '').split('/').filter(Boolean).at(-1) || raw;
}
