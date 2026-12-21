import { useCallback, useMemo, useRef, useState } from 'react';
import type { PendingClipRequest, VaultFile } from '../../lib/api';
import {
  formatClipBytes,
  formatClipHost,
  LIBRARY_MEDIA_FOLDER,
  LIBRARY_MEDIA_LABEL,
  MAX_CLIP_CONTENT_BYTES,
  resolveClipDestinationFolder,
  resolveUniqueClipPath,
  sanitizeClipTitle,
  validateClipFolder,
} from '../../lib/clip';
import { LibraryDialog } from '../library/LibraryDialog';

export interface ClipSaveInput {
  title: string;
  folder: string;
  content: string;
}

interface ClipReviewDialogProps {
  clip: PendingClipRequest;
  vaultName?: string;
  defaultNoteFolder?: string;
  files: readonly VaultFile[];
  busy?: boolean;
  error?: string;
  onReadClipboard: () => Promise<string | undefined>;
  onSave: (input: ClipSaveInput) => Promise<void>;
  onDiscard: () => void;
}

export function ClipReviewDialog({
  clip,
  vaultName,
  defaultNoteFolder = '',
  files,
  busy = false,
  error,
  onReadClipboard,
  onSave,
  onDiscard,
}: ClipReviewDialogProps) {
  const isLibrary = clip.kind === 'library';
  const lockedFolder = isLibrary && clip.media ? LIBRARY_MEDIA_FOLDER[clip.media] : undefined;

  const [title, setTitle] = useState(clip.title);
  const [folder, setFolder] = useState(() => resolveClipDestinationFolder(clip, defaultNoteFolder));
  const [content, setContent] = useState(clip.source === 'inline' ? (clip.content ?? '') : '');
  const [clipboardState, setClipboardState] = useState<'idle' | 'loading' | 'loaded' | 'empty' | 'error'>('idle');
  const [clipboardError, setClipboardError] = useState<string>();
  const [localError, setLocalError] = useState<string>();
  const contentRef = useRef<HTMLTextAreaElement>(null);

  const loadClipboard = useCallback(async () => {
    setClipboardState('loading');
    setClipboardError(undefined);
    setLocalError(undefined);
    try {
      const text = await onReadClipboard();
      if (text && text.trim()) {
        setContent(text);
        setClipboardState('loaded');
      } else {
        setClipboardState('empty');
      }
    } catch (err) {
      setClipboardState('error');
      setClipboardError(err instanceof Error ? err.message : String(err));
    }
  }, [onReadClipboard]);

  const existingNotePaths = useMemo(
    () => new Set(files.filter((file) => file.kind === 'note').map((file) => file.path)),
    [files],
  );

  const titleCheck = useMemo(() => sanitizeClipTitle(title), [title]);
  const folderCheck = useMemo(
    () => (isLibrary ? { ok: true as const, folder: lockedFolder ?? '' } : validateClipFolder(folder.trim())),
    [isLibrary, lockedFolder, folder],
  );

  const previewTarget = useMemo(() => {
    if (!titleCheck.ok || !folderCheck.ok) return undefined;
    return resolveUniqueClipPath(folderCheck.folder, titleCheck.stem, existingNotePaths);
  }, [titleCheck, folderCheck, existingNotePaths]);

  const contentBytes = useMemo(() => new TextEncoder().encode(content).length, [content]);
  const contentTooLarge = contentBytes > MAX_CLIP_CONTENT_BYTES;
  const contentEmpty = !content.trim();
  const host = useMemo(() => formatClipHost(clip.url), [clip.url]);

  const reservedRootAgents =
    !isLibrary &&
    folderCheck.ok &&
    folderCheck.folder === '' &&
    titleCheck.ok &&
    titleCheck.stem.toLowerCase() === 'agents';

  const validationError = !titleCheck.ok
    ? titleCheck.error
    : !folderCheck.ok
      ? folderCheck.error
      : reservedRootAgents
        ? 'Cannot save a clip directly to vault-root AGENTS.md. Choose a subfolder or another title.'
        : contentTooLarge
          ? `Clip content exceeds the ${MAX_CLIP_CONTENT_BYTES / 1024} KB limit.`
          : undefined;

  const canSave = !busy && !validationError && !contentEmpty && clipboardState !== 'loading';

  const submit = useCallback(() => {
    if (!canSave || !titleCheck.ok || !folderCheck.ok) return;
    setLocalError(undefined);
    void onSave({
      title: titleCheck.stem,
      folder: folderCheck.folder,
      content,
    }).catch((err: unknown) => {
      setLocalError(err instanceof Error ? err.message : String(err));
    });
  }, [canSave, titleCheck, folderCheck, content, onSave]);

  const kindLabel = isLibrary && clip.media
    ? `Library · ${LIBRARY_MEDIA_LABEL[clip.media]}`
    : 'Note';

  const shownError = error ?? localError ?? clipboardError ?? validationError;

  return (
    <LibraryDialog
      title="Review web clip"
      onClose={onDiscard}
      className="clip-review-dialog"
    >
      <div
        className="add-body clip-review"
        data-testid="clip-review-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            submit();
          }
        }}
      >
        <div className="clip-review-meta">
          <span className="clip-review-pill" data-testid="clip-review-kind">{kindLabel}</span>
          {vaultName && <span className="clip-review-muted">{vaultName}</span>}
          {host && <span className="clip-review-muted" data-testid="clip-review-host">{host}</span>}
        </div>

        <div className="clip-review-fields">
          <label className="clip-review-field">
            <span className="clip-review-label">Title</span>
            <input
              type="text"
              className="quick-entry-input"
              data-testid="clip-review-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={busy}
            />
          </label>

          <label className="clip-review-field">
            <span className="clip-review-label">Folder</span>
            {isLibrary ? (
              <input
                type="text"
                className="quick-entry-input"
                data-testid="clip-review-folder"
                value={lockedFolder ?? ''}
                readOnly
                aria-readonly="true"
              />
            ) : (
              <input
                type="text"
                className="quick-entry-input"
                data-testid="clip-review-folder"
                placeholder="Vault root"
                value={folder}
                onChange={(event) => setFolder(event.target.value)}
                disabled={busy}
              />
            )}
          </label>
        </div>

        {previewTarget && (
          <div className="clip-review-destination" data-testid="clip-review-destination">
            <span className="clip-review-path">{previewTarget.path}</span>
            {previewTarget.deduplicated && (
              <span className="clip-review-dedup" data-testid="clip-review-dedup">
                Renamed to avoid overwriting
              </span>
            )}
          </div>
        )}

        <div className="clip-review-body-head">
          <span className="clip-review-label">
            Markdown{contentBytes > 0 ? ` · ${formatClipBytes(contentBytes)}` : ''}
          </span>
          {clip.source === 'clipboard' && (
            <button
              type="button"
              className="quiet-button"
              data-testid="clip-review-reload-clipboard"
              disabled={busy || clipboardState === 'loading'}
              onClick={() => void loadClipboard()}
            >
              {clipboardState === 'loading'
                ? 'Reading clipboard…'
                : clipboardState === 'idle'
                  ? 'Paste from clipboard'
                  : 'Reload clipboard'}
            </button>
          )}
        </div>

        <textarea
          ref={contentRef}
          className="quick-entry-textarea clip-review-textarea"
          data-testid="clip-review-content"
          value={content}
          onChange={(event) => {
            setContent(event.target.value);
            if (clipboardState === 'empty' || clipboardState === 'idle') setClipboardState('loaded');
          }}
          placeholder={
            clip.source === 'clipboard'
              ? 'Click Paste from clipboard to inspect clipboard text before saving, or paste Markdown here.'
              : 'Markdown content'
          }
          disabled={busy}
        />

        {clip.source === 'clipboard' && clipboardState === 'idle' && !content && !shownError && (
          <p className="clip-review-hint" data-testid="clip-review-clipboard-prompt">
            Clipboard is not read automatically. Click Paste from clipboard to inspect it before saving.
          </p>
        )}

        {clip.source === 'clipboard' && clipboardState === 'empty' && !shownError && (
          <p className="clip-review-hint" data-testid="clip-review-clipboard-empty">
            Clipboard is empty. Paste the clipped Markdown above or copy again and click Reload clipboard.
          </p>
        )}

        {shownError && (
          <p className="quick-entry-error" role="alert" data-testid="clip-review-error">
            {shownError}
          </p>
        )}

        <div className="quick-entry-footer">
          <span className="clip-review-muted">
            {clip.open ? 'Opens note after saving' : 'Saves in background'}
          </span>
          <div className="quick-entry-footer-right">
            <button
              type="button"
              className="quiet-button"
              data-testid="clip-review-discard"
              data-initial-focus=""
              disabled={busy}
              onClick={onDiscard}
            >
              Discard
            </button>
            <button
              type="button"
              className="quick-entry-save"
              data-testid="clip-review-save"
              disabled={!canSave}
              onClick={submit}
            >
              {busy ? 'Saving…' : 'Save note'}
            </button>
          </div>
        </div>
      </div>
    </LibraryDialog>
  );
}
