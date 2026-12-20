import { useState } from 'react';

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

  if (!open) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    setBusy(true);
    try {
      await onCapture({ kind, text: clean });
      setText('');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mobile-sheet-backdrop" role="presentation" onClick={onClose}>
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
          <button type="button" className="mobile-icon-btn" aria-label="Close Quick Capture" onClick={onClose}>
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
              onClick={() => setKind(item)}
              data-testid={`mobile-capture-kind-${item}`}
            >
              {item === 'task' ? '☑ Task' : item === 'note' ? '✎ Note' : '↗ Link'}
            </button>
          ))}
        </div>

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
            onChange={(e) => setText(e.target.value)}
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
