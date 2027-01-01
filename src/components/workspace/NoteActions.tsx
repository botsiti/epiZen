import { useEffect, useId, useRef, useState } from 'react';
import { noteFolder, noteTitle } from '../../lib/links';
import { noteNameProblem, textIdentity } from '../../lib/text';
import { LibraryDialog } from '../library/LibraryDialog';
import { FileMenu } from './FileMenu';
import './noteActions.css';

export type NoteAction = 'rename' | 'move' | 'duplicate' | 'delete' | 'reveal';
const fileActionsList = [
  ['duplicate', 'Duplicate'], ['reveal', 'Reveal in Finder'], ['rename', 'Rename…'], ['move', 'Move to folder…'], ['delete', 'Delete…'],
] as const;

export function NoteMenu({ path, x, y, onPick, onClose, navigation = [], fileActions = true }: { navigation?: { label: string; run: () => void }[]; fileActions?: boolean; path: string; x: number; y: number; onPick: (action: NoteAction) => void; onClose: () => void }) {
  return <FileMenu label={noteTitle(path)} x={x} y={y} testId="note-menu" onClose={onClose}
    groups={[navigation, fileActions ? fileActionsList.map(([action, label]) => ({ label, run: () => onPick(action) })) : []]} />;
}

export function NoteActionDialog({ path, action, folders, updateLinks, onClose, onRun }: { path: string; action: Exclude<NoteAction, 'reveal'>; folders: string[]; updateLinks?: boolean; onClose: () => void; onRun: (action: Exclude<NoteAction, 'reveal'>, path: string, name: string) => Promise<void> }) {
  const title = noteTitle(path);
  const [name, setName] = useState(action === 'duplicate' ? `${title} copy` : title);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' }); }, [index]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  useEffect(() => { if (error) input.current?.focus({ preventScroll: true }); }, [error]);
  const run = async (destination?: string) => {
    if (busy) return;
    const problem = action === 'move' ? destination === undefined ? 'Choose a destination folder.' : undefined : action === 'delete' ? undefined : noteNameProblem(name);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try { await onRun(action, path, action === 'move' ? destination! : name.trim()); onClose(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  };
  const close = () => { if (!busy) onClose(); };
  const verb = { rename: 'Rename', duplicate: 'Duplicate', delete: 'Delete', move: 'Move' }[action];
  const matching = ['', ...folders].filter((folder) => folder !== noteFolder(path) && textIdentity(folder || 'Top of the vault').includes(textIdentity(query)));
  if (action === 'move') return <LibraryDialog title={`Move “${title}”`} className="note-move-picker" onClose={close}>
    <input ref={input} data-initial-focus type="search" aria-label="Find a folder" placeholder="Find a folder…" value={query} disabled={busy}
      onChange={event => { setQuery(event.target.value); setIndex(0); setError(''); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setIndex(Math.max(0, Math.min(matching.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
        } else if (event.key === 'Enter' && matching[index] !== undefined) {
          event.preventDefault(); void run(matching[index]);
        }
      }} />
    <div ref={list} className="move-folder-list" aria-label="Destination folders">
      {matching.map((folder, n) => <button type="button" key={folder} disabled={busy} aria-pressed={index === n}
        onClick={() => { setIndex(n); void run(folder); }}>{folder || 'Top of the vault'}</button>)}
      {!matching.length && <p role="status">No matching folders.</p>}
    </div>
    {busy && <p role="status">Moving…</p>}
    {error && <p role="alert">{error}</p>}
  </LibraryDialog>;
  return <LibraryDialog className="note-action-dialog" title={`${verb} “${title}”`} onClose={close}>
    <form className="add-body" onSubmit={(event) => { event.preventDefault(); void run(); }}>
      {action === 'delete' ? (
        <p className="muted">The note will move to this vault’s .trash folder, where it can be restored.</p>
      ) : (
        <label className="field">
          <span>Filename</span>
          <input ref={input} data-initial-focus data-testid="note-action-name" value={name} disabled={busy}
            autoComplete="off" spellCheck={false} aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setName(event.target.value); setError(''); }} />
        </label>
      )}
      {action === 'rename' && updateLinks && <p className="muted">Links to this note will update automatically.</p>}
      {error && <p className="form-error"  role="alert" id={errorId}>{error}</p>}
      <div className="add-actions">
        <button type="button" className="nav-chip" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy} data-testid="note-action-confirm">
          {busy ? 'Working…' : action === 'delete' ? 'Move to trash' : verb}
        </button>
      </div>
    </form>
  </LibraryDialog>;
}
