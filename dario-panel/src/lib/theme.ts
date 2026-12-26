export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'dario.theme.mode';

export function getThemeMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // Storage can be unavailable in restricted browser contexts; system mode is safe.
  }
  return 'system';
}

export function resolveTheme(mode: ThemeMode, prefersDark?: boolean): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  const systemDark = prefersDark ?? window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  return systemDark ? 'dark' : 'light';
}

export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveTheme(mode);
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
    // The selected mode still applies for the current session when storage is unavailable.
  }
}
