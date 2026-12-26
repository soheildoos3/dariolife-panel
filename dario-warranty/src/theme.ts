export type ThemeMode = 'light' | 'dark' | 'system';
export const THEME_STORAGE_KEY = 'dario.theme.mode';

export function getThemeMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // Fall back to system preference if browser storage is unavailable.
  }
  return 'system';
}

export function applyThemeMode(mode: ThemeMode): 'light' | 'dark' {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) themeColor.content = resolved === 'dark' ? '#0B1220' : '#F4F6FA';
  return resolved;
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Theme remains applied for this session.
  }
}
