import type { VaultFile } from '../../lib/api';
import { LibraryDialog } from '../library/LibraryDialog';
import { QuickEntryComposer } from './QuickEntryComposer';
import type { QuickEntryDraftState } from './quickEntryDraft';

interface DialogProps {
  draft: QuickEntryDraftState;
  onChange: (next: QuickEntryDraftState) => void;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  onClear: () => void;
  onPickFiles?: () => void;
  onDropFiles?: (files: File[]) => void;
  vaultName?: string;
  files: readonly VaultFile[];
  vaultTags: readonly string[];
  isExcluded?: (path: string) => boolean;
  today?: Date;
  busy?: boolean;
  error?: string;
}

export function QuickEntryDialog({ onClose, ...composerProps }: DialogProps) {
  return (
    <LibraryDialog title="Quick Entry" onClose={onClose} className="quick-entry-dialog">
      <div className="add-body">
        <QuickEntryComposer {...composerProps} onDismiss={onClose} />
      </div>
    </LibraryDialog>
  );
}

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
