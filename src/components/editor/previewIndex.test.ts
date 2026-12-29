/* @vitest-environment jsdom */
import { forceParsing, syntaxTree } from '@codemirror/language';
import { Compartment, EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLivePreview, noteMarkdown, previewIndexField } from './livePreview';
import { buildPreviewIndex, type LivePreviewConfig, type PreviewIndex } from './previewIndex';
import { richBlockField } from './richBlocks';
import { tablePreviewField } from './liveTables';

vi.mock('./mermaidLoader', () => ({
  isMermaidLanguage: (lang: string) => lang.trim().toLowerCase() === 'mermaid',
  peekCachedMermaidSvg: () => '<svg aria-label="Diagram"><text>OK</text></svg>',
  renderMermaidDiagram: vi.fn(() => Promise.resolve({ svg: '<svg aria-label="Diagram"><text>OK</text></svg>' })),
  createMermaidSvgBlobUrl: () => 'blob:epizen-test-mermaid',
  revokeMermaidSvgBlobUrl: vi.fn(),
  extractSvgLabel: () => 'Diagram',
}));

describe('previewIndexField ownership, YAML/Thoughts guards, and safe LinkMark handling', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  function mount(doc: string, options?: Partial<LivePreviewConfig>, selection = 0): EditorView {
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: selection },
        extensions: [noteMarkdown, createLivePreview(options)],
      }),
    });
    forceParsing(view, view.state.doc.length);
    return view;
  }

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  it('maintains strictly disjoint owned block ranges across YAML, callouts, Mermaid, code, tables, and rules', () => {
    const doc = [
      '---',
      'title: Spec',
      '---',
      '',
      '> [!note] Outer callout',
      '> | Nested | Table |',
      '> | --- | --- |',
      '> | a | b |',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '| Standalone | Grid |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '---',
      '',
      '![[cover.png|240]]',
      '',
    ].join('\n');

    const v = mount(doc);
    const index = v.state.field(previewIndexField);

    expect(index.frontmatter?.status).toBe('valid');
    expect(index.blocks.map((b) => b.kind)).toEqual([
      'frontmatter',
      'callout',
      'mermaid',
      'codeBlock',
      'table',
      'horizontalRule',
      'imageEmbed',
    ]);

    // Strictly disjoint and sorted ascending.
    for (let i = 1; i < index.blocks.length; i += 1) {
      expect(index.blocks[i - 1]!.to).toBeLessThanOrEqual(index.blocks[i]!.from);
    }

    // Standalone table is exposed for tablePreviewField; nested callout table is NOT duplicated.
    expect(index.tables).toHaveLength(1);
    expect(index.tables[0]!.headers).toEqual(['Standalone', 'Grid']);
  });

  it('never strips LinkMark brackets on unresolved shortcut brackets ([!note], [word], [^1], ![[image]], [a][missing])', () => {
    const doc = [
      'Cursor line',
      '',
      '> [!note]',
      '',
      'Plain [word] and footnote [^1] and embed ![[image.png]] and missing [label][missing].',
      '',
      'Confirmed [inline](https://example.com) and [ref] and [labeled][ref] and [ref][].',
      '',
      '[ref]: https://example.com',
      '',
    ].join('\n');

    const v = mount(doc);
    const text = v.contentDOM.textContent ?? '';

    // At rest, unresolved shortcut brackets must NEVER be stripped.
    expect(text).toContain('[word]');
    expect(text).toContain('[^1]');
    expect(text).toContain('![[image.png]]');
    expect(text).toContain('[label][missing]');

    // Confirmed inline link and resolved reference links hide their syntax cleanly.
    expect(text).toContain('Confirmed inline and ref and labeled and ref.');
    expect(text).not.toContain('(https://example.com)');
    expect(text).not.toContain('[labeled][ref]');

    // When revealing `> [!note]`, brackets stay intact (never `!note`).
    v.dispatch({ selection: { anchor: doc.indexOf('> [!note]') } });
    expect(v.contentDOM.textContent ?? '').toContain('> [!note]');
  });

  it('handles YAML with BOM, CRLF, malformed headers, unfinished typing, lone opening rule, and fence-like YAML text', () => {
    // 1. BOM + valid YAML
    const bomDoc = '\uFEFF---\ntags: [a, b]\n---\n\nBody\n';
    const v1 = mount(bomDoc);
    const idx1 = v1.state.field(previewIndexField);
    expect(idx1.frontmatter?.status).toBe('valid');
    expect(idx1.frontmatter?.from).toBe(1);
    expect(idx1.blocks.filter((b) => b.kind === 'horizontalRule')).toHaveLength(0);
    v1.destroy();

    // 2. CRLF document loaded into CodeMirror (Editor normalizes lines internally to LF)
    const crlfDoc = '---\r\ntitle: Win\r\n---\r\n\r\n---';
    const v2 = mount(crlfDoc);
    const idx2 = v2.state.field(previewIndexField);
    expect(idx2.frontmatter?.status).toBe('valid');
    expect(idx2.blocks.filter((b) => b.kind === 'horizontalRule')).toHaveLength(1);
    v2.destroy();

    // 3. Malformed YAML stays raw and shields its delimiters from becoming HR/tables
    const badYaml = '---\nkey: [unclosed\n---\n\nBody\n';
    const v3 = mount(badYaml);
    const idx3 = v3.state.field(previewIndexField);
    expect(idx3.frontmatter?.status).toBe('invalid');
    expect(idx3.blocks.filter((b) => b.kind === 'horizontalRule')).toHaveLength(0);
    v3.destroy();

    // 4. Unfinished YAML while typing stays raw
    const unfinished = '---\ntitle: Work in progress';
    const v4 = mount(unfinished);
    const idx4 = v4.state.field(previewIndexField);
    expect(idx4.frontmatter?.status).toBe('unfinished');
    expect(idx4.blocks.filter((b) => b.kind === 'horizontalRule')).toHaveLength(0);
    v4.destroy();

    // 5. Genuine lone opening horizontal rule is NOT treated as YAML
    const loneHr = '---\n\nJust a paragraph\n';
    const v5 = mount(loneHr);
    const idx5 = v5.state.field(previewIndexField);
    expect(idx5.frontmatter).toBeUndefined();
    expect(idx5.blocks.map((b) => b.kind)).toEqual(['horizontalRule']);
    v5.destroy();

    // 6. Fence-like text inside YAML must not derail Markdown parsing after bodyStart
    const fenceInYaml = [
      '---',
      'snippet: |',
      '  ```',
      '  not a real markdown fence',
      '---',
      '',
      '> [!tip] After YAML',
      '> Body text',
      '',
      '---',
      '',
    ].join('\n');
    const v6 = mount(fenceInYaml);
    const idx6 = v6.state.field(previewIndexField);
    expect(idx6.frontmatter?.status).toBe('valid');
    expect(idx6.blocks.map((b) => b.kind)).toEqual(['frontmatter', 'callout', 'horizontalRule']);
  });

  it('skips code blocks, YAML, HTML comments, and Obsidian comments in all passes including ^block-id', () => {
    const doc = [
      '---',
      'note: value ^in-yaml',
      '---',
      '',
      '```ts',
      'const a = 1; // ^in-code',
      '```',
      '',
      '<!-- comment ^in-html -->',
      '',
      '%% obsidian comment ^in-obs %%',
      '',
      'Real paragraph ^real-id',
      '',
    ].join('\n');

    const v = mount(doc);
    const markers = [...v.contentDOM.querySelectorAll('.cm-block-id-marker')].map((el) => el.textContent?.trim());
    expect(markers).toEqual(['^real-id']);
  });

  it('distinguishes Setext headings from genuine HorizontalRule nodes', () => {
    const doc = [
      'Setext H2',
      '---',
      '',
      'Setext H1',
      '===',
      '',
      '---',
      '',
      '* * *',
      '',
    ].join('\n');

    const v = mount(doc);
    const index = v.state.field(previewIndexField);
    const rules = index.blocks.filter((b) => b.kind === 'horizontalRule');
    expect(rules).toHaveLength(2);
    expect(doc.slice(rules[0]!.from, rules[0]!.to)).toBe('---');
    expect(doc.slice(rules[1]!.from, rules[1]!.to)).toBe('* * *');
  });

  it('treats leading --- as a horizontal rule (not YAML) in Thoughts slice mode, preserving tables beneath it', () => {
    const sliceDoc = [
      '---',
      '',
      '| Track | Rating |',
      '| --- | --- |',
      '| Gearbox | 10 |',
      '',
      '---',
      '',
    ].join('\n');

    const v = mount(sliceDoc, { documentMode: 'slice' });
    const index = v.state.field(previewIndexField);
    expect(index.frontmatter).toBeUndefined();
    expect(index.blocks.map((b) => b.kind)).toEqual(['horizontalRule', 'table', 'horizontalRule']);
    expect(index.tables).toHaveLength(1);
    expect(v.dom.querySelector('[data-testid="live-table"]')).not.toBeNull();
  });

  it('cleanly removes previewIndexField when switching to Source mode without losing text or selection', () => {
    const compartment = new Compartment();
    const doc = 'Intro\n\n> [!note]\n\n---\n';
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 9 },
        extensions: [noteMarkdown, compartment.of(createLivePreview())],
      }),
    });
    expect(view.state.field(previewIndexField, false)).toBeDefined();

    view.dispatch({ effects: compartment.reconfigure([]) });
    expect(view.state.field(previewIndexField, false)).toBeUndefined();
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.state.selection.main.head).toBe(9);
  });

  function collectDecorationSpans(decos: { iter: () => { value: unknown; from: number; to: number; next: () => void } }) {
    const spans: { from: number; to: number }[] = [];
    for (let cursor = decos.iter(); cursor.value; cursor.next()) {
      spans.push({ from: cursor.from, to: cursor.to });
    }
    return spans;
  }

  function assertIndexMatchesFullBuild(current: PreviewIndex, state: EditorState) {
    const fresh = buildPreviewIndex(state);
    expect(current.frontmatter).toEqual(fresh.frontmatter);
    expect(current.blocks).toEqual(fresh.blocks);
    expect(current.tables).toEqual(fresh.tables);
    expect(current.excludedRanges).toEqual(fresh.excludedRanges);
    expect([...current.linkReferences].sort()).toEqual([...fresh.linkReferences].sort());
    expect([...current.linkReferenceUrls.entries()].sort()).toEqual([...fresh.linkReferenceUrls.entries()].sort());
    expect([...current.footnoteDefinitions.entries()]).toEqual([...fresh.footnoteDefinitions.entries()]);
  }

  it('incrementally indexes docChanged=false async Lezer tree growth with bounded lastDirtyWindow and matches full index', () => {
    const sections: string[] = [
      '---',
      'title: Async Growth Fixture',
      'tags:',
      '  - perf',
      '---',
      '',
      '> [!note] Top Callout',
      '> Stays mounted while suffix parses.',
      '',
      '| Top | Val |',
      '| --- | --- |',
      '| A | 1 |',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '',
      'Footnote ref[^late] and [late ref][late-ref].',
      '',
    ];

    // Pad past CM6 initial lazy parse prefix (~10-20KB) with varied crossing structures.
    for (let i = 1; i <= 140; i += 1) {
      sections.push(`## Section ${i}`);
      sections.push('');
      sections.push(`Paragraph ${i} with **bold**, *italic*, and filler text to push past the viewport parse frontier.`);
      sections.push('');
      if (i % 5 === 0) {
        sections.push(`> [!tip] Callout ${i}`);
        sections.push(`> Line 1 of callout ${i}`);
        sections.push('> | Nested | Table |');
        sections.push('> | --- | --- |');
        sections.push(`> | InCallout | ${i} |`);
        sections.push('');
      }
      if (i % 7 === 0) {
        sections.push('```mermaid');
        sections.push('graph LR');
        sections.push(`  N${i} --> M${i}`);
        sections.push('```');
        sections.push('');
      }
      if (i % 9 === 0) {
        sections.push('```ts');
        sections.push(`export const item_${i} = ${i};`);
        sections.push('```');
        sections.push('');
      }
      if (i % 11 === 0) {
        sections.push('<!--');
        sections.push(`HTML comment ${i}`);
        sections.push('| Commented | Table |');
        sections.push('| --- | --- |');
        sections.push(`| Ignored | ${i} |`);
        sections.push('-->');
        sections.push('');
      }
      if (i % 13 === 0) {
        sections.push('| Metric | Value |');
        sections.push('| --- | ---: |');
        sections.push(`| Row ${i} | ${i * 10} |`);
        sections.push('');
      }
      if (i % 17 === 0) {
        sections.push('---');
        sections.push('');
        sections.push(`![[diagram-${i}.svg|200]]`);
        sections.push('');
      }
    }
    sections.push('[^late]: Late footnote definition near document end.');
    sections.push('');
    sections.push('[late-ref]: https://example.com/late');
    sections.push('');

    const doc = sections.join('\n');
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
            resolveAsset: (target) => ({ kind: 'image', path: `_attachments/${target}` }),
          }),
        ],
      }),
    });

    const initialTreeLen = syntaxTree(view.state).length;
    expect(initialTreeLen).toBeLessThan(doc.length);
    const initialIndex = view.state.field(previewIndexField);
    expect(initialIndex.rebuilds).toBe(1);

    // Capture top-of-doc DOM widgets to prove downstream fields do NOT rebuild untouched prefix decorations.
    const topCalloutEl = view.dom.querySelector('[data-testid="live-callout"]');
    const topTableEl = view.dom.querySelector('[data-testid="live-table"]');
    expect(topCalloutEl).not.toBeNull();
    expect(topTableEl).not.toBeNull();

    // Advance Lezer parse in staggered chunks simulating async WebKit tree growth across crossing structures.
    let cursor = initialTreeLen;
    let growthSteps = 0;
    while (cursor < doc.length) {
      const nextTarget = Math.min(doc.length, cursor + 4321);
      const prevUpdates = view.state.field(previewIndexField).incrementalUpdates;
      const prevIndexedTo = view.state.field(previewIndexField).indexedTreeTo;
      expect(forceParsing(view, nextTarget, 5000)).toBe(true);
      const curTreeLen = syntaxTree(view.state).length;
      const curIndex = view.state.field(previewIndexField);

      if (curTreeLen > prevIndexedTo) {
        growthSteps += 1;
        expect(curIndex.rebuilds).toBe(1);
        expect(curIndex.incrementalUpdates).toBe(prevUpdates + 1);
        expect(curIndex.lastDirtyWindow).not.toBeNull();
        expect(curIndex.lastDirtyWindow!.from).toBeGreaterThan(0);
        expect(curIndex.lastDirtyWindow!.to).toBeLessThanOrEqual(doc.length);
        assertIndexMatchesFullBuild(curIndex, view.state);
      }
      cursor = Math.max(nextTarget, curTreeLen);
    }

    expect(growthSteps).toBeGreaterThanOrEqual(3);
    const finalIndex = view.state.field(previewIndexField);
    expect(finalIndex.rebuilds).toBe(1);
    expect(finalIndex.indexedTreeTo).toBe(doc.length);
    expect(finalIndex.linkReferences.has('late-ref')).toBe(true);
    expect(finalIndex.linkReferenceUrls.get('late-ref')).toBe('https://example.com/late');
    expect(finalIndex.footnoteDefinitions.get('late')).toBe(1);
    assertIndexMatchesFullBuild(finalIndex, view.state);

    // Downstream untouched widgets at top of document were never remounted during async tree growth.
    expect(view.dom.querySelector('[data-testid="live-callout"]')).toBe(topCalloutEl);
    expect(view.dom.querySelector('[data-testid="live-table"]')).toBe(topTableEl);

    // Downstream richBlockField and tablePreviewField decorations match a fresh fully-parsed EditorView.
    const freshHost = document.createElement('div');
    document.body.appendChild(freshHost);
    const freshView = new EditorView({
      parent: freshHost,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview({
            resolveAsset: (target) => ({ kind: 'image', path: `_attachments/${target}` }),
          }),
        ],
      }),
    });
    try {
      expect(forceParsing(freshView, doc.length, 5000)).toBe(true);
      expect(collectDecorationSpans(view.state.field(richBlockField).decorations)).toEqual(
        collectDecorationSpans(freshView.state.field(richBlockField).decorations),
      );
      expect(collectDecorationSpans(view.state.field(tablePreviewField).decorations)).toEqual(
        collectDecorationSpans(freshView.state.field(tablePreviewField).decorations),
      );
    } finally {
      freshView.destroy();
      freshHost.remove();
    }
  });

  it('handles crossing callout, mermaid, HTML comment, Obsidian comment, and post-edit async catch-up accurately', () => {
    // Build a document with crossing blocks placed right around a mid-document frontier plus a `%%` inside code.
    const prefix = Array.from({ length: 240 }, (_, i) => `Paragraph line ${i + 1} padding content for lazy parse frontier.\n`).join('\n');
    const crossing = [
      '> [!warning] Crossing Callout',
      '> Line A before frontier',
      '> Line B after frontier',
      '> | Inside | Callout |',
      '> | --- | --- |',
      '> | No | Table |',
      '',
      '```mermaid',
      'graph TD',
      '  CrossingA --> CrossingB',
      '  CrossingB --> CrossingC',
      '```',
      '',
      '<!--',
      'HTML comment crossing boundary',
      '> [!note] Should stay ignored inside HTML comment',
      '-->',
      '',
      '%% obsidian comment',
      'across boundary %%',
      '',
      '```ts',
      'const literalPercent = "%% not an obsidian comment";',
      '```',
      '',
      '| After | Code |',
      '| --- | --- |',
      '| Real | Table |',
      '',
    ].join('\n');
    const suffix = Array.from({ length: 120 }, (_, i) => `Tail paragraph ${i + 1}.\n`).join('\n');
    const doc = `${prefix}\n${crossing}\n${suffix}`;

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

    const calloutMid = doc.indexOf('Line B after frontier');
    const mermaidMid = doc.indexOf('CrossingB --> CrossingC');
    const htmlMid = doc.indexOf('Should stay ignored');
    const codePctMid = doc.indexOf('literalPercent');
    expect(calloutMid).toBeGreaterThan(0);

    // Step through each crossing structure midpoint, then to the end.
    for (const stop of [calloutMid, mermaidMid, htmlMid, codePctMid, doc.length]) {
      if (syntaxTree(view.state).length < stop) {
        expect(forceParsing(view, stop, 5000)).toBe(true);
      }
      assertIndexMatchesFullBuild(view.state.field(previewIndexField), view.state);
    }

    const afterFullParse = view.state.field(previewIndexField);
    expect(afterFullParse.blocks.some((b) => b.kind === 'callout' && doc.slice(b.from, b.to).includes('Crossing Callout'))).toBe(true);
    expect(afterFullParse.blocks.some((b) => b.kind === 'mermaid' && b.source.includes('CrossingB --> CrossingC'))).toBe(true);
    // Table inside callout is NOT claimed; real table after code fence IS claimed!
    expect(afterFullParse.tables).toHaveLength(1);
    expect(afterFullParse.tables[0]!.headers).toEqual(['After', 'Code']);

    // Now simulate a localized mid-doc edit followed by async parse catch-up (docChanged=false).
    const rebuildsBeforeEdit = afterFullParse.rebuilds;
    const editPos = view.state.doc.line(10).to;
    view.dispatch({ changes: { from: editPos, to: editPos, insert: ' edited' }, selection: { anchor: editPos + 7 } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    const afterCatchUp = view.state.field(previewIndexField);
    expect(afterCatchUp.rebuilds).toBe(rebuildsBeforeEdit);
    assertIndexMatchesFullBuild(afterCatchUp, view.state);
  });

  it('maintains full-rebuild parity after character-by-character structural delimiter edits and async catch-up', () => {
    const lines: string[] = [
      '---',
      'title: Delimiter Parity',
      '---',
      '``',
      '',
      '%',
      '',
      '[late-ref] https://example.com/ref',
      '',
      '<!-',
      '',
    ];
    for (let i = 1; i <= 30; i += 1) {
      lines.push(`> [!note] Callout ${i}`);
      lines.push(`> Body ${i}`);
      lines.push('');
      for (let j = 0; j < 45; j += 1) {
        lines.push(`Filler line ${i}-${j} to exceed 1,500 lines.`);
      }
      lines.push('');
    }
    const doc = lines.join('\n');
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
    expect(view.state.field(previewIndexField).blocks.filter((b) => b.kind === 'callout')).toHaveLength(30);

    // 1. Type 3rd backtick onto `` -> forms ``` opening an unclosed fence across all 30 callouts.
    const fenceLine = view.state.doc.line(4);
    expect(fenceLine.text).toBe('``');
    view.dispatch({ changes: { from: fenceLine.to, to: fenceLine.to, insert: '`' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    const afterFenceOpen = view.state.field(previewIndexField);
    assertIndexMatchesFullBuild(afterFenceOpen, view.state);
    expect(afterFenceOpen.codeSpans).toHaveLength(1);
    expect(afterFenceOpen.blocks.filter((b) => b.kind === 'callout')).toHaveLength(0);

    // Delete that single backtick -> restores all 30 callouts.
    const fenceLineOpen = view.state.doc.line(4);
    view.dispatch({ changes: { from: fenceLineOpen.to - 1, to: fenceLineOpen.to, insert: '' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    const afterFenceClose = view.state.field(previewIndexField);
    assertIndexMatchesFullBuild(afterFenceClose, view.state);
    expect(afterFenceClose.codeSpans).toHaveLength(0);
    expect(afterFenceClose.blocks.filter((b) => b.kind === 'callout')).toHaveLength(30);

    // 2. Type 2nd `%` onto `%` -> forms unclosed Obsidian `%%` masking all 30 callouts.
    const pctLine = view.state.doc.line(6);
    expect(pctLine.text).toBe('%');
    view.dispatch({ changes: { from: pctLine.to, to: pctLine.to, insert: '%' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    const afterPctOpen = view.state.field(previewIndexField);
    assertIndexMatchesFullBuild(afterPctOpen, view.state);
    expect(afterPctOpen.obsidianCommentSpans).toHaveLength(1);
    expect(afterPctOpen.blocks.filter((b) => b.kind === 'callout')).toHaveLength(0);

    // Delete that `%` -> restores all 30 callouts.
    const pctLineOpen = view.state.doc.line(6);
    view.dispatch({ changes: { from: pctLineOpen.to - 1, to: pctLineOpen.to, insert: '' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    assertIndexMatchesFullBuild(view.state.field(previewIndexField), view.state);

    // 3. Type `:` onto `[late-ref] https://example.com/ref` -> registers link reference.
    const refLine = view.state.doc.line(8);
    const refBracket = refLine.from + refLine.text.indexOf(']') + 1;
    view.dispatch({ changes: { from: refBracket, to: refBracket, insert: ':' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    const afterRef = view.state.field(previewIndexField);
    assertIndexMatchesFullBuild(afterRef, view.state);
    expect(afterRef.linkReferences.has('late-ref')).toBe(true);

    // 4. Type `-` onto `<!-` -> opens unclosed HTML comment.
    const htmlLine = view.state.doc.line(10);
    expect(htmlLine.text).toBe('<!-');
    view.dispatch({ changes: { from: htmlLine.to, to: htmlLine.to, insert: '-' } });
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    assertIndexMatchesFullBuild(view.state.field(previewIndexField), view.state);
  });

  it('avoids full-doc flattening on post-edit async tree growth and stays linear with an EOF Obsidian comment', () => {
    const lines: string[] = [
      '---',
      'title: Post-Edit Growth & EOF Comment',
      '---',
      '',
      'Editable top paragraph.',
      '',
    ];
    for (let i = 1; i <= 260; i += 1) {
      lines.push(`## Section ${i}`);
      lines.push('');
      lines.push(`Paragraph ${i} with **bold** and filler text to push past lazy parse frontiers.`);
      lines.push('');
      if (i % 6 === 0) {
        lines.push('| Col A | Col B |');
        lines.push('| --- | --- |');
        lines.push(`| Row ${i} | ${i * 2} |`);
        lines.push('');
      }
      if (i % 8 === 0) {
        lines.push(`> [!note] Callout ${i}`);
        lines.push(`> Body ${i}`);
        lines.push('');
      }
    }
    lines.push('%% footer comment near EOF %%');
    lines.push('');

    const doc = lines.join('\n');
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

    const initialLen = syntaxTree(view.state).length;
    expect(initialLen).toBeLessThan(doc.length);

    const origToString = Object.getOwnPropertyDescriptor(Text.prototype, 'toString')?.value as (this: Text) => string;
    const origLine = Object.getOwnPropertyDescriptor(Text.prototype, 'line')?.value as (this: Text, n: number) => ReturnType<Text['line']>;
    let fullDocFlattens = 0;
    let lineCalls = 0;
    const toStringSpy = vi.spyOn(Text.prototype, 'toString').mockImplementation(function (this: Text) {
      if (this.length > 256) fullDocFlattens += 1;
      return origToString.call(this);
    });
    const lineSpy = vi.spyOn(Text.prototype, 'line').mockImplementation(function (this: Text, n: number) {
      lineCalls += 1;
      return origLine.call(this, n);
    });

    try {
      // Edit line 5 BEFORE async growth completes (produces a new `Text` instance not in `tableCache`).
      const editLine = view.state.doc.line(5);
      view.dispatch({ changes: { from: editLine.to, to: editLine.to, insert: '!' } });
      expect(fullDocFlattens).toBe(0);

      // Advance async Lezer parse across 15+ staggered chunks to EOF.
      lineCalls = 0;
      let cursor = syntaxTree(view.state).length;
      let chunks = 0;
      while (cursor < view.state.doc.length) {
        const nextTarget = Math.min(view.state.doc.length, cursor + 4096);
        expect(forceParsing(view, nextTarget, 5000)).toBe(true);
        chunks += 1;
        cursor = Math.max(nextTarget, syntaxTree(view.state).length);
      }

      expect(chunks).toBeGreaterThanOrEqual(5);
      // Zero full-doc Rope flattens across the edit AND all post-edit async growth chunks!
      expect(fullDocFlattens).toBe(0);
      // EOF Obsidian comment does not trigger quadratic O(N^2) line rescans across growth chunks.
      expect(lineCalls).toBeLessThan(view.state.doc.lines * 3);
      expect(view.state.field(previewIndexField).rebuilds).toBe(1);
    } finally {
      toStringSpy.mockRestore();
      lineSpy.mockRestore();
    }

    assertIndexMatchesFullBuild(view.state.field(previewIndexField), view.state);
  });

  it('preserves previously indexed non-table tail blocks when winTo extends past nextTo for a straddling table', () => {
    const lines: string[] = [];
    for (let i = 1; i <= 260; i += 1) {
      lines.push(`Filler paragraph ${i} padding past initial lazy Lezer parse frontier.`);
      lines.push('');
    }
    const tableHeaderLine = lines.length + 1;
    lines.push('| Metric | Value |');
    lines.push('| --- | --- |');
    lines.push('| Row 1 | 10 |');
    lines.push('| Row 2 | 20 |');
    lines.push('| Row 3 | 30 |');
    lines.push('');
    const tailCalloutLine = lines.length + 1;
    lines.push('> [!note] Tail Callout');
    lines.push('> Editable line');
    lines.push('');

    const doc = lines.join('\n');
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

    const tableMid = view.state.doc.line(tableHeaderLine + 2).from;
    expect(syntaxTree(view.state).length).toBeLessThan(tableMid);

    // Edit the tail callout past `indexedTreeTo` so `tryIncrementalUpdate` indexes it locally.
    const editLine = view.state.doc.line(tailCalloutLine + 1);
    view.dispatch({ changes: { from: editLine.to, to: editLine.to, insert: ' updated' } });
    expect(view.state.field(previewIndexField).blocks.some((b) => b.kind === 'callout')).toBe(true);

    // Advance Lezer parse into the middle of the table (before the tail callout).
    expect(forceParsing(view, tableMid, 5000)).toBe(true);
    // Tail callout after the table must remain intact until Lezer reaches it.
    expect(view.state.field(previewIndexField).blocks.some((b) => b.kind === 'callout')).toBe(true);

    // Finish full parse and assert exact parity with fresh full build.
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    assertIndexMatchesFullBuild(view.state.field(previewIndexField), view.state);
  });
});
