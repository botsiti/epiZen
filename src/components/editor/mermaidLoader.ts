export interface MermaidRuntime {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

export type MermaidLoader = () => Promise<MermaidRuntime>;

export const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict' as const,
  suppressErrorRendering: true,
  theme: 'base' as const,
  darkMode: true,
  fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif",
  themeVariables: {
    darkMode: true,
    background: '#121416',
    mainBkg: '#171a1d',
    primaryColor: '#1c2422',
    primaryTextColor: '#e7e5e0',
    primaryBorderColor: '#8fbcaa',
    secondaryColor: '#171a1d',
    secondaryTextColor: '#e7e5e0',
    secondaryBorderColor: '#23272b',
    tertiaryColor: '#121416',
    tertiaryTextColor: '#a6aca9',
    tertiaryBorderColor: '#23272b',
    lineColor: '#8fbcaa',
    textColor: '#e7e5e0',
    edgeLabelBackground: '#171a1d',
    clusterBkg: '#171a1d',
    clusterBorder: '#23272b',
    nodeBorder: '#8fbcaa',
    actorBkg: '#171a1d',
    actorBorder: '#8fbcaa',
    actorTextColor: '#e7e5e0',
    actorLineColor: '#23272b',
    signalColor: '#e7e5e0',
    signalTextColor: '#e7e5e0',
    labelBoxBkgColor: '#171a1d',
    labelBoxBorderColor: '#23272b',
    labelTextColor: '#e7e5e0',
    noteBkgColor: '#1c2422',
    noteBorderColor: '#8fbcaa',
    noteTextColor: '#e7e5e0',
  },
  mindmap: {
    useMaxWidth: true,
    padding: 16,
    layoutAlgorithm: 'tidy-tree' as const,
  },
  flowchart: {
    useMaxWidth: true,
  },
  sequence: {
    useMaxWidth: true,
  },
} as const;

let cachedPromise: Promise<MermaidRuntime> | undefined;
let renderSeq = 0;

/**
 * Dynamically imports `mermaid` only when a note actually renders a Mermaid block.
 * Keeps `mermaid` out of the initial startup entry bundle.
 */
async function defaultLoadMermaid(): Promise<MermaidRuntime> {
  const mod = await import('mermaid');
  const runtime = (mod.default ?? mod) as unknown as MermaidRuntime;
  runtime.initialize(MERMAID_CONFIG);
  return runtime;
}

export function loadMermaid(loader?: MermaidLoader): Promise<MermaidRuntime> {
  if (loader) {
    return loader().then((runtime) => {
      runtime.initialize(MERMAID_CONFIG);
      return runtime;
    });
  }
  if (!cachedPromise) {
    cachedPromise = defaultLoadMermaid().catch((err: unknown) => {
      cachedPromise = undefined;
      throw err;
    });
  }
  return cachedPromise;
}

export function isMermaidLanguage(info: string): boolean {
  return info.trim().toLowerCase() === 'mermaid';
}

export function isMermaidMindmap(source: string): boolean {
  return /^\s*mindmap\b/m.test(source);
}

export async function renderMermaidDiagram(
  source: string,
  loader?: MermaidLoader,
): Promise<{ svg: string }> {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error('Empty Mermaid diagram.');
  }
  const runtime = await loadMermaid(loader);
  const id = `epizen-mermaid-${++renderSeq}`;
  const result = await runtime.render(id, trimmed);
  if (!result || typeof result.svg !== 'string' || !result.svg.trim()) {
    throw new Error('Mermaid did not return SVG output.');
  }
  return { svg: result.svg };
}

export function resetMermaidLoaderForTest(): void {
  cachedPromise = undefined;
  renderSeq = 0;
}
