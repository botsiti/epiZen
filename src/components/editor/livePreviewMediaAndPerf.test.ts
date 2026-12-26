/* @vitest-environment jsdom */
import { forceParsing } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNoteLinkAdapters } from '../../lib/noteLinkAdapters';
import { clearVaultImageCache, vaultImageCacheStats } from '../useVaultImage';
import { createLivePreview, noteMarkdown, previewIndexField } from './livePreview';
import type { LivePreviewAssetResolver } from './previewIndex';

const readImageMock = vi.fn(() =>
  Promise.resolve(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>').buffer),
);

vi.mock('../../lib/api', () => ({
  readImage: (...args: unknown[]) => readImageMock(...(args as [])),
}));

vi.mock('./mermaidLoader', () => ({
  isMermaidLanguage: (lang: string) => lang.trim().toLowerCase() === 'mermaid',
  peekCachedMermaidSvg: () => '<svg aria-label="Diagram"><text>OK</text></svg>',
  renderMermaidDiagram: vi.fn(() => Promise.resolve({ svg: '<svg aria-label="Diagram"><text>OK</text></svg>' })),
  createMermaidSvgBlobUrl: () => 'blob:epizen-test-mermaid',
  revokeMermaidSvgBlobUrl: vi.fn(),
  extractSvgLabel: () => 'Diagram',
}));

/** Deterministic synthetic mixed-Markdown note generator (zero user vaults). */
function generateSyntheticMixedNote(targetLines: number): string {
  const lines: string[] = [
    '---',
    'title: Synthetic Performance Fixture',
    'tags:',
    '  - perf',
    '  - benchmark',
    'rating: 95',
    '---',
    '',
  ];
  let section = 1;
  while (lines.length < targetLines) {
    lines.push(`## Section ${section}`);
    lines.push('');
    lines.push(`Paragraph ${section} with **bold**, *italic*, \`inlineCode()\`, ==highlight==, and [[#Section 1]].`);
    lines.push('');
    lines.push(`> [!note] Callout ${section}`);
    lines.push(`> Body line for callout ${section} with a [[Note ${section % 5}|Link]].`);
    lines.push('');
    lines.push('- [ ] Open task item');
    lines.push('- [x] Completed task item');
    lines.push('  - Nested bullet item');
    lines.push('');
    lines.push('```ts');
    lines.push(`export const section_${section} = ${section};`);
    lines.push('```');
    lines.push('');
    lines.push('---');
    lines.push('');
    if (section % 4 === 0) {
      lines.push('| Metric | Value |');
      lines.push('| --- | ---: |');
      lines.push(`| Row ${section} | ${section * 10} |`);
      lines.push('');
    }
    section += 1;
  }
  return lines.slice(0, targetLines).join('\n') + '\n';
}

describe('livePreview vault image embeds, YAML properties preview, and large-note incremental perf', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
    clearVaultImageCache();
    readImageMock.mockClear();
  });

  it('renders standalone vault image embeds with wiki sizing, note-embed links, remote alt fallbacks, and literal tags/math', async () => {
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:epizen-vault-img');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    try {
      const doc = [
        'Intro with #tag and $x + y$',
        '',
        '![[cover.svg|240x180]]',
        '',
        '![[OtherNote]]',
        '',
        '![Remote chart](https://example.com/chart.png)',
        '',
      ].join('\n');

      const resolveAsset: LivePreviewAssetResolver = (target) => {
        if (target === 'cover.svg') return { kind: 'image', path: '_attachments/cover.svg' };
        if (target === 'OtherNote') return { kind: 'note', path: 'OtherNote.md' };
        return { kind: 'missing' };
      };

      host = document.createElement('div');
      document.body.appendChild(host);
      view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc,
          selection: { anchor: 0 },
          extensions: [noteMarkdown, createLivePreview({ resolveAsset })],
        }),
      });
      forceParsing(view, view.state.doc.length);

      // Tags and math stay literal.
      expect(view.contentDOM.textContent).toContain('#tag and $x + y$');

      // Note embed stays a clickable link (no transclusion).
      const noteEmbed = view.dom.querySelector<HTMLElement>('[data-testid="live-embed-link"] [data-wikilink="OtherNote"]');
      expect(noteEmbed).not.toBeNull();
      expect(noteEmbed?.textContent).toBe('OtherNote');

      // Remote Markdown image falls back to alt text without invoking readImage for remote URL.
      const fallback = view.dom.querySelector<HTMLElement>('[data-testid="live-image-fallback"]');
      expect(fallback).not.toBeNull();
      expect(fallback?.textContent).toBe('Remote chart');

      // Wait for async vault image acquisition to mount `<img class="embed" width="240" height="180">`.
      await vi.waitFor(() => {
        const img = view!.dom.querySelector<HTMLImageElement>('[data-testid="live-image-embed"] img[data-testid="vault-image"]');
        expect(img).not.toBeNull();
        expect(img?.getAttribute('src')).toBe('blob:epizen-vault-img');
        expect(img?.width).toBe(240);
        expect(img?.height).toBe(180);
        expect(img?.getAttribute('loading')).toBe('lazy');
      });
      expect(readImageMock).toHaveBeenCalledTimes(1);
      expect(vaultImageCacheStats().entries).toBe(1);

      // Clicking the image embed reveals raw `![[cover.svg|240x180]]` cleanly.
      const embedWrap = view.dom.querySelector<HTMLElement>('[data-testid="live-image-embed"]')!;
      embedWrap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      expect(view.dom.querySelector('[data-testid="live-image-embed"]')).toBeNull();
      expect(view.contentDOM.textContent).toContain('![[cover.svg|240x180]]');
    } finally {
      createUrlSpy.mockRestore();
      revokeUrlSpy.mockRestore();
    }
  });

  it('renders compact valid leading YAML properties (excluding trailing body newline) while keeping invalid/unfinished YAML raw', () => {
    const validDoc = '\uFEFF---\ntitle: Calm Note\ntags:\n  - reading\n  - writing\n---\nBody paragraph\n';
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: validDoc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview()],
      }),
    });
    forceParsing(view, view.state.doc.length);

    const propsEl = view.dom.querySelector<HTMLElement>('[data-testid="live-properties"]');
    expect(propsEl).not.toBeNull();
    expect(propsEl?.textContent).toContain('title');
    expect(propsEl?.textContent).toContain('Calm Note');
    expect(propsEl?.textContent).toContain('reading, writing');
    expect(view.contentDOM.textContent).toContain('Body paragraph');

    // Clicking the `tags` row reveals raw YAML at the `tags:` line without stripping BOM or body newline.
    const rows = propsEl!.querySelectorAll<HTMLElement>('.property');
    rows[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.dom.querySelector('[data-testid="live-properties"]')).toBeNull();
    expect(view.state.selection.main.head).toBe(validDoc.indexOf('tags:'));
    expect(view.state.doc.toString()).toBe(validDoc);
    view.destroy();

    // Invalid YAML stays raw.
    const invalidDoc = '---\nkey: [unclosed\n---\n\nBody\n';
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: invalidDoc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview()],
      }),
    });
    forceParsing(view, view.state.doc.length);
    expect(view.dom.querySelector('[data-testid="live-properties"]')).toBeNull();
    expect(view.contentDOM.textContent).toContain('key: [unclosed');
    view.destroy();

    // Unfinished YAML stays raw.
    const unfinishedDoc = '---\ntitle: Typing draft';
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: unfinishedDoc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview()],
      }),
    });
    forceParsing(view, view.state.doc.length);
    expect(view.dom.querySelector('[data-testid="live-properties"]')).toBeNull();
    expect(view.contentDOM.textContent).toContain('title: Typing draft');
  });

  it('performs zero full index rebuilds on caret moves and uses incremental window updates on localized edits in 2k-line notes', () => {
    const doc = generateSyntheticMixedNote(2000);
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview()],
      }),
    });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);

    const initialIndex = view.state.field(previewIndexField);
    const rebuildsAfterOpen = initialIndex.rebuilds;
    expect(initialIndex.blocks.length).toBeGreaterThan(200);

    // Capture a rendered callout card DOM reference to verify zero unchanged widget remounts.
    const firstCalloutEl = view.dom.querySelector('[data-testid="live-callout"]');
    expect(firstCalloutEl).not.toBeNull();

    // Perform 50 caret moves across normal prose lines: zero full index rebuilds!
    for (let i = 0; i < 50; i += 1) {
      const lineNum = Math.min(view.state.doc.lines, 10 + i * 20);
      const pos = view.state.doc.line(lineNum).from;
      view.dispatch({ selection: { anchor: pos } });
    }
    const indexAfterMoves = view.state.field(previewIndexField);
    expect(indexAfterMoves.rebuilds).toBe(rebuildsAfterOpen);
    // Unchanged callout widget was never destroyed/remounted across prose caret moves.
    expect(view.dom.querySelector('[data-testid="live-callout"]')).toBe(firstCalloutEl);

    // Localized edit in the middle of the 2k-line note uses incremental window update (zero full rebuilds!).
    const midLine = view.state.doc.line(1000);
    view.dispatch({
      changes: { from: midLine.to, to: midLine.to, insert: ' edited' },
      selection: { anchor: midLine.to + 7 },
    });
    const indexAfterEdit = view.state.field(previewIndexField);
    expect(indexAfterEdit.incrementalUpdates).toBeGreaterThan(initialIndex.incrementalUpdates);
    expect(indexAfterEdit.rebuilds).toBe(rebuildsAfterOpen);
  });

  it('scales cleanly to 10,000 mixed lines with zero caret-move full scans and memoizes self-note heading lookups', () => {
    const doc = generateSyntheticMixedNote(10000);
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview()],
      }),
    });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);

    const initialIndex = view.state.field(previewIndexField);
    const rebuildsAfterOpen = initialIndex.rebuilds;
    expect(initialIndex.blocks.length).toBeGreaterThan(1000);

    // Caret moves across 10k lines trigger zero full index rebuilds.
    for (let i = 0; i < 30; i += 1) {
      const pos = view.state.doc.line(15 + i * 200).from;
      view.dispatch({ selection: { anchor: pos } });
    }
    expect(view.state.field(previewIndexField).rebuilds).toBe(rebuildsAfterOpen);

    // Localized edit near line 5000 triggers incremental update, not full rebuild.
    const midLine = view.state.doc.line(5000);
    view.dispatch({ changes: { from: midLine.to, to: midLine.to, insert: ' ok' } });
    const afterEdit = view.state.field(previewIndexField);
    expect(afterEdit.incrementalUpdates).toBeGreaterThan(initialIndex.incrementalUpdates);
    expect(afterEdit.rebuilds).toBe(rebuildsAfterOpen);

    // Self-note heading memoization returns the exact same cached array across repeated lookups on same doc.
    const adapters = createNoteLinkAdapters({
      path: 'Big.md',
      files: [{ path: 'Big.md', kind: 'note' }],
    });
    const h1 = adapters.headingsFor('', doc);
    const h2 = adapters.headingsFor('', doc);
    expect(h1).toBe(h2);
    expect(h1.length).toBeGreaterThan(200);
  });
});
