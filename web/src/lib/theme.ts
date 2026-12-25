import { createContext, useContext } from 'react';
import { useMedia } from './hooks.ts';

/** The setting as stored: follow the system, or always light / dark. */
export type ThemeSetting = 'system' | 'hell' | 'dunkel';
export type ColorScheme = 'light' | 'dark';

const STORAGE_KEY = 'lp-theme';

export function loadThemeSetting(): ThemeSetting {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'hell' || stored === 'dunkel' ? stored : 'system';
}

export function saveThemeSetting(setting: ThemeSetting): void {
  localStorage.setItem(STORAGE_KEY, setting);
}

export function useColorScheme(setting: ThemeSetting): ColorScheme {
  const systemDark = useMedia('(prefers-color-scheme: dark)');
  if (setting === 'system') return systemDark ? 'dark' : 'light';
  return setting === 'dunkel' ? 'dark' : 'light';
}

/**
 * Width of the writing column. Stored per device like the theme, because the screens differ:
 * wide for screenshots on the PC monitor, standard on the laptop. Phones always use the full column.
 */
export type WidthSetting = 'standard' | 'breit' | 'voll';
export const WIDTH_LABELS: Record<WidthSetting, string> = {
  standard: 'Standard',
  breit: 'Breit',
  voll: 'Volle Breite',
};
const WIDTH_KEY = 'lp-breite';

export function loadWidthSetting(): WidthSetting {
  const stored = localStorage.getItem(WIDTH_KEY);
  return stored === 'breit' || stored === 'voll' ? stored : 'standard';
}

export function saveWidthSetting(setting: WidthSetting): void {
  localStorage.setItem(WIDTH_KEY, setting);
}

/** The scheme in use, for components that cannot follow the CSS variables alone (the editor library). */
export const ColorSchemeContext = createContext<ColorScheme>('light');
export const useCurrentColorScheme = () => useContext(ColorSchemeContext);
