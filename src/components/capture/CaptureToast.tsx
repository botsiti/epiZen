export interface CaptureNotice {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function CaptureToast({ notice, onDismiss }: { notice: CaptureNotice; onDismiss: () => void }) {
  return (
    <div className="capture-toast" role="status" aria-live="polite" data-testid="capture-toast">
      <span>{notice.message}</span>
      <div className="capture-toast-actions">
        {notice.actionLabel && notice.onAction && (
          <button type="button" className="nav-chip is-action" data-testid="capture-toast-open" onClick={notice.onAction}>
            {notice.actionLabel}
          </button>
        )}
        <button type="button" className="quiet-button" aria-label="Dismiss notice" onClick={onDismiss}>
          ×
        </button>
      </div>
    </div>
  );
}
