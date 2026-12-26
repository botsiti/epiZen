type CreateDomPurify = (typeof import('dompurify'))['default'];
type DomPurifyInstance = ReturnType<CreateDomPurify>;

export interface MermaidRuntime {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

export type MermaidLoader = () => Promise<MermaidRuntime>;

export const MERMAID_MAX_TEXT_SIZE = 20_000;
export const MERMAID_MAX_EDGES = 250;
export const MERMAID_CACHE_MAX = 100;

export const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict' as const,
  suppressErrorRendering: true,
  maxTextSize: MERMAID_MAX_TEXT_SIZE,
  maxEdges: MERMAID_MAX_EDGES,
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
    htmlLabels: false,
  },
  sequence: {
    useMaxWidth: true,
  },
} as const;

const FORBIDDEN_SVG_TAGS = [
  'script',
  'foreignObject',
  'iframe',
  'object',
  'embed',
  'style',
  'animate',
  'set',
  'animateTransform',
  'animateMotion',
  'mpath',
  'handler',
  'listener',
];

const DIRECTIVE_RE = /%%\{[\s\S]*?\}%%/g;
const URI_ATTRS = new Set(['href', 'xlink:href', 'src', 'action', 'formaction']);

let purifierInstance: DomPurifyInstance | undefined;
let purifierPromise: Promise<DomPurifyInstance> | undefined;

async function loadSvgPurifier(): Promise<DomPurifyInstance> {
  if (purifierInstance) return purifierInstance;
  if (!purifierPromise) {
    purifierPromise = import('dompurify')
      .then((mod) => {
        if (typeof window === 'undefined') {
          throw new Error('SVG sanitization requires a DOM window.');
        }
        const createDOMPurify = mod.default;
        const instance = createDOMPurify(window);
        instance.addHook('uponSanitizeAttribute', (_node, data) => {
          const name = data.attrName.toLowerCase();
          if (name.startsWith('on')) {
            data.keepAttr = false;
            return;
          }
          if (URI_ATTRS.has(name)) {
            const val = data.attrValue.trim();
            if (!val.startsWith('#') || /javascript:/i.test(val)) {
              data.keepAttr = false;
            }
          }
        });
        purifierInstance = instance;
        return instance;
      })
      .catch((err: unknown) => {
        purifierPromise = undefined;
        throw err;
      });
  }
  return purifierPromise;
}

/**
 * Strips Mermaid `%%{init:...}%%` (and any other `%%{...}%%`) directives so
 * untrusted Markdown cannot override `themeCSS`, `securityLevel`, or config.
 */
export function stripMermaidDirectives(source: string): string {
  return source.replace(DIRECTIVE_RE, '').trim();
}

/**
 * Mandatory post-render SVG sanitizer using DOMPurify with strict SVG profile.
 * Guarantees no `<script>`, `<foreignObject>`, `<style>`, animation elements,
 * `on*` handlers, or non-fragment `href`/`xlink:href` survive.
 */
export async function sanitizeMermaidSvg(rawSvg: string): Promise<string> {
  const purifier = await loadSvgPurifier();
  const clean = purifier.sanitize(rawSvg, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: FORBIDDEN_SVG_TAGS,
  });
  const trimmed = clean.trim();
  if (!trimmed || !/<svg\b/i.test(trimmed)) {
    throw new Error('Mermaid did not return safe SVG output.');
  }
  // Ensure SVG namespace so <img src="blob:..."> renders reliably across WebKit/Chromium.
  if (!/<svg\b[^>]*\bxmlns=/i.test(trimmed)) {
    return trimmed.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return trimmed;
}

/** Extracts an accessible label from sanitized SVG markup for `<img alt>`. */
export function extractSvgLabel(svg: string): string {
  const aria = /\baria-label="([^"]+)"/i.exec(svg);
  if (aria?.[1]?.trim()) return aria[1].trim();
  const title = /<title>([^<]+)<\/title>/i.exec(svg);
  if (title?.[1]?.trim()) return title[1].trim();
  return 'Mermaid diagram';
}

export function createMermaidSvgBlobUrl(svg: string): string {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  return URL.createObjectURL(blob);
}

export function revokeMermaidSvgBlobUrl(url: string | undefined): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

let cachedPromise: Promise<MermaidRuntime> | undefined;
let renderSeq = 0;
const svgCache = new Map<string, string>();
const inFlight = new Map<string, Promise<{ svg: string }>>();

function getCachedSvg(key: string): string | undefined {
  const hit = svgCache.get(key);
  if (hit === undefined) return undefined;
  // Touch LRU position.
  svgCache.delete(key);
  svgCache.set(key, hit);
  return hit;
}

function setCachedSvg(key: string, svg: string): void {
  if (svgCache.has(key)) svgCache.delete(key);
  svgCache.set(key, svg);
  if (svgCache.size > MERMAID_CACHE_MAX) {
    const oldest = svgCache.keys().next().value;
    if (oldest !== undefined) svgCache.delete(oldest);
  }
}

export function peekCachedMermaidSvg(source: string): string | undefined {
  const key = source.trim();
  return key ? getCachedSvg(key) : undefined;
}

/**
 * Dynamically imports `mermaid` only when a note actually renders a Mermaid block.
 * Keeps `mermaid` out of the initial startup entry bundle.
 */
async function defaultLoadMermaid(): Promise<MermaidRuntime> {
  const [mod] = await Promise.all([import('mermaid'), loadSvgPurifier()]);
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
  const cacheKey = source.trim();
  if (!cacheKey) {
    throw new Error('Empty Mermaid diagram.');
  }
  if (cacheKey.length > MERMAID_MAX_TEXT_SIZE) {
    throw new Error(`Mermaid diagram exceeds ${MERMAID_MAX_TEXT_SIZE} character limit.`);
  }
  const stripped = stripMermaidDirectives(cacheKey);
  if (!stripped) {
    throw new Error('Empty Mermaid diagram.');
  }

  const cached = getCachedSvg(cacheKey);
  if (cached !== undefined) {
    return { svg: cached };
  }

  const pending = inFlight.get(cacheKey);
  if (pending) {
    return pending;
  }

  const job = (async () => {
    const runtime = await loadMermaid(loader);
    const id = `epizen-mermaid-${++renderSeq}`;
    try {
      const result = await runtime.render(id, stripped);
      if (!result || typeof result.svg !== 'string' || !result.svg.trim()) {
        throw new Error('Mermaid did not return SVG output.');
      }
      const safeSvg = await sanitizeMermaidSvg(result.svg);
      setCachedSvg(cacheKey, safeSvg);
      return { svg: safeSvg };
    } finally {
      if (typeof document !== 'undefined') {
        document.getElementById(`d${id}`)?.remove();
      }
    }
  })();

  inFlight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    if (inFlight.get(cacheKey) === job) {
      inFlight.delete(cacheKey);
    }
  }
}

export function resetMermaidLoaderForTest(): void {
  cachedPromise = undefined;
  renderSeq = 0;
  svgCache.clear();
  inFlight.clear();
}
