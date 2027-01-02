import { afterEach, expect, it, vi } from 'vitest';
import { getAppearance, onAppearanceChanged } from '../../lib/api';
import { contrastInk, defaultTheme } from '../../lib/colorThemes';
import { applyAppearanceTokens, applyColorTheme, followWindowTheme } from './windowTheme';

vi.mock('../../lib/api', () => ({ getAppearance: vi.fn(), onAppearanceChanged: vi.fn() }));

it('keeps interface, note and code fonts independent when switching palettes or restoring defaults', () => {
  const root = document.createElement('div');
  const initial = { surface: 'solid', opacity: .7, motion: false } as const;
  const typography = { interfaceFont: 'Avenir Next', textFont: 'Charter', monospaceFont: 'Menlo', fontSize: 18.5 };
  applyAppearanceTokens({ ...initial, typography }, root);
  expect(root.style.getPropertyValue('--font-ui')).toContain('"Avenir Next"');
  expect(root.style.getPropertyValue('--font-note')).toContain('"Charter"');
  expect(root.style.getPropertyValue('--font-mono')).toContain('"Menlo"');
  expect(root.style.getPropertyValue('--note-font-size')).toBe('18.5px');
  applyAppearanceTokens({ ...initial, theme: 'Nord', typography: { textFont: 'Charter' } }, root);
  expect(root.style.getPropertyValue('--font-note')).toContain('"Charter"');
  for (const name of ['--font-ui', '--font-mono', '--font-display', '--note-font-size']) {
    expect(root.style.getPropertyValue(name)).toBe('');
  }
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  const root = document.documentElement;
  delete root.dataset.appearance;
  delete root.dataset.ambient;
  root.style.removeProperty('--glass-opacity');
  applyColorTheme(defaultTheme);
  vi.clearAllMocks();
});

it('takes a newer palette change over a delayed initial read in the tray or capture windows', async () => {
  let initial!: (value: unknown) => void, update!: (value: unknown) => void;
  vi.mocked(getAppearance).mockImplementation(() => new Promise((resolve) => { initial = resolve; }));
  const stop = vi.fn();
  vi.mocked(onAppearanceChanged).mockImplementation((callback) => { update = callback; return Promise.resolve(stop); });
  const started = followWindowTheme();
  await vi.waitFor(() => expect(getAppearance).toHaveBeenCalled());
  update({ theme: 'Gruvbox', surface: 'glass', opacity: 0.62, motion: true });
  initial({ theme: 'Nord', surface: 'solid', opacity: 0.9, motion: false });
  await started;
  const root = document.documentElement;
  expect(root.style.getPropertyValue('--palette-accent')).toBe('#fe8019');
  expect(root.style.getPropertyValue('--on-accent')).toBe('#0c0f11');
  expect(root.dataset.appearance).toBe('glass');
  expect(root.dataset.ambient).toBe('true');
  expect(root.style.getPropertyValue('--glass-opacity')).toBe('0.62');
  update({});
  expect(root.dataset.colorTheme).toBe('Epizen');
  expect(root.dataset.appearance).toBe('solid');
  expect(root.dataset.ambient).toBe('false');
  expect(root.style.getPropertyValue('--glass-opacity')).toBe('0.72');
  expect(root.style.getPropertyValue('--palette-accent')).toBe('');
  expect(root.style.getPropertyValue('--on-accent')).toBe('');
  window.dispatchEvent(new Event('pagehide'));
  expect(stop).toHaveBeenCalledOnce();
});

it('computes opaque WCAG contrast ink on a custom target element', () => {
  const target = document.createElement('div');
  const indigo = { name: 'Indigo', background: '#0b0c12', surface: '#12141c', text: '#e7e5e0', accent: '#4f5bd5' };
  applyAppearanceTokens({ theme: 'Indigo', customThemes: [indigo], surface: 'glass', opacity: 0.78, motion: false }, target);
  expect(target.dataset.colorTheme).toBe('Indigo');
  expect(target.dataset.appearance).toBe('glass');
  expect(target.dataset.ambient).toBe('false');
  expect(target.style.getPropertyValue('--glass-opacity')).toBe('0.78');
  expect(target.style.getPropertyValue('--on-accent')).toBe('#ffffff');
  expect(contrastInk('#8fbcaa')).toBe('#0c0f11');
  expect(contrastInk('#268bd2')).toBe('#0c0f11');
  expect(contrastInk('#f92672')).toBe('#0c0f11');
});
