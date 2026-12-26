import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteMarkdown } from '../NoteMarkdown';
import { MermaidBlock } from './MermaidBlock';
import {
  MERMAID_CONFIG,
  isMermaidLanguage,
  isMermaidMindmap,
  renderMermaidDiagram,
  resetMermaidLoaderForTest,
  sanitizeMermaidSvg,
  stripMermaidDirectives,
  type MermaidRuntime,
} from './mermaidLoader';
import { livePreview, noteMarkdown } from './livePreview';

afterEach(() => {
  cleanup();
  resetMermaidLoaderForTest();
  vi.restoreAllMocks();
});

function createMockRuntime(svg = '<svg data-testid="mock-svg"><g>Diagram</g></svg>'): {
  runtime: MermaidRuntime;
  initialize: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
} {
  const initialize = vi.fn();
  const renderFn = vi.fn().mockResolvedValue({ svg });
  return {
    runtime: { initialize, render: renderFn },
    initialize,
    render: renderFn,
  };
}

describe('mermaidLoader configuration, sanitization & caching', () => {
  it('enforces securityLevel strict, htmlLabels false, bounds, epiZen dark theme, and tidy-tree mindmaps', async () => {
    const { runtime, initialize, render: renderFn } = createMockRuntime();
    const loader = vi.fn().mockResolvedValue(runtime);

    const mindmapSrc = 'mindmap\n  root((epiZen))\n    Markdown\n    Mermaid';
    expect(isMermaidLanguage('mermaid')).toBe(true);
    expect(isMermaidLanguage('MERMAID ')).toBe(true);
    expect(isMermaidLanguage('ts')).toBe(false);
    expect(isMermaidMindmap(mindmapSrc)).toBe(true);
    expect(isMermaidMindmap('flowchart LR\n  A --> B')).toBe(false);

    const out = await renderMermaidDiagram(mindmapSrc, loader);
    expect(loader).toHaveBeenCalledOnce();
    expect(initialize).toHaveBeenCalledWith(MERMAID_CONFIG);
    expect(MERMAID_CONFIG.securityLevel).toBe('strict');
    expect(MERMAID_CONFIG.flowchart.htmlLabels).toBe(false);
    expect(MERMAID_CONFIG.maxTextSize).toBe(20_000);
    expect(MERMAID_CONFIG.maxEdges).toBe(250);
    expect(MERMAID_CONFIG.mindmap.layoutAlgorithm).toBe('tidy-tree');
    expect(MERMAID_CONFIG.themeVariables.background).toBe('#121416');
    expect(MERMAID_CONFIG.themeVariables.primaryBorderColor).toBe('#8fbcaa');
    expect(renderFn).toHaveBeenCalledWith(expect.stringMatching(/^epizen-mermaid-/), mindmapSrc);
    expect(out.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out.svg).toContain('mock-svg');
  });

  it('strips %%{init:...}%% themeCSS directives before calling runtime.render', async () => {
    const { runtime, render: renderFn } = createMockRuntime('<svg><rect width="8" height="8"/></svg>');
    const loader = vi.fn().mockResolvedValue(runtime);
    const malicious = '%%{init: {"themeCSS": "body{display:none}"}}%%\nflowchart TD\n  A --> B';

    expect(stripMermaidDirectives(malicious)).toBe('flowchart TD\n  A --> B');
    await renderMermaidDiagram(malicious, loader);
    expect(renderFn).toHaveBeenCalledWith(expect.any(String), 'flowchart TD\n  A --> B');
  });

  it('sanitizes script, foreignObject, style, event handlers, javascript: and external hrefs', async () => {
    const dirty = [
      '<svg onload="alert(1)" aria-label="Safe">',
      '<style>body { display: none !important; }</style>',
      '<script>alert(2)</script>',
      '<foreignObject><div>html injection</div></foreignObject>',
      '<a href="javascript:alert(3)"><rect width="5" height="5" onclick="evil()"/></a>',
      '<use href="https://evil.example/sprite.svg#x" xlink:href="https://evil.example/sprite.svg#y"/>',
      '<animate attributeName="x" from="0" to="10"/>',
      '<rect width="10" height="10"/>',
      '</svg>',
    ].join('');

    const clean = await sanitizeMermaidSvg(dirty);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<foreignObject/i);
    expect(clean).not.toMatch(/<style/i);
    expect(clean).not.toMatch(/<animate/i);
    expect(clean).not.toMatch(/onload=/i);
    expect(clean).not.toMatch(/onclick=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/https:\/\/evil\.example/i);
    expect(clean).toContain('<rect');
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('hits bounded LRU cache and removes offscreen Mermaid temp containers in finally', async () => {
    const renderFn = vi.fn().mockImplementation((id: string) => {
      const temp = document.createElement('div');
      temp.id = `d${id}`;
      document.body.appendChild(temp);
      return Promise.resolve({ svg: '<svg><rect width="12" height="12"/></svg>' });
    });
    const runtime: MermaidRuntime = { initialize: vi.fn(), render: renderFn };
    const loader = vi.fn().mockResolvedValue(runtime);

    const first = await renderMermaidDiagram('graph TD\n  A --> B', loader);
    const second = await renderMermaidDiagram('  graph TD\n  A --> B  ', loader);
    expect(renderFn).toHaveBeenCalledTimes(1);
    expect(second.svg).toBe(first.svg);
    expect(document.querySelector('[id^="depizen-mermaid-"]')).toBeNull();
  });
});

describe('MermaidBlock component', () => {
  it('renders sanitized SVG as an <img> Blob URL, revokes on unmount, and supports Zoom modal + Copy source + focus restore', async () => {
    const { runtime } = createMockRuntime('<svg role="img" aria-label="Flowchart"><rect width="10" height="10" /></svg>');
    const loader = vi.fn().mockResolvedValue(runtime);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');

    const source = 'flowchart TD\n  A[Idea] --> B[Note]';
    const { container, unmount } = render(<MermaidBlock source={source} loader={loader} />);

    const img = await screen.findByRole('img', { name: 'Flowchart' });
    expect(img.tagName).toBe('IMG');
    expect(img.getAttribute('src')).toMatch(/^blob:/);
    // Raw inline <svg> must never be injected into host WebView DOM.
    expect(container.querySelector('svg')).toBeNull();

    // Copy source
    fireEvent.click(screen.getByRole('button', { name: 'Copy Mermaid source' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(source);
    });

    // Expand modal & zoom
    const expandBtn = screen.getByRole('button', { name: 'Expand diagram' });
    expandBtn.focus();
    fireEvent.click(expandBtn);
    expect(screen.getByRole('dialog', { name: 'Expanded Mermaid diagram' })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close diagram' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('100%');

    // Close via Escape restores focus
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Expanded Mermaid diagram' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(expandBtn);

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith(expect.stringMatching(/^blob:/));
  });

  it('clears pending copy timer cleanly on unmount', async () => {
    const { runtime } = createMockRuntime('<svg aria-label="Mini"><rect width="4" height="4" /></svg>');
    const loader = vi.fn().mockResolvedValue(runtime);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');

    const { unmount } = render(<MermaidBlock source="graph LR\n  X --> Y" loader={loader} />);
    await screen.findByRole('img', { name: 'Mini' });
    fireEvent.click(screen.getByRole('button', { name: 'Copy Mermaid source' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy Mermaid source' })).toHaveTextContent('Copied'));

    unmount();
    expect(clearSpy).toHaveBeenCalled();
  });

  it('shows a quiet inline error and raw source on invalid Mermaid syntax without crashing', async () => {
    const runtime: MermaidRuntime = {
      initialize: vi.fn(),
      render: vi.fn().mockRejectedValue(new Error('Parse error on line 2')),
    };
    const badSource = 'flowchart LR\n  A ---> ???';
    render(<MermaidBlock source={badSource} loader={() => Promise.resolve(runtime)} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Mermaid syntax error:');
    expect(alert).toHaveTextContent('Parse error on line 2');
    expect(screen.getByText(/A ---> \?\?\?/)).toBeInTheDocument();
  });
});

describe('NoteMarkdown & livePreview plain-Markdown integration', () => {
  it('mounts MermaidBlock for fenced ```mermaid blocks and leaves other code blocks untouched', () => {
    const body = [
      '# Architecture',
      '',
      '```mermaid',
      'graph LR',
      '  A --> B',
      '```',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    const { container } = render(
      <NoteMarkdown path="Arch.md" body={body} files={[]} onOpenLink={vi.fn()} />,
    );
    expect(container.querySelector('.mermaid-card')).not.toBeNull();
    expect(screen.getByText('const x = 1;')).toBeInTheDocument();
  });

  it('preserves standard fenced ```mermaid Markdown round-trip and reuses widget DOM when typing above it', async () => {
    // Prime cache so livePreview mounts immediately without invoking real mermaid runtime.
    const { runtime } = createMockRuntime('<svg aria-label="CachedMap"><rect width="6" height="6"/></svg>');
    await renderMermaidDiagram('mindmap\n  root((Topic))\n    Branch', () => Promise.resolve(runtime));

    const host = document.createElement('div');
    document.body.appendChild(host);
    const doc = '# Map\n\n```mermaid\nmindmap\n  root((Topic))\n    Branch\n```\n\nAfter.\n';
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [noteMarkdown, livePreview],
      }),
    });

    const cardBefore = host.querySelector('.mermaid-card');
    expect(cardBefore).not.toBeNull();
    expect(cardBefore?.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
    expect(cardBefore?.querySelector('svg')).toBeNull();

    // Typing above the Mermaid block shifts codeFrom but must keep the exact same DOM node.
    view.dispatch({ changes: { from: 0, insert: 'Intro\n' }, selection: { anchor: 0 } });
    const cardAfter = host.querySelector('.mermaid-card');
    expect(cardAfter).toBe(cardBefore);

    view.destroy();
    host.remove();
  });
});
