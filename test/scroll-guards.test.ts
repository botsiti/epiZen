/* @vitest-environment node */
// The app window has one scroller per pane and never scrolls as a page. These are the CSS rules
// that keep it so: a lost `min-height: 0`, an unclipped shell or an unpositioned pane brings back
// the double right-edge scrollbar and lets the window slide the sidebar off screen.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src', import.meta.url));
const read = (path: string) => readFileSync(join(src, path), 'utf8');

/** Each rule's selector and declarations, comments taken out. Nested at-rules are read as rules too. */
function rules(css: string) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: (match[1] ?? '').trim(), body: match[2] ?? '' }));
}

/** Every declaration of the rule with exactly this selector, last one winning, as the cascade reads it. */
function declarations(css: string, selector: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const rule of rules(css).filter((item) => item.selector === selector)) {
    for (const part of rule.body.split(';')) {
      const colon = part.indexOf(':');
      if (colon < 0) continue;
      const name = part.slice(0, colon).trim();
      const value = part.slice(colon + 1).trim();
      found.set(name, [...(found.get(name) ?? []), value]);
    }
  }
  return found;
}
const last = (map: Map<string, string[]>, name: string) => map.get(name)?.at(-1);

describe('the app shell scroll invariants', () => {
  const styles = read('styles.css');

  it('locks the app document to the window without touching the tray or Quick Entry windows', () => {
    const lock = declarations(styles, 'html:has(> body > #root > .app),\nhtml:has(> body > #root > .app) > body');
    expect(last(lock, 'overflow')).toBe('hidden');
    // The shared base rule itself stays scroll-neutral: other windows load this sheet too.
    expect(last(declarations(styles, 'html,\nbody,\n#root'), 'overflow')).toBeUndefined();
  });

  it('clips the shell to exactly one grid row so it can never scroll, even programmatically', () => {
    const app = declarations(styles, '.app');
    expect(last(app, 'height')).toBe('100%');
    expect(last(app, 'min-height')).toBe('0');
    expect(last(app, 'grid-template-rows')).toBe('minmax(0, 1fr)');
    expect(last(app, 'overflow')).toBe('clip');
    // Ambient mode restyles the shell; it must keep the clip, not reintroduce a hidden scroller.
    const ambient = rules(styles).find(({ selector }) => selector === ':root[data-ambient="true"] .app');
    expect(ambient?.body).toMatch(/overflow:\s*clip/);
  });

  it('gives each pane its own scroller that can shrink to the row', () => {
    const main = declarations(styles, '.main');
    expect(last(main, 'overflow-y')).toBe('auto');
    expect(last(main, 'min-height')).toBe('0');
    // Positioned, so absolutely positioned descendants are clipped by the pane that scrolls them.
    expect(last(main, 'position')).toBe('relative');
    const sidebar = declarations(styles, '.sidebar');
    expect(last(sidebar, 'overflow-y')).toBe('auto');
    expect(last(sidebar, 'min-height')).toBe('0');
    const workspace = declarations(read('components/workspace/workspace.css'), '.workspace');
    expect(last(workspace, 'grid-template-rows')).toBe('auto minmax(0, 1fr)');
    expect(last(workspace, 'min-height')).toBe('0');
  });

  it('keeps the Activity live region inside its own section', () => {
    expect(last(declarations(read('components/periodic/dailyActivity.css'), '.activity-section'), 'position')).toBe('relative');
  });

  // Inner scrollers on the daily page are only ever bounded popovers, dialogs or short excerpts:
  // never a page container, which would put a second scrollbar beside the pane's own.
  const DAILY_SHEETS = ['components/periodic', 'components/habits', 'components/language'];
  const BOUNDED = new Set([
    '.composer-category-menu', '.wizard-body', '.quest-dialog-body', '.lang-conflict-banner .unsaved-text',
    '.habit-icon-results', '.habits-dialog > [role="dialog"]', '.lang-voice-consent-dialog',
  ]);

  it('adds no full-height or unbounded vertical scroller to the Daily Note page', () => {
    const offenders = DAILY_SHEETS.flatMap((folder) =>
      readdirSync(join(src, folder)).filter((name) => name.endsWith('.css')).flatMap((name) =>
        rules(read(join(folder, name)))
          .filter(({ selector, body }) =>
            (/(?:^|;)\s*overflow(?:-y)?\s*:\s*(?:auto|scroll)/.test(body) && !selector.split(',').every((part) => BOUNDED.has(part.trim())))
            || /(?:^|;)\s*(?:min-)?height\s*:\s*100d?vh/.test(body))
          .map(({ selector }) => `${relative(src, join(src, folder, name))}: ${selector}`)),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps the sidebar resizer flush inside the rail and mobile virtual list gap-free', () => {
    const navCss = read('components/navigator/navigator.css');
    const resizer = declarations(navCss, '.sidebar-resizer');
    expect(last(resizer, 'right')).toBe('0');
    const mobileCss = read('components/mobile/mobile.css');
    const mobileList = declarations(mobileCss, '.mobile-note-list');
    expect(last(mobileList, 'gap')).toBeUndefined();
    expect(last(mobileList, 'min-height')).toBe('0');
  });
});
