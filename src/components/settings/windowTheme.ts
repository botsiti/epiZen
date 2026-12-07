import { getAppearance, onAppearanceChanged } from '../../lib/api';
import { appearanceSettings, type Appearance } from '../../lib/appearance';
import { contrastInk, defaultTheme, selectedTheme, themeRgb, type ColorTheme } from '../../lib/colorThemes';

export function applyColorTheme(theme: ColorTheme, root: HTMLElement = document.documentElement): void {
  root.dataset.colorTheme = theme.name;
  const tokens = {
    '--palette-bg': theme.background,
    '--palette-surface': theme.surface,
    '--palette-text': theme.text,
    '--palette-accent': theme.accent,
    '--accent-rgb': themeRgb(theme.accent).join(' '),
    '--on-accent': contrastInk(theme.accent),
  };
  for (const [key, value] of Object.entries(tokens)) {
    if (theme === defaultTheme) root.style.removeProperty(key);
    else root.style.setProperty(key, value);
  }
}

export function applyAppearanceTokens(appearance: Appearance, root: HTMLElement = document.documentElement): void {
  root.dataset.appearance = appearance.surface;
  root.dataset.ambient = String(appearance.motion);
  root.style.setProperty('--glass-opacity', String(appearance.opacity));
  applyColorTheme(selectedTheme(appearance.theme, appearance.customThemes), root);
}

// Auxiliary webviews need only appearance, including when opened after a settings change.
export async function followWindowTheme(): Promise<void> {
  let changed = false;
  const apply = (value: unknown) => {
    applyAppearanceTokens(appearanceSettings(value));
  };
  const unlisten = await onAppearanceChanged((value) => { changed = true; apply(value); });
  window.addEventListener('pagehide', unlisten, { once: true });
  const initial = await getAppearance();
  if (!changed) apply(initial);
}
