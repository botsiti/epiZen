/* @vitest-environment jsdom */
import { forceParsing, syntaxTree } from '@codemirror/language';
import { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { extractNoteBlocks, findBlockMatch } from '../../lib/blockLinks';
import { extractHeadings } from '../../lib/headingLinks';
import { createNoteLinkAdapters } from '../../lib/noteLinkAdapters';
import { clearVaultImageCache, vaultImageCacheStats } from '../useVaultImage';
import { createLivePreview, livePreviewRefreshEffect, noteMarkdown, previewIndexField } from './livePreview';
import { createSelfDocHandle, type LivePreviewAssetResolver } from './previewIndex';
import { useExternalPreviewRevision } from './useNoteEditorSession';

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

  it('maintains 100% incremental hit rate and <1ms avg keystrokes on 10,000-line notes WITHOUT forceParsing', () => {
    const lines: string[] = ['---', 'title: 10k Incremental Fixture', 'tags:', '  - perf', '---', ''];
    let sec = 1;
    while (lines.length < 10_000) {
      lines.push(`## Section ${sec}`);
      lines.push('');
      lines.push(`Paragraph ${sec} with **bold** and [[#Section 1]].`);
      lines.push('');
      lines.push(`> [!note] Callout ${sec}`);
      lines.push(`> Callout body ${sec}`);
      lines.push('');
      lines.push('| Metric | Value |');
      lines.push('| --- | ---: |');
      lines.push(`| Row ${sec} | ${sec * 10} |`);
      lines.push('');
      sec += 1;
    }
    const doc = lines.slice(0, 10_000).join('\n') + '\n';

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

    // Deliberately do NOT call forceParsing — CM6 lazily parses only the viewport prefix!
    const initial = view.state.field(previewIndexField);
    expect(initial.rebuilds).toBe(1);
    expect(initial.tables.length).toBeGreaterThan(700);

    // Warm up 3 edits, then measure 50 mid-doc plain keystrokes at line 5000.
    let pos = view.state.doc.line(5000).to;
    for (let i = 0; i < 3; i += 1) {
      view.dispatch({ changes: { from: pos, to: pos, insert: 'w' }, selection: { anchor: pos + 1 } });
      pos += 1;
    }
    const beforeBench = view.state.field(previewIndexField);
    expect(beforeBench.rebuilds).toBe(1);
    expect(beforeBench.incrementalUpdates).toBe(3);

    const start = performance.now();
    for (let i = 0; i < 50; i += 1) {
      view.dispatch({ changes: { from: pos, to: pos, insert: 'x' }, selection: { anchor: pos + 1 } });
      pos += 1;
    }
    const elapsedMs = performance.now() - start;
    const avgMs = elapsedMs / 50;

    const afterBench = view.state.field(previewIndexField);
    expect(afterBench.incrementalUpdates - beforeBench.incrementalUpdates).toBe(50);
    expect(afterBench.rebuilds).toBe(1);
    const avgBudgetMs = process.env.CI ? 5 : 1.0;
    expect(avgMs).toBeLessThan(avgBudgetMs);
  });

  it('decouples useExternalPreviewRevision from own-note autosaves while bumping on external note or file changes', () => {
    const files1: VaultFile[] = [
      { path: 'A.md', kind: 'note' },
      { path: 'B.md', kind: 'note' },
    ];
    const texts1 = new Map([['A.md', '# A\n'], ['B.md', '# B\n']]);
    const headings1 = new Map([
      ['A.md', [{ text: 'A', level: 1, line: 1, key: 'a' }]],
      ['B.md', [{ text: 'B', level: 1, line: 1, key: 'b' }]],
    ]);

    const { result, rerender } = renderHook(
      ({ files, headings, texts }) => useExternalPreviewRevision('A.md', files, headings, texts),
      { initialProps: { files: files1, headings: headings1, texts: texts1 } },
    );
    const initialRev = result.current;

    // Own-note autosave (only A.md changed in texts and headings) -> NO preview revision bump!
    const textsSelf = new Map(texts1).set('A.md', '# A\nTyped line\n');
    const headingsSelf = new Map(headings1).set('A.md', [
      { text: 'A', level: 1, line: 1, key: 'a' },
      { text: 'Sub', level: 2, line: 3, key: 'sub' },
    ]);
    rerender({ files: files1, headings: headingsSelf, texts: textsSelf });
    expect(result.current).toBe(initialRev);

    // External note edit (B.md changed in texts) -> bumps preview revision!
    const textsExt = new Map(textsSelf).set('B.md', '# B\nAdded block ^id1\n');
    rerender({ files: files1, headings: headingsSelf, texts: textsExt });
    expect(result.current).toBe(initialRev + 1);

    // File list change (C.md created) -> bumps preview revision!
    const files2: VaultFile[] = [...files1, { path: 'C.md', kind: 'note' }];
    rerender({ files: files2, headings: headingsSelf, texts: textsExt });
    expect(result.current).toBe(initialRev + 2);
  });

  it('avoids state.doc.toString() flattening with real resolveLink wired across keystrokes, caret moves, and refreshes on 10k lines', () => {
    const lines: string[] = [
      '---',
      'title: Real Resolver 10k Fixture',
      '---',
      '',
      '# Top Overview',
      '',
      'Visible links: [[OtherNote]], [Local](OtherNote), [[#Section 1]], [[#^anchor-top]], [[#Target Heading]], [[#^blk-live]].',
      '',
      'Anchored paragraph text for tooltip preview ^anchor-top',
      '',
      '## Target Heading',
      '',
      'Target paragraph for live block anchor tests.',
      '',
    ];
    let sec = 1;
    while (lines.length < 10_000) {
      lines.push(`## Section ${sec}`);
      lines.push('');
      lines.push(`Paragraph ${sec} with **bold** and [[#Section 1]] and [[OtherNote]].`);
      lines.push('');
      lines.push(`> [!note] Callout ${sec}`);
      lines.push(`> Callout body ${sec}`);
      lines.push('');
      lines.push('---');
      lines.push('');
      sec += 1;
    }
    const doc = lines.slice(0, 10_000).join('\n') + '\n';
    const files: VaultFile[] = [
      { path: 'Big.md', kind: 'note' },
      { path: 'OtherNote.md', kind: 'note' },
    ];
    const adapters = createNoteLinkAdapters({
      path: 'Big.md',
      vaultRoot: '/vault',
      files,
      texts: new Map([['OtherNote.md', '# Other\nBody\n']]),
    });

    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({
            fromPath: 'Big.md',
            resolveLink: adapters.resolvePreviewLink,
          }),
        ],
      }),
    });

    // Spy on full-document Rope flattening AFTER initial open (ignore tiny 1-char `inserted.toString()` slices).
    const origToString = Object.getOwnPropertyDescriptor(Text.prototype, 'toString')?.value as (this: Text) => string;
    let fullDocFlattens = 0;
    const toStringSpy = vi.spyOn(Text.prototype, 'toString').mockImplementation(function (this: Text) {
      if (this.length > 256) fullDocFlattens += 1;
      return origToString.call(this);
    });
    try {
      const initial = view.state.field(previewIndexField);
      expect(initial.rebuilds).toBe(1);

      // Verify initial link resolutions in DOM with real resolveLink wired.
      const linkByDest = (dest: string) =>
        view!.dom.querySelector<HTMLElement>(`[data-wikilink="${dest}"]`);
      expect(linkByDest('OtherNote')?.classList.contains('cm-note-link-missing')).toBe(false);
      expect(linkByDest('#Section 1')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(linkByDest('#^anchor-top')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(linkByDest('#^anchor-top')?.getAttribute('title')).toContain('Anchored paragraph text');
      expect(linkByDest('#Target Heading')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(linkByDest('#^blk-live')?.classList.contains('cm-note-link-missing-heading')).toBe(true);

      // 1. 30 caret moves across prose lines -> ZERO Text.prototype.toString() calls!
      for (let i = 0; i < 30; i += 1) {
        const pos = view.state.doc.line(20 + i * 250).from;
        view.dispatch({ selection: { anchor: pos } });
      }
      expect(fullDocFlattens).toBe(0);

      // 2. Viewport / external refresh dispatches -> ZERO Text.prototype.toString() calls!
      for (let i = 0; i < 5; i += 1) {
        view.dispatch({ effects: livePreviewRefreshEffect.of() });
      }
      expect(fullDocFlattens).toBe(0);

      // 3. 50 mid-doc keystrokes at line 5000 with real resolveLink wired -> ZERO Text.prototype.toString() calls!
      const beforeEdits = view.state.field(previewIndexField);
      let pos = view.state.doc.line(5000).to;
      for (let i = 0; i < 50; i += 1) {
        view.dispatch({ changes: { from: pos, to: pos, insert: 'a' }, selection: { anchor: pos + 1 } });
        pos += 1;
      }
      const afterEdits = view.state.field(previewIndexField);
      expect(afterEdits.incrementalUpdates - beforeEdits.incrementalUpdates).toBe(50);
      expect(afterEdits.rebuilds).toBe(1);
      expect(fullDocFlattens).toBe(0);

      // Move caret back out of the top links so decorations stay rendered while testing live anchor edits.
      view.dispatch({ selection: { anchor: view.state.doc.line(30).from } });

      // 4. Rename `## Target Heading` -> `## Renamed Heading`: anchor immediately updates with ZERO toString()!
      const targetHeadingLine = view.state.doc.line(11);
      expect(targetHeadingLine.text).toBe('## Target Heading');
      view.dispatch({
        changes: { from: targetHeadingLine.from, to: targetHeadingLine.to, insert: '## Renamed Heading' },
      });
      expect(linkByDest('#Target Heading')?.classList.contains('cm-note-link-missing-heading')).toBe(true);
      expect(fullDocFlattens).toBe(0);

      // Rename back -> immediately valid again!
      const renamedLine = view.state.doc.line(11);
      view.dispatch({
        changes: { from: renamedLine.from, to: renamedLine.to, insert: '## Target Heading' },
      });
      expect(linkByDest('#Target Heading')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(fullDocFlattens).toBe(0);

      // 5. Add inline ` ^blk-live`, duplicate via standalone `^blk-live` after blank line, edit text, then remove -> ZERO toString()!
      const targetParaLine = view.state.doc.line(13);
      expect(targetParaLine.text).toBe('Target paragraph for live block anchor tests.');
      view.dispatch({
        changes: { from: targetParaLine.to, to: targetParaLine.to, insert: ' ^blk-live' },
      });
      expect(linkByDest('#^blk-live')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(linkByDest('#^blk-live')?.getAttribute('title')).toContain('Target paragraph for live block anchor tests.');
      expect(fullDocFlattens).toBe(0);

      // Add a duplicate standalone `^blk-live` after a later paragraph separated by 1 blank line.
      const dupLine = view.state.doc.line(17);
      view.dispatch({
        changes: { from: dupLine.to, to: dupLine.to, insert: '\n\n^blk-live' },
      });
      expect(linkByDest('#^blk-live')?.classList.contains('cm-note-link-missing-heading')).toBe(true);
      expect(linkByDest('#^blk-live')?.getAttribute('title')).toContain('Duplicate block ID ^blk-live');
      expect(fullDocFlattens).toBe(0);

      // Remove the duplicate standalone `^blk-live` -> valid again!
      const insertedStart = dupLine.to;
      view.dispatch({
        changes: { from: insertedStart, to: insertedStart + '\n\n^blk-live'.length, insert: '' },
      });
      expect(linkByDest('#^blk-live')?.classList.contains('cm-note-link-missing-heading')).toBe(false);
      expect(fullDocFlattens).toBe(0);

      // Remove original ` ^blk-live` -> missing again!
      const paraNow = view.state.doc.line(13);
      view.dispatch({
        changes: { from: paraNow.to - ' ^blk-live'.length, to: paraNow.to, insert: '' },
      });
      expect(linkByDest('#^blk-live')?.classList.contains('cm-note-link-missing-heading')).toBe(true);
      expect(fullDocFlattens).toBe(0);
    } finally {
      toStringSpy.mockRestore();
    }
  });

  it('memoizes slice-mode overlaySelfDoc by revision and never calls getText for non-self links', () => {
    const files: VaultFile[] = [
      { path: 'Film.md', kind: 'note' },
      { path: 'Other.md', kind: 'note' },
    ];
    const adapters = createNoteLinkAdapters({
      path: 'Film.md',
      vaultRoot: '/vault',
      files,
      texts: new Map([['Other.md', '# Other\nParagraph ^ext1\n']]),
      overlaySelfDoc: (slice) => `---\ntitle: Film\n---\n\n# Notes\n\n${slice}`,
    });

    const getTextRev1 = vi.fn(() => '## Scene One\n\nThought line ^t1\n');
    const handle1 = { revision: 1, getText: getTextRev1 };

    // External link never materializes self text.
    const ext = adapters.resolvePreviewLink('Other#^ext1', handle1);
    expect(ext.noteExists).toBe(true);
    expect(ext.missingBlock).toBe(false);
    expect(getTextRev1).not.toHaveBeenCalled();

    // Repeated self-heading and self-block lookups on the same revision materialize at most once per cache.
    expect(adapters.resolvePreviewLink('#Scene One', handle1).missingHeading).toBe(false);
    expect(adapters.resolvePreviewLink('#Scene One', handle1).missingHeading).toBe(false);
    expect(adapters.resolvePreviewLink('#^t1', handle1).missingBlock).toBe(false);
    expect(adapters.resolvePreviewLink('#^t1', handle1).missingBlock).toBe(false);
    const callsAtRev1 = getTextRev1.mock.calls.length;
    expect(callsAtRev1).toBeLessThanOrEqual(2);
    expect(adapters.resolvePreviewLink('#Scene One', handle1).missingHeading).toBe(false);
    expect(adapters.resolvePreviewLink('#^t1', handle1).missingBlock).toBe(false);
    expect(getTextRev1.mock.calls.length).toBe(callsAtRev1);

    // Revision bump refreshes both headings and blocks cleanly.
    const handle2 = { revision: 2, getText: () => '## Scene Two\n\nUpdated ^t2\n' };
    expect(adapters.resolvePreviewLink('#Scene One', handle2).missingHeading).toBe(true);
    expect(adapters.resolvePreviewLink('#Scene Two', handle2).missingHeading).toBe(false);
    expect(adapters.resolvePreviewLink('#^t1', handle2).missingBlock).toBe(true);
    expect(adapters.resolvePreviewLink('#^t2', handle2).missingBlock).toBe(false);
  });

  it('keeps self heading and ^block-id caches accurate on edits past indexedTreeTo near/inside unparsed multiline fences', () => {
    const lines: string[] = [
      '---',
      'title: Unparsed Fence Parity',
      '---',
      '',
      'Links: [[#^blk-far]] and [[#Python comment 2]].',
      '',
    ];
    for (let i = 1; i <= 1500; i += 1) {
      lines.push(`Filler paragraph ${i} keeping line 3000+ past initial lazy Lezer parse frontier.`);
      lines.push('');
    }
    const targetFenceStart = lines.length + 1;
    lines.push('```ts');
    lines.push('const a = 1;');
    lines.push('');
    lines.push('const b = 2;');
    lines.push('```');
    lines.push('');
    const targetParaLineNo = lines.length + 1;
    lines.push('Target paragraph ^blk-far');
    lines.push('');
    lines.push('```python');
    lines.push('x = 1');
    lines.push('');
    const pythonCommentLineNo = lines.length + 1;
    lines.push('# Python comment');
    lines.push('```');
    lines.push('');

    const doc = lines.join('\n');
    const files: VaultFile[] = [{ path: 'Note.md', kind: 'note' }];
    const adapters = createNoteLinkAdapters({ path: 'Note.md', vaultRoot: '/vault', files });

    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({ fromPath: 'Note.md', resolveLink: adapters.resolvePreviewLink }),
        ],
      }),
    });

    // Confirm target region is strictly past initial lazy parse frontier.
    expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.line(targetFenceStart).from);

    // Prime both self caches via initial live preview resolution.
    expect(adapters.resolvePreviewLink('#^blk-far', createSelfDocHandle(view.state)).missingBlock).toBe(false);

    // (a) Edit paragraph immediately after unparsed multiline fence containing blank lines.
    const paraLine = view.state.doc.line(targetParaLineNo);
    expect(paraLine.text).toBe('Target paragraph ^blk-far');
    view.dispatch({ changes: { from: paraLine.from + 16, to: paraLine.from + 16, insert: '!' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    expect(adapters.resolvePreviewLink('#^blk-far', createSelfDocHandle(view.state)).missingBlock).toBe(false);
    expect(findBlockMatch(view.state.doc.toString(), 'blk-far').status).toBe('found');

    // (b) Now test editing `# Python comment` inside an unparsed multiline fence (fresh unparsed view).
    view.destroy();
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({ fromPath: 'Note.md', resolveLink: adapters.resolvePreviewLink }),
        ],
      }),
    });
    expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.line(targetFenceStart).from);
    // Prime selfHeadingsCache before editing inside the unparsed python fence.
    expect(createSelfDocHandle(view.state).getSelfHeadings?.()).toEqual(extractHeadings(doc));

    const pyLine = view.state.doc.line(pythonCommentLineNo);
    expect(pyLine.text).toBe('# Python comment');
    view.dispatch({ changes: { from: pyLine.to, to: pyLine.to, insert: ' 2' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);

    const selfHeadings = createSelfDocHandle(view.state).getSelfHeadings?.() ?? [];
    expect(selfHeadings).toEqual(extractHeadings(view.state.doc.toString()));
    expect(selfHeadings.some((h) => h.text.includes('Python comment'))).toBe(false);
    expect(adapters.resolvePreviewLink('#Python comment 2', createSelfDocHandle(view.state)).missingHeading).toBe(true);
  });

  it('ignores comment tokens inside inline code spans in extractSelfBlocksFromDoc, matching extractNoteBlocks', () => {
    const doc = [
      '# Top',
      '',
      'Link: [[#^blk-after]] and [[#^blk-after-pct]].',
      '',
      'Explain HTML comment token `<!--` in inline code.',
      '',
      'Important paragraph ^blk-after',
      '',
      'Explain Obsidian comment token `%%` in inline code.',
      '',
      'Second paragraph ^blk-after-pct',
      '',
    ].join('\n');

    const files: VaultFile[] = [{ path: 'InlineCode.md', kind: 'note' }];
    const adapters = createNoteLinkAdapters({ path: 'InlineCode.md', vaultRoot: '/vault', files });

    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({ fromPath: 'InlineCode.md', resolveLink: adapters.resolvePreviewLink }),
        ],
      }),
    });

    const handle = createSelfDocHandle(view.state);
    const fullBlocks = extractNoteBlocks(doc);
    expect(handle.findSelfBlock?.('blk-after').status).toBe('found');
    expect(handle.findSelfBlock?.('blk-after').status).toBe(findBlockMatch(fullBlocks, 'blk-after').status);
    expect(handle.findSelfBlock?.('blk-after-pct').status).toBe('found');
    expect(handle.findSelfBlock?.('blk-after-pct').status).toBe(findBlockMatch(fullBlocks, 'blk-after-pct').status);
    expect(adapters.resolvePreviewLink('#^blk-after', handle).missingBlock).toBe(false);
    expect(adapters.resolvePreviewLink('#^blk-after-pct', handle).missingBlock).toBe(false);
  });

  it('keeps self-block updates bounded after parsed fenced code blocks and reuses cache when all block IDs precede edit', () => {
    const lines: string[] = [
      '---',
      'title: Bounded Post-Fence Self Blocks',
      '---',
      '',
      'Visible link: [[#^blk1]].',
      '',
      '```ts',
      'const a = 1;',
      '```',
      '',
      'Target paragraph ^blk1',
      '',
    ];
    while (lines.length < 5_000) {
      lines.push(`Filler line ${lines.length} for 5k bounded work verification.`);
      lines.push('');
    }
    const doc = lines.join('\n');
    const files: VaultFile[] = [{ path: 'FenceAfter.md', kind: 'note' }];
    const adapters = createNoteLinkAdapters({ path: 'FenceAfter.md', vaultRoot: '/vault', files });

    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({ fromPath: 'FenceAfter.md', resolveLink: adapters.resolvePreviewLink }),
        ],
      }),
    });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    expect(adapters.resolvePreviewLink('#^blk1', createSelfDocHandle(view.state)).missingBlock).toBe(false);

    const origLine = Object.getOwnPropertyDescriptor(Text.prototype, 'line')?.value as (this: Text, n: number) => ReturnType<Text['line']>;
    let lineCalls = 0;
    const lineSpy = vi.spyOn(Text.prototype, 'line').mockImplementation(function (this: Text, n: number) {
      lineCalls += 1;
      return origLine.call(this, n);
    });

    try {
      // 10 single-char keystrokes inside `Target paragraph ^blk1` right after parsed ```ts fence.
      let editPos = view.state.doc.line(11).from + 6;
      for (let i = 0; i < 10; i += 1) {
        view.dispatch({ changes: { from: editPos, to: editPos, insert: 'x' } });
        editPos += 1;
      }
      // Must NOT rescan all 5,000 lines per keystroke!
      expect(lineCalls).toBeLessThan(1_500);
      expect(adapters.resolvePreviewLink('#^blk1', createSelfDocHandle(view.state)).missingBlock).toBe(false);

      // Edits strictly after all `^block-id` blocks preserve `selfBlocksCache` reference identity (zero rebuilds).
      const cacheBeforeTailEdit = view.state.field(previewIndexField).selfBlocksCache;
      const tailLine = view.state.doc.line(4_000);
      view.dispatch({ changes: { from: tailLine.to, to: tailLine.to, insert: ' tail' } });
      expect(view.state.field(previewIndexField).selfBlocksCache).toBe(cacheBeforeTailEdit);
    } finally {
      lineSpy.mockRestore();
    }
  });
});
