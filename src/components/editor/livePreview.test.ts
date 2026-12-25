/* @vitest-environment jsdom */
import { EditorState } from '@codemirror/state';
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
