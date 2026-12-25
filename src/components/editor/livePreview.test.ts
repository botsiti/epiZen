/* @vitest-environment jsdom */
import { history, redo, undo } from '@codemirror/commands';
import { forceParsing } from '@codemirror/language';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLivePreview, livePreviewRefreshEffect, noteMarkdown, type LivePreviewLinkResolver } from './livePreview';

vi.mock('./mermaidLoader', () => ({
  isMermaidLanguage: (lang: string) => lang.trim().toLowerCase() === 'mermaid',
  peekCachedMermaidSvg: () => '<svg aria-label="Architecture diagram"><text>OK</text></svg>',
  renderMermaidDiagram: vi.fn(() => Promise.resolve({ svg: '<svg aria-label="Architecture diagram"><text>OK</text></svg>' })),
  createMermaidSvgBlobUrl: () => 'blob:epizen-test-mermaid',
  revokeMermaidSvgBlobUrl: vi.fn(),
  extractSvgLabel: () => 'Architecture diagram',
}));

describe('createLivePreview combined integration', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  it('renders heading wikilink decorations, Mermaid preview cards, and interactive GFM tables in the same document', () => {
    host = document.createElement('div');
    document.body.appendChild(host);

    const resolver: LivePreviewLinkResolver = (raw) => {
      if (raw === 'A#Intro') {
        return { noteExists: true, target: 'A', heading: 'Intro', missingHeading: false };
      }
      return undefined;
    };

    const doc = [
      'Cursor line outside decorations',
      '',
      'See [[A#Intro]] for context.',
      '',
      '| Feature | State |',
      '| --- | :---: |',
      '| **Tables** | `live` |',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
      '',
    ].join('\n');

    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview(resolver)],
      }),
    });

    const headingSep = view.dom.querySelector('.cm-note-link-sep');
    expect(headingSep).not.toBeNull();
    expect(headingSep?.textContent).toContain('›');

    const tableWrap = view.dom.querySelector('[data-testid="live-table"]');
    expect(tableWrap).not.toBeNull();
    expect(tableWrap?.querySelector('thead th')?.textContent).toBe('Feature');
    expect(tableWrap?.querySelector('tbody strong')?.textContent).toBe('Tables');
    expect(tableWrap?.querySelector('tbody code')?.textContent).toBe('live');

    const mermaidCard = view.dom.querySelector('.mermaid-card');
    expect(mermaidCard).not.toBeNull();
    const img = mermaidCard?.querySelector('img.mermaid-svg-img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('blob:epizen-test-mermaid');
  });
});

describe('livePreview table-escaped alias and empty alias handling', () => {
  it('hides destination and escaped table pipe without leaving a stray backslash, and falls back on empty alias', () => {
    const doc = 'Intro\n\n| Ref |\n| --- |\n| [[ADHD#Tips\\|Read tips]] |\n\n[[ADHD|]]\n';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview((dest) => ({
            noteExists: dest.startsWith('ADHD'),
            heading: dest.includes('#') ? dest.split('#')[1] : undefined,
            missingHeading: false,
            target: 'ADHD',
            isSameNote: false,
          })),
        ],
      }),
      parent: document.body,
    });
    const tableLink = view.dom.querySelector('[data-wikilink="ADHD#Tips"]');
    expect(tableLink).not.toBeNull();
    expect(tableLink?.textContent).toBe('Read tips');
    const emptyAliasLink = view.dom.querySelector('[data-wikilink="ADHD"]');
    expect(emptyAliasLink).not.toBeNull();
    expect(emptyAliasLink?.textContent).toBe('ADHD');
    view.destroy();
  });
});

describe('livePreview ^block-id links and external target revision refresh', () => {
  it('renders block links cleanly outside selection and refreshes missing -> valid on livePreviewRefreshEffect', () => {
    let blockExists = false;
    const doc = 'Intro\n\nSee [[ADHD#^para02]] and [[ADHD^para02|Keystone]]\n\nParagraph with marker ^local1\n';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          noteMarkdown,
          createLivePreview((dest) => {
            if (dest === 'ADHD#^para02' || dest === 'ADHD^para02') {
              return {
                noteExists: true,
                fragmentKind: 'block',
                target: 'ADHD',
                blockId: 'para02',
                missingBlock: !blockExists,
                blockExcerpt: blockExists ? 'find keystone habits' : undefined,
                isSameNote: false,
              };
            }
            return undefined;
          }),
        ],
      }),
      parent: document.body,
    });

    const missingEl = view.dom.querySelector('[data-wikilink="ADHD#^para02"]');
    expect(missingEl).not.toBeNull();
    expect(missingEl?.classList.contains('cm-note-link-missing-heading')).toBe(true);
    expect(view.dom.querySelector('[data-wikilink="ADHD^para02"]')?.textContent).toBe('Keystone');
    expect(view.dom.querySelector('.cm-block-id-marker')).not.toBeNull();

    // Target note gains ^para02 -> dispatch livePreviewRefreshEffect -> decoration clears missing class!
    blockExists = true;
    view.dispatch({ effects: livePreviewRefreshEffect.of(undefined) });
    const updatedEl = view.dom.querySelector('[data-wikilink="ADHD#^para02"]');
    expect(updatedEl?.classList.contains('cm-note-link-missing-heading')).toBe(false);
    view.destroy();
  });
});

describe('livePreview callout cards and horizontal rules (Images #3-#5 parity)', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  function mountEditor(doc: string, options?: { selection?: number; resolver?: LivePreviewLinkResolver; onDocChange?: () => void }) {
    host = document.createElement('div');
    document.body.appendChild(host);
    const mode = new Compartment();
    const listener = options?.onDocChange
      ? EditorView.updateListener.of((u) => { if (u.docChanged) options.onDocChange?.(); })
      : [];
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: options?.selection ?? 0 },
        extensions: [
          EditorState.allowMultipleSelections.of(true),
          history(),
          noteMarkdown,
          mode.of(createLivePreview(options?.resolver)),
          listener,
        ],
      }),
    });
    forceParsing(view, view.state.doc.length);
    return { view, mode };
  }

  it('renders > [!note] as a callout card and --- as a rule at rest, and reveals callout as a unit while neighbor HR stays drawn', () => {
    const doc = '> [!note]\n\n---\n';
    const onDocChange = vi.fn();
    const { view: v } = mountEditor(doc, { onDocChange });

    // Untouched initial caret at pos 0 still renders first-block callout & HR cleanly on open.
    const card = v.dom.querySelector<HTMLElement>('[data-testid="live-callout"]');
    expect(card).not.toBeNull();
    expect(card?.dataset.callout).toBe('note');
    expect(card?.querySelector('.callout-title')?.textContent).toBe('Note');
    expect(v.dom.querySelector('[data-testid="live-hr"]')).not.toBeNull();

    // Clicking the synthetic title maps caret to marker start (pos 2) and reveals raw `> [!note]` while HR stays drawn (Image #5).
    const titleEl = card!.querySelector<HTMLElement>('.callout-title')!;
    titleEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));

    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();
    expect(v.contentDOM.textContent).toContain('> [!note]');
    expect(v.state.selection.main.head).toBe(2);
    expect(v.dom.querySelector('[data-testid="live-hr"]')).not.toBeNull();

    // Document text stays byte-identical with zero dirty events on reveal.
    expect(v.state.doc.toString()).toBe(doc);
    expect(onDocChange).not.toHaveBeenCalled();

    // Clicking the HR reveals `---` while re-rendering the callout card cleanly!
    const hrEl = v.dom.querySelector<HTMLElement>('[data-testid="live-hr"]')!;
    hrEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(v.dom.querySelector('[data-testid="live-hr"]')).toBeNull();
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();
    expect(v.state.selection.main.head).toBe(doc.indexOf('---'));
    expect(onDocChange).not.toHaveBeenCalled();
  });

  it('supports boundary, reversed, and multi-range selection reveal and suppresses all descendant replacements while active', () => {
    const doc = [
      'Top line',
      '',
      '> [!warning] Custom **Title**',
      '> Body with **bold** and [[Target]] ^blk1',
      '',
      '---',
      '',
      'Bottom line',
    ].join('\n');
    const calloutStart = doc.indexOf('> [!warning]');
    const calloutEnd = doc.indexOf('\n\n---');
    const hrStart = doc.indexOf('---');

    const { view: v } = mountEditor(doc);
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();
    expect(v.dom.querySelector('[data-testid="live-callout"] .callout-title strong')?.textContent).toBe('Title');

    // First boundary reveals callout as a unit and suppresses descendant replacements/dimming.
    v.dispatch({ selection: { anchor: calloutStart } });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();
    expect(v.contentDOM.textContent).toContain('**bold**');
    expect(v.contentDOM.textContent).toContain('[[Target]]');
    expect(v.contentDOM.querySelector('.cm-block-id-marker')).toBeNull();

    // Last boundary also reveals callout.
    v.dispatch({ selection: { anchor: calloutEnd } });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();

    // Exit re-renders callout.
    v.dispatch({ selection: { anchor: doc.indexOf('Bottom line') } });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();

    // Reversed selection (anchor > head) intersecting callout reveals it.
    v.dispatch({ selection: { anchor: calloutEnd + 2, head: calloutStart + 4 } });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();

    // Multi-range selection activates both callout and HR simultaneously.
    v.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(calloutStart + 2),
        EditorSelection.cursor(hrStart + 1),
      ]),
    });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();
    expect(v.dom.querySelector('[data-testid="live-hr"]')).toBeNull();
  });

  it('renders nested callouts, wrapped titles, nested tables, lists, and code inside callout cards cleanly', () => {
    const doc = [
      'Intro',
      '',
      '> [!info] A very long wrapped callout title that spans multiple words cleanly',
      '> First paragraph with `code` and [[Note|Alias]].',
      '>',
      '> > [!tip] Inner Tip',
      '> > Nested body text',
      '>',
      '> | Col A | Col B |',
      '> | --- | --- |',
      '> | 1 | 2 |',
      '>',
      '> - [x] Done item',
      '> - Plain item',
      '',
    ].join('\n');

    const { view: v } = mountEditor(doc);
    const outer = v.dom.querySelector<HTMLElement>('[data-testid="live-callout"]');
    expect(outer).not.toBeNull();
    expect(outer?.dataset.callout).toBe('info');
    expect(outer?.querySelector('.callout-title')?.textContent).toContain('A very long wrapped callout title');
    // Nested callout rendered inside outer card (not competing CM widget).
    const nested = outer?.querySelector<HTMLElement>('[data-callout="tip"]');
    expect(nested).not.toBeNull();
    expect(nested?.querySelector('.callout-title')?.textContent).toBe('Inner Tip');
    // Nested table rendered as static card table (zero overlapping #98 live-table).
    expect(outer?.querySelector('table.cm-callout-table thead th')?.textContent).toBe('Col A');
    expect(v.dom.querySelector('[data-testid="live-table"]')).toBeNull();
    // Nested task item checkbox is disabled inside card.
    const cb = outer?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(cb?.checked).toBe(true);
    expect(cb?.disabled).toBe(true);
    // Wikilink alias rendered cleanly with data-wikilink attribute.
    const link = outer?.querySelector<HTMLElement>('[data-wikilink="Note"]');
    expect(link?.textContent).toBe('Alias');

    // Clicking body paragraph maps into the body (past title line).
    const bodyPara = outer!.querySelector<HTMLElement>('.cm-callout-body > p')!;
    bodyPara.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(v.state.selection.main.head).toBeGreaterThanOrEqual(doc.indexOf('First paragraph'));
  });

  it('renders spaced horizontal rules while leaving Setext headings intact', () => {
    const doc = [
      'Cursor',
      '',
      'Setext Heading',
      '---',
      '',
      '---',
      '',
      '***',
      '',
      '___',
      '',
      '- - -',
      '',
      '* * *',
      '',
      '_ _ _',
      '',
    ].join('\n');

    const { view: v } = mountEditor(doc);
    const hrs = v.dom.querySelectorAll('[data-testid="live-hr"]');
    expect(hrs).toHaveLength(6);
    expect(v.contentDOM.textContent).toContain('Setext Heading');
  });

  it('keeps composition DOM intact during IME and round-trips Source mode preserving text, selection, and undo', () => {
    const doc = 'Intro\n\n> [!note]\n> Text\n\n---\n';
    const { view: v, mode } = mountEditor(doc);
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();

    // Simulate IME composition lifecycle.
    v.contentDOM.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    v.dispatch({ changes: { from: 5, to: 5, insert: '!' } });
    // Card remains mapped and intact during active composition.
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();
    v.contentDOM.dispatchEvent(new Event('compositionend', { bubbles: true }));
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();

    // Switch to Source mode -> removes callout & HR widgets without losing text, selection, or undo history.
    v.dispatch({ selection: { anchor: 3 } });
    v.dispatch({ effects: mode.reconfigure([]) });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).toBeNull();
    expect(v.dom.querySelector('[data-testid="live-hr"]')).toBeNull();
    expect(v.state.selection.main.head).toBe(3);

    undo(v);
    expect(v.state.doc.toString()).toBe(doc);

    // Switch back to Live Preview -> callout & HR return cleanly.
    v.dispatch({ effects: mode.reconfigure(createLivePreview()) });
    expect(v.dom.querySelector('[data-testid="live-callout"]')).not.toBeNull();
    expect(v.dom.querySelector('[data-testid="live-hr"]')).not.toBeNull();
  });
});

describe('livePreview headings, quote rails, and list layout parity', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  function mount(doc: string) {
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
    forceParsing(view, view.state.doc.length);
    return view;
  }

  it('applies Reading-mode heading classes for ATX H1-H6 and collapses/reveals Setext underlines', () => {
    const doc = [
      'Cursor line',
      '',
      '# Heading 1',
      '## Heading 2',
      '### Heading 3',
      '#### Heading 4',
      '##### Heading 5',
      '###### Heading 6',
      '',
      'Setext One',
      '===',
      '',
      'Setext Two',
      '---',
      '',
    ].join('\n');

    const v = mount(doc);
    for (let level = 1; level <= 6; level += 1) {
      const headingEl = v.contentDOM.querySelector(`.cm-line.cm-lp-heading.cm-lp-h${level}`);
      expect(headingEl).not.toBeNull();
    }
    // Setext underlines are hidden cleanly when inactive.
    const hiddenUnderlines = v.contentDOM.querySelectorAll('.cm-line.cm-lp-setext-underline-hidden');
    expect(hiddenUnderlines).toHaveLength(2);
    expect(v.contentDOM.textContent).not.toContain('===');

    // Moving caret onto Setext heading reveals its underline cleanly.
    v.dispatch({ selection: { anchor: doc.indexOf('Setext Two') + 2 } });
    expect(v.contentDOM.querySelectorAll('.cm-line.cm-lp-setext-underline-hidden')).toHaveLength(1);
    expect(v.contentDOM.textContent).toContain('---');

    // Moving caret onto an ATX heading reveals its `#` marker.
    v.dispatch({ selection: { anchor: doc.indexOf('## Heading 2') + 4 } });
    expect(v.contentDOM.textContent).toContain('## Heading 2');
  });

  it('renders nested blockquote rails (> and >>) and reveals markers on caret entry', () => {
    const doc = [
      'Intro',
      '',
      '> Level one quote',
      '>> Level two quote',
      '>>> Level three quote',
      '',
    ].join('\n');

    const v = mount(doc);
    const quoteLines = [...v.contentDOM.querySelectorAll<HTMLElement>('.cm-line.cm-lp-quote')];
    expect(quoteLines).toHaveLength(3);
    expect(quoteLines.map((el) => el.dataset.quoteDepth)).toEqual(['1', '2', '3']);
    // Inactive quote hides raw `>` markers.
    expect(quoteLines[0]!.textContent).toBe('Level one quote');
    expect(quoteLines[1]!.textContent).toBe('Level two quote');

    // Caret on level-two quote reveals `>> ` while neighbors stay clean.
    v.dispatch({ selection: { anchor: doc.indexOf('Level two') } });
    const updatedQuotes = [...v.contentDOM.querySelectorAll<HTMLElement>('.cm-line.cm-lp-quote')];
    expect(updatedQuotes[0]!.textContent).toBe('Level one quote');
    expect(updatedQuotes[1]!.textContent).toContain('>> Level two quote');
  });

  it('renders unordered (-, *, +), ordered, and nested list items with hanging indents and preserves numbering', () => {
    const doc = [
      'Intro',
      '',
      '- Dash item',
      '  * Nested star item',
      '    + Deep plus item',
      '',
      '1. First ordered',
      '2. Second ordered',
      '   10) Nested tenth',
      '',
    ].join('\n');

    const v = mount(doc);
    const bullets = v.contentDOM.querySelectorAll('.cm-lp-bullet');
    expect(bullets).toHaveLength(3);
    const listLines = [...v.contentDOM.querySelectorAll<HTMLElement>('.cm-line.cm-lp-list-item')];
    expect(listLines).toHaveLength(6);
    expect(listLines.slice(0, 3).map((el) => el.dataset.listDepth)).toEqual(['1', '2', '3']);

    const orderedNums = [...v.contentDOM.querySelectorAll('.cm-lp-ol-num')].map((el) => el.textContent);
    expect(orderedNums).toEqual(['1.', '2.', '10)']);
    expect(listLines.slice(3).map((el) => el.dataset.listDepth)).toEqual(['1', '1', '2']);

    // Entering an unordered item reveals raw `- ` marker cleanly.
    v.dispatch({ selection: { anchor: doc.indexOf('Dash item') } });
    expect(v.contentDOM.textContent).toContain('- Dash item');
    expect(v.contentDOM.querySelectorAll('.cm-lp-bullet')).toHaveLength(2);
  });
});

describe('livePreview clickable live task checkboxes with undoable edits', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  function mountTasks(doc: string, options?: { readOnly?: boolean; nonEditable?: boolean; passive?: boolean }) {
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          history(),
          noteMarkdown,
          createLivePreview({ passive: options?.passive ?? false }),
          ...(options?.readOnly ? [EditorState.readOnly.of(true)] : []),
          ...(options?.nonEditable ? [EditorView.editable.of(false)] : []),
        ],
      }),
    });
    forceParsing(view, view.state.doc.length);
    return view;
  }

  it('toggles only the middle task character on click and Space, supports nested tasks, uppercase [X], and Cmd+Z/redo', () => {
    const doc = [
      'Intro',
      '',
      '- [ ] First task',
      '  * [X] Nested uppercase done',
      '    + [x] Deep lowercase done',
      '',
    ].join('\n');

    const v = mountTasks(doc);
    // Move selection to end of Intro so we verify selection stays mapped and does not jump into the list.
    v.dispatch({ selection: { anchor: 3 } });

    const boxes = [...v.dom.querySelectorAll<HTMLInputElement>('[data-testid="live-task-checkbox"]')];
    expect(boxes).toHaveLength(3);
    expect(boxes.map((b) => b.checked)).toEqual([false, true, true]);
    expect(boxes.every((b) => !b.disabled)).toBe(true);

    // Click first checkbox: `[ ]` -> `[x]`, preserving `- `, spacing, and selection!
    boxes[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(v.state.doc.toString()).toBe(doc.replace('- [ ] First task', '- [x] First task'));
    expect(v.state.selection.main.head).toBe(3);

    // Space key on nested uppercase `[X]` toggles ONLY middle char `X` -> ` `, preserving `  * `.
    const boxesAfterClick = [...v.dom.querySelectorAll<HTMLInputElement>('[data-testid="live-task-checkbox"]')];
    boxesAfterClick[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(v.state.doc.toString()).toBe(
      doc.replace('- [ ] First task', '- [x] First task').replace('  * [X] Nested uppercase done', '  * [ ] Nested uppercase done'),
    );

    // Undo restores uppercase `[X]` cleanly, then undo again restores `[ ]`, then redo reapplies `[x]`.
    undo(v);
    expect(v.state.doc.toString()).toBe(doc.replace('- [ ] First task', '- [x] First task'));
    undo(v);
    expect(v.state.doc.toString()).toBe(doc);
    redo(v);
    expect(v.state.doc.toString()).toBe(doc.replace('- [ ] First task', '- [x] First task'));

    // Cursor entry onto a task line reveals raw `- [x] First task` cleanly.
    v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('First task') } });
    expect(v.contentDOM.textContent).toContain('- [x] First task');
    expect(v.dom.querySelectorAll('[data-testid="live-task-checkbox"]')).toHaveLength(2);
  });

  it('disables task checkboxes and blocks mutations in read-only, non-editable, and passive hosts', () => {
    const doc = 'Intro\n\n- [ ] Locked task\n';

    for (const opts of [{ readOnly: true }, { nonEditable: true }, { passive: true }]) {
      const v = mountTasks(doc, opts);
      const cb = v.dom.querySelector<HTMLInputElement>('[data-testid="live-task-checkbox"]');
      expect(cb).not.toBeNull();
      expect(cb?.disabled).toBe(true);
      cb!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      cb!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      expect(v.state.doc.toString()).toBe(doc);
      v.destroy();
    }
  });
});

describe('livePreview fenced code surfaces, inline code pills, references, footnotes, and links', () => {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;

  afterEach(() => {
    view?.destroy();
    view = undefined;
    host?.remove();
    host = undefined;
  });

  function mount(doc: string, resolver?: LivePreviewLinkResolver) {
    host = document.createElement('div');
    document.body.appendChild(host);
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, createLivePreview(resolver)],
      }),
    });
    forceParsing(view, view.state.doc.length);
    return view;
  }

  it('renders generic fenced code cards hiding fences at rest and maps clicks to exact code line and column', () => {
    const doc = [
      'Intro',
      '',
      '```ts',
      'const alpha = 1;',
      'const beta = 2;',
      '```',
      '',
    ].join('\n');

    const v = mount(doc);
    const card = v.dom.querySelector<HTMLElement>('[data-testid="live-code-block"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toBe('const alpha = 1;\nconst beta = 2;');
    expect(card?.textContent).not.toContain('```');

    // Click on second code line maps caret directly into line 2 (`const beta = 2;`)!
    const lines = card!.querySelectorAll<HTMLElement>('.cm-code-line');
    expect(lines).toHaveLength(2);
    const betaLine = lines[1]!;
    const textNode = betaLine.firstChild as Text;
    // Simulate browser caretPositionFromPoint hitting column 6 (`beta`) on line 2.
    const origDesc = Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint');
    Object.defineProperty(document, 'caretPositionFromPoint', {
      configurable: true,
      value: () => ({ offsetNode: textNode, offset: 6, getClientRect: () => null }),
    });
    try {
      betaLine.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 20 }));
    } finally {
      if (origDesc) Object.defineProperty(document, 'caretPositionFromPoint', origDesc);
      else delete (document as Partial<Document>).caretPositionFromPoint;
    }

    const expectedPos = doc.indexOf('const beta = 2;') + 6;
    expect(v.state.selection.main.head).toBe(expectedPos);
    // Code block reveals raw fences when active.
    expect(v.dom.querySelector('[data-testid="live-code-block"]')).toBeNull();
    expect(v.contentDOM.textContent).toContain('```ts');
  });

  it('coexists cleanly with Mermaid cards, #98 tables (adjacent to and inside quotes), and #96 wikilinks in cells', () => {
    const doc = [
      'Intro',
      '',
      '> Plain quote above table',
      '',
      '| Topic | Reference |',
      '| --- | --- |',
      '| Focus | [[ADHD#^para02\\|Keystone]] |',
      '',
      '> [!note] Quoted table',
      '> | Inside | Callout |',
      '> | --- | --- |',
      '> | x | y |',
      '',
      '```mermaid',
      'graph LR',
      '  A --> B',
      '```',
      '',
      '```js',
      'console.log(42);',
      '```',
      '',
    ].join('\n');

    const resolver: LivePreviewLinkResolver = (raw) => {
      if (raw === 'ADHD#^para02') {
        return { noteExists: true, fragmentKind: 'block', target: 'ADHD', blockId: 'para02', missingBlock: true, isSameNote: false };
      }
      return undefined;
    };

    const v = mount(doc, resolver);
    expect(v.dom.querySelector('[data-testid="live-table"]')).not.toBeNull();
    expect(v.dom.querySelector('.mermaid-card')).not.toBeNull();
    expect(v.dom.querySelector('[data-testid="live-code-block"]')?.textContent).toBe('console.log(42);');
    expect(v.dom.querySelector('[data-testid="live-callout"] table.cm-callout-table')).not.toBeNull();

    // #96 wikilink inside #98 table cell displays alias, data-wikilink, and missing-heading class cleanly.
    const cellLink = v.dom.querySelector<HTMLElement>('[data-testid="live-table"] [data-wikilink="ADHD#^para02"]');
    expect(cellLink).not.toBeNull();
    expect(cellLink?.textContent).toBe('Keystone');
    expect(cellLink?.classList.contains('cm-note-link-missing-heading')).toBe(true);
  });

  it('renders inline code pills, footnotes, reference links, inline titles, autolinks, and highlights while preserving unknown brackets', () => {
    const doc = [
      'Intro',
      '',
      'Use `npm test` with ==key== and [Docs](https://example.com "Guide") and [Ref][r1] and <https://auto.example.com>[^fn1].',
      '',
      'Unknown [literal] and [broken][nope] and [^missing] stay intact.',
      '',
      '[r1]: https://ref.example.com',
      '[^fn1]: Footnote body',
      '',
    ].join('\n');

    const v = mount(doc);
    // Inline code pill class applied.
    const pill = v.contentDOM.querySelector('.cm-inline-code-pill');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toBe('npm test');

    // Highlight mark applied.
    expect(v.contentDOM.querySelector('mark.cm-note-highlight')?.textContent).toBe('key');

    // Footnote reference renders superscript ordinal `1`; unresolved `[^missing]` stays literal.
    const fnSup = v.contentDOM.querySelector<HTMLElement>('.cm-lp-footnote-ref');
    expect(fnSup).not.toBeNull();
    expect(fnSup?.textContent).toBe('1');
    expect(fnSup?.dataset.footnoteId).toBe('fn1');

    const text = v.contentDOM.textContent ?? '';
    expect(text).toContain('Use npm test with key and Docs and Ref and https://auto.example.com1.');
    expect(text).not.toContain('"Guide"');
    expect(text).not.toContain('<https://auto.example.com>');
    expect(text).toContain('Unknown [literal] and [broken][nope] and [^missing] stay intact.');
  });
});
