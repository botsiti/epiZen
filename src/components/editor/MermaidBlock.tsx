import { useEffect, useState } from 'react';
import { renderMermaidDiagram, type MermaidLoader } from './mermaidLoader';
import './mermaidBlock.css';

export interface MermaidBlockProps {
  source: string;
  loader?: MermaidLoader;
}

interface RenderState {
  status: 'loading' | 'ready' | 'error';
  svg?: string;
  message?: string;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

export function MermaidBlock({ source, loader }: MermaidBlockProps) {
  const [state, setState] = useState<RenderState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let cancelled = false;
    void renderMermaidDiagram(source, loader).then(
      ({ svg }) => {
        if (!cancelled) setState({ status: 'ready', svg });
      },
      (err: unknown) => {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : String(err);
          setState({ status: 'error', message });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [source, loader]);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const copySource = () => {
    void navigator.clipboard?.writeText(source).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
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

        {state.status === 'ready' && state.svg && (
          <div
            className="mermaid-stage"
            dangerouslySetInnerHTML={{ __html: state.svg }}
          />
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

      {expanded && state.svg && (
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
                  type="button"
                  className="mermaid-tool-btn"
                  aria-label="Copy Mermaid source"
                  onClick={copySource}
                >
                  {copied ? 'Copied' : 'Copy source'}
                </button>
                <button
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
                dangerouslySetInnerHTML={{ __html: state.svg }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
