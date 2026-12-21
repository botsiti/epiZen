import { useEffect, useRef, useState } from 'react';
import {
  createMermaidSvgBlobUrl,
  extractSvgLabel,
  peekCachedMermaidSvg,
  renderMermaidDiagram,
  revokeMermaidSvgBlobUrl,
  type MermaidLoader,
} from './mermaidLoader';
import './mermaidBlock.css';

export interface MermaidBlockProps {
  source: string;
  loader?: MermaidLoader;
}

interface RenderState {
  status: 'loading' | 'ready' | 'error';
  blobUrl?: string;
  label?: string;
  message?: string;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;
const DEBOUNCE_MS = 150;

export function MermaidBlock({ source, loader }: MermaidBlockProps) {
  const [state, setState] = useState<RenderState>(() => {
    const cached = peekCachedMermaidSvg(source);
    if (cached) {
      return {
        status: 'ready',
        blobUrl: createMermaidSvgBlobUrl(cached),
        label: extractSvgLabel(cached),
      };
    }
    return { status: 'loading' };
  });
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);

  const blobUrlRef = useRef<string | undefined>(state.blobUrl);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  // Ensure any active Blob URL and copy timer are cleaned up on unmount.
  useEffect(() => {
    return () => {
      revokeMermaidSvgBlobUrl(blobUrlRef.current);
      blobUrlRef.current = undefined;
      if (copyTimerRef.current !== undefined) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = undefined;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const commitSvg = (svg: string) => {
      const nextUrl = createMermaidSvgBlobUrl(svg);
      const prevUrl = blobUrlRef.current;
      blobUrlRef.current = nextUrl;
      if (prevUrl && prevUrl !== nextUrl) revokeMermaidSvgBlobUrl(prevUrl);
      setState({
        status: 'ready',
        blobUrl: nextUrl,
        label: extractSvgLabel(svg),
      });
    };

    const cached = peekCachedMermaidSvg(source);
    if (cached) {
      commitSvg(cached);
      return () => { cancelled = true; };
    }

    const timer = setTimeout(() => {
      void renderMermaidDiagram(source, loader).then(
        ({ svg }) => {
          if (!cancelled) commitSvg(svg);
        },
        (err: unknown) => {
          if (!cancelled) {
            const prevUrl = blobUrlRef.current;
            blobUrlRef.current = undefined;
            revokeMermaidSvgBlobUrl(prevUrl);
            const message = err instanceof Error ? err.message : String(err);
            setState({ status: 'error', message });
          }
        },
      );
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, loader]);

  useEffect(() => {
    if (!expanded) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const returnTo = previousFocusRef.current;
      previousFocusRef.current = null;
      if (returnTo && returnTo.isConnected) {
        returnTo.focus();
      }
    };
  }, [expanded]);

  const copySource = () => {
    void navigator.clipboard?.writeText(source).then(() => {
      setCopied(true);
      if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = undefined;
        setCopied(false);
      }, 1800);
    }).catch(() => undefined);
  };

  return (
    <>
      <div className="mermaid-card" data-mermaid-status={state.status}>
        <div className="mermaid-toolbar">
          {state.status === 'ready' && (
            <button
              type="button"
              className="mermaid-tool-btn"
              aria-label="Expand diagram"
              onClick={() => { setZoom(1); setExpanded(true); }}
            >
              Zoom
            </button>
          )}
          <button
            type="button"
            className="mermaid-tool-btn"
            aria-label="Copy Mermaid source"
            onClick={copySource}
          >
            {copied ? 'Copied' : 'Copy source'}
          </button>
        </div>

        {state.status === 'loading' && (
          <p className="mermaid-loading">Rendering diagram…</p>
        )}

        {state.status === 'ready' && state.blobUrl && (
          <div className="mermaid-stage">
            <img
              src={state.blobUrl}
              alt={state.label ?? 'Mermaid diagram'}
              className="mermaid-svg-img"
              draggable={false}
            />
          </div>
        )}

        {state.status === 'error' && (
          <div className="mermaid-error">
            <p className="mermaid-error-note" role="alert">
              <strong>Mermaid syntax error:</strong> {state.message ?? 'Could not render diagram.'}
            </p>
            <pre className="mermaid-error-source"><code>{source}</code></pre>
          </div>
        )}
      </div>

      {expanded && state.blobUrl && (
        <div
          className="mermaid-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Mermaid diagram"
          onClick={(event) => {
            if (event.target === event.currentTarget) setExpanded(false);
          }}
        >
          <div className="mermaid-modal">
            <div className="mermaid-modal-header">
              <p className="mermaid-modal-title">Mermaid diagram</p>
              <div className="mermaid-modal-actions">
                <button
                  type="button"
                  className="mermaid-tool-btn"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - ZOOM_STEP).toFixed(2)))}
                >
                  −
                </button>
                <button
                  type="button"
                  className="mermaid-tool-btn"
                  aria-label="Reset zoom"
                  onClick={() => setZoom(1)}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="mermaid-tool-btn"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + ZOOM_STEP).toFixed(2)))}
                >
                  +
                </button>
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="mermaid-tool-btn"
                  aria-label="Close diagram"
                  onClick={() => setExpanded(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className="mermaid-modal-canvas">
              <div
                className="mermaid-modal-inner"
                style={{ transform: `scale(${zoom})` }}
              >
                <img
                  src={state.blobUrl}
                  alt={state.label ?? 'Mermaid diagram'}
                  className="mermaid-svg-img"
                  draggable={false}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
