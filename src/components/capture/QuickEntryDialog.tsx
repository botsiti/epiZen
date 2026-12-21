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

export { CaptureToast, type CaptureNotice } from './CaptureToast';
