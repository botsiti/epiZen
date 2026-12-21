import { useEffect, useRef, useState } from 'react';

export type QuickCaptureKind = 'task' | 'note' | 'link';

export interface MobileQuickCaptureProps {
  open: boolean;
  todayLabel: string;
  onClose: () => void;
  onCapture: (payload: { kind: QuickCaptureKind; text: string }) => Promise<void> | void;
}

export function MobileQuickCapture({ open, todayLabel, onClose, onCapture }: MobileQuickCaptureProps) {
  const [kind, setKind] = useState<QuickCaptureKind>('task');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setError(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  const handleClose = () => {
    setError(null);
    onClose();
  };

  if (!open) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    setBusy(true);
    setError(null);
    try {
      await onCapture({ kind, text: clean });
      setText('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mobile-sheet-backdrop" role="presentation" onClick={handleClose}>
      <section
        className="mobile-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Quick Capture"
        data-testid="mobile-quick-capture"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mobile-sheet-head">
          <h2>Quick Capture · {todayLabel}</h2>
          <button type="button" className="mobile-icon-btn" aria-label="Close Quick Capture" onClick={handleClose}>
            ×
          </button>
        </div>

        <div className="mobile-capture-modes" role="tablist" aria-label="Capture type">
          {(['task', 'note', 'link'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={kind === item}
              className={`mobile-folder-pill ${kind === item ? 'is-active' : ''}`}
              onClick={() => {
                setKind(item);
                setError(null);
              }}
              data-testid={`mobile-capture-kind-${item}`}
            >
              {item === 'task' ? '☑ Task' : item === 'note' ? '✎ Note' : '↗ Link'}
            </button>
          ))}
        </div>

        {error && (
          <p className="vault-sync-notice is-error" role="alert" data-testid="mobile-capture-error">
            {error}
          </p>
        )}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <textarea
            className="mobile-capture-textarea"
            placeholder={
              kind === 'task'
                ? 'Add a task to today’s note…'
                : kind === 'link'
                  ? 'Paste a URL or reference…'
                  : 'Capture a quick thought…'
            }
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            autoFocus
            data-testid="mobile-capture-input"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
            <button
              type="submit"
              className="mobile-primary-btn"
              disabled={busy || !text.trim()}
              data-testid="mobile-capture-submit"
            >
              {busy ? 'Saving…' : 'Save to Today'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
