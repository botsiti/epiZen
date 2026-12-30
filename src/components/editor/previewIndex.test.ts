/* @vitest-environment jsdom */
import { forceParsing } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLivePreview, noteMarkdown, previewIndexField } from './livePreview';
import type { LivePreviewConfig } from './previewIndex';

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

  it('keeps callout markers, table content and offsets equivalent to fresh parsing after a mid-note insertion', () => {
    const doc = '# Notes\n\n' + Array.from({ length: 18 }, (_, i) => [
      'Observation ' + i,
      '',
      '> [!example]+ Trial ' + i,
      '> Recheck **details**',
      '',
      '| Sample | Score |',
      '| :--- | ---: |',
      '| x | ' + i + ' |',
      '',
    ].join('\n')).join('\n');
    const v = mount(doc);
    const pos = doc.indexOf('Observation 8') + 'Observation 8'.length;
    const insert = '\nOne more line.';
    v.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
    const updated = v.state.field(previewIndexField);
    expect(updated.incrementalUpdates).toBe(1);
    const freshState = EditorState.create({ doc: v.state.doc, extensions: [noteMarkdown, createLivePreview()] });
    const fresh = freshState.field(previewIndexField);
    expect(updated.tables).toHaveLength(18);
    expect(updated.tables).toEqual(fresh.tables);
    expect(updated.blocks).toEqual(fresh.blocks);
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
});
