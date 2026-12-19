import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { CaptureEdit, CaptureFields } from '../../lib/captureEdits';

/**
 * A capture's compact inline editor, opened in place under its Activity row: title (or words),
 * link, time and note. Enter or ⌘↵ saves, Escape cancels. Only changed fields are sent, so the
 * rest of the capture keeps its exact Markdown.
 */
export function CaptureEditor({ fields, onSave, onCancel }: {
  fields: CaptureFields;
  onSave: (edit: CaptureEdit) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(fields);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);

  const set = (key: 'title' | 'url' | 'note' | 'time') => (value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setProblem(undefined);
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    const edit: CaptureEdit = {};
    for (const key of ['title', 'url', 'note', 'time'] as const) {
      if (draft[key].trim() !== fields[key].trim()) edit[key] = draft[key];
    }
    if (!Object.keys(edit).length) { onCancel(); return; }
    if (edit.time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(edit.time.trim())) {
      setProblem('Enter the time as HH:MM, from 00:00 to 23:59.');
      return;
    }
    setBusy(true);
    let failed: string | undefined;
    try { failed = await onSave(edit); } catch (err) { failed = err instanceof Error ? err.message : String(err); }
    setBusy(false);
    if (failed) setProblem(failed);
  };

  const keys = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void save();
    }
  };

  const titleLabel = fields.kind === 'text' ? 'Words' : fields.kind === 'files' ? 'Name shown' : 'Title';
  return (
    <form className="activity-editor" aria-label="Edit capture" data-testid="activity-editor" onSubmit={(event) => void save(event)} onKeyDown={keys}>
      <div className="activity-editor-grid">
        {fields.titleEditable && (
          <label className="activity-editor-field">
            <span>{titleLabel}</span>
            <input ref={first} value={draft.title} onChange={(event) => set('title')(event.target.value)} disabled={busy}
              placeholder={fields.kind === 'link' ? 'Shown instead of the address' : undefined} data-testid="activity-edit-title" />
          </label>
        )}
        <label className="activity-editor-field is-time">
          <span>Time</span>
          <input ref={fields.titleEditable ? undefined : first} value={draft.time} onChange={(event) => set('time')(event.target.value)} disabled={busy}
            inputMode="numeric" placeholder="HH:MM" maxLength={5} aria-describedby={problem ? `${id}-problem` : undefined} data-testid="activity-edit-time" />
        </label>
        {fields.kind !== 'files' && (
          <label className="activity-editor-field is-wide">
            <span>Link</span>
            <input type="url" value={draft.url} onChange={(event) => set('url')(event.target.value)} disabled={busy}
              placeholder="https://" spellCheck={false} data-testid="activity-edit-url" />
          </label>
        )}
        <label className="activity-editor-field is-wide">
          <span>Note</span>
          <textarea rows={2} value={draft.note} onChange={(event) => set('note')(event.target.value)} disabled={busy}
            placeholder="A line or two under it" data-testid="activity-edit-note" />
        </label>
      </div>
      {problem && <p className="activity-editor-problem" role="alert" id={`${id}-problem`}>{problem}</p>}
      <div className="activity-editor-actions">
        <span className="activity-editor-hint" aria-hidden="true">⌘↵ save · esc cancel</span>
        <button type="button" className="nav-chip" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy} data-testid="activity-edit-save">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

/** The quiet in-row question before a capture leaves the daily note. */
export function CaptureDeleteConfirm({ title, files, onConfirm, onCancel }: {
  title: string;
  files: boolean;
  onConfirm: () => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus({ preventScroll: true }); }, []);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    let failed: string | undefined;
    try { failed = await onConfirm(); } catch (err) { failed = err instanceof Error ? err.message : String(err); }
    setBusy(false);
    if (failed) setProblem(failed);
  };
  return (
    <div className="activity-confirm" role="alertdialog" aria-label={`Delete ${title}`} data-testid="activity-delete-confirm"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onCancel(); } }}>
      <p>
        Remove this capture from the daily note?
        {files && <span className="activity-confirm-note"> Its files stay in your vault.</span>}
      </p>
      {problem && <p className="activity-editor-problem" role="alert">{problem}</p>}
      <div className="activity-editor-actions">
        <button ref={cancel} type="button" className="nav-chip" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="primary-button is-danger" onClick={() => void confirm()} disabled={busy} data-testid="activity-delete-confirm-button">
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </div>
  );
}
