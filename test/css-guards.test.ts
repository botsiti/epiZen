/* @vitest-environment node */
// Rules the CSS has to keep that no linter knows: here, that nothing as big as the window blurs
// what is behind it. WebKit draws a backdrop-filter larger than 4096 device pixels (a full-screen
// window on a 5K display) black, and everything inside it with it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src', import.meta.url));
const sheets = readdirSync(src, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.css'))
  .map((entry) => join(entry.parentPath, entry.name));

/** Each rule's selector and body, comments taken out. Nested at-rules are read as rules too. */
function rules(css: string) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: (match[1] ?? '').trim(), body: match[2] ?? '' }));
}

describe('the CSS', () => {
  it('has style sheets to check', () => {
    expect(sheets.length).toBeGreaterThan(3);
  });

  // Small, strictly bounded non-repeating surfaces (<= 520px): compact floating popovers,
  // toolbars, and single-instance dialog chips. Never a backdrop, overlay, sidebar, tray window,
  // or repeating scrolling grid badge (which stacks dozens of live WKWebView backdrop surfaces).
  const SMALL = [
    '.quest-dialog-chip', '.quest-dialog-close', '.media-genre',
    '.tab-menu', '.tool-menu', '.date-picker.glass', '.note-format-tools', '.format-palette', '.base-popover', '.composer-category-menu',
  ];

  it('blurs behind small non-repeating floating surfaces only, never windows or scrolling grids', () => {
    const offenders = sheets.flatMap((file) =>
      rules(readFileSync(file, 'utf8'))
        .filter(({ selector, body }) => /backdrop-filter\s*:\s*(?!none)/.test(body) && !selector.split(',').every((part) => SMALL.includes(part.trim())))
        .map(({ selector }) => `${relative(src, file)}: ${selector}`),
    );
    expect(offenders).toEqual([]);
  });

  it('animates the ambient gradient via GPU-composited transform instead of background-position', () => {
    const styles = readFileSync(join(src, 'styles.css'), 'utf8');
    const ambient = /@keyframes\s+epizen-ambient\s*\{([\s\S]*?)\}\s*\}/.exec(styles)?.[1] ?? '';
    expect(ambient).toContain('transform');
    expect(ambient).not.toContain('background-position');
  });

  it('isolates virtualized navigator note cards with CSS layout/style/paint containment', () => {
    const navCss = readFileSync(join(src, 'components/navigator/navigator.css'), 'utf8');
    const cardRule = rules(navCss).find(({ selector }) => selector === '.nav-card');
    expect(cardRule?.body).toMatch(/contain\s*:\s*layout\s+style\s+paint/);
  });
});
