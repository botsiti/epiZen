/* @vitest-environment jsdom */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLivePreview, noteMarkdown, type LivePreviewLinkResolver } from './livePreview';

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

  it('renders both heading wikilink decorations and Mermaid preview cards in the same document', () => {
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

    const mermaidCard = view.dom.querySelector('.mermaid-card');
    expect(mermaidCard).not.toBeNull();
    const img = mermaidCard?.querySelector('img.mermaid-svg-img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('blob:epizen-test-mermaid');
  });
});
