import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteMarkdown } from '../NoteMarkdown';
import { MermaidBlock } from './MermaidBlock';
import {
  MERMAID_CONFIG,
  isMermaidLanguage,
  isMermaidMindmap,
  renderMermaidDiagram,
  resetMermaidLoaderForTest,
  type MermaidRuntime,
} from './mermaidLoader';
import { livePreview, noteMarkdown } from './livePreview';

afterEach(() => {
  cleanup();
  resetMermaidLoaderForTest();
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

describe('mermaidLoader configuration & lazy loading', () => {
  it('enforces securityLevel strict, epiZen dark theme, and tidy-tree mindmaps', async () => {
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
    expect(MERMAID_CONFIG.mindmap.layoutAlgorithm).toBe('tidy-tree');
    expect(MERMAID_CONFIG.themeVariables.background).toBe('#121416');
    expect(MERMAID_CONFIG.themeVariables.primaryBorderColor).toBe('#8fbcaa');
    expect(renderFn).toHaveBeenCalledWith(expect.stringMatching(/^epizen-mermaid-/), mindmapSrc);
    expect(out.svg).toContain('mock-svg');
  });
});

describe('MermaidBlock component', () => {
  it('renders SVG lazily and supports Zoom modal + Copy source controls', async () => {
    const { runtime } = createMockRuntime('<svg role="img" aria-label="Flowchart"><rect width="10" height="10" /></svg>');
    const loader = vi.fn().mockResolvedValue(runtime);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const source = 'flowchart TD\n  A[Idea] --> B[Note]';
    render(<MermaidBlock source={source} loader={loader} />);

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Flowchart' })).toBeInTheDocument();
    });

    // Copy source
    fireEvent.click(screen.getByRole('button', { name: 'Copy Mermaid source' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(source);
    });

    // Expand modal & zoom
    fireEvent.click(screen.getByRole('button', { name: 'Expand diagram' }));
    expect(screen.getByRole('dialog', { name: 'Expanded Mermaid diagram' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('100%');

    // Close via Escape
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Expanded Mermaid diagram' })).not.toBeInTheDocument();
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

  it('preserves standard fenced ```mermaid Markdown round-trip in CodeMirror livePreview', () => {
    const doc = '# Map\n\n```mermaid\nmindmap\n  root((Topic))\n    Branch\n```\n\nAfter.\n';
    const state = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions: [noteMarkdown, livePreview],
    });
    expect(state.doc.toString()).toBe(doc);
  });
});
