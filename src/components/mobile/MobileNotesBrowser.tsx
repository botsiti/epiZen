import type { EditorView } from '@codemirror/view';
import { useMemo, useState } from 'react';
import type { VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import { Editor } from '../Editor';
import { MobileEditorToolbar } from './MobileEditorToolbar';

export interface MobileNotesBrowserProps {
  files: VaultFile[];
  texts: ReadonlyMap<string, string>;
  activeNotePath?: string;
  linkTargets: LinkTarget[];
  onSelectNote: (path: string | undefined) => void;
  onSaveNote: (path: string, nextText: string, expected: string) => Promise<void> | void;
  onCreateNote: (title: string) => Promise<string | undefined> | void;
  onOpenWikiLink?: (target: string) => void;
}

export function MobileNotesBrowser({
  files,
  texts,
  activeNotePath,
  linkTargets,
  onSelectNote,
  onSaveNote,
  onCreateNote,
  onOpenWikiLink,
}: MobileNotesBrowserProps) {
  const [query, setQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);

  const notes = useMemo(() => files.filter((file) => file.kind === 'note'), [files]);

  const folders = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const note of notes) {
      const idx = note.path.indexOf('/');
      set.add(idx > 0 ? note.path.slice(0, idx) : 'Root');
    }
    return [...set];
  }, [notes]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return notes.filter((note) => {
      const folder = note.path.includes('/') ? note.path.slice(0, note.path.indexOf('/')) : 'Root';
      if (selectedFolder !== 'All' && folder !== selectedFolder) return false;
      if (!needle) return true;
      const body = texts.get(note.path)?.toLowerCase() ?? '';
      return note.path.toLowerCase().includes(needle) || body.includes(needle);
    });
  }, [notes, query, selectedFolder, texts]);

  if (activeNotePath) {
    const currentText = texts.get(activeNotePath) ?? '';
    const title = activeNotePath.split('/').pop()?.replace(/\.md$/i, '') ?? activeNotePath;
    return (
      <section className="mobile-notes" data-testid="mobile-note-detail">
        <div className="mobile-period-nav">
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => {
              setEditing(false);
              onSelectNote(undefined);
            }}
            data-testid="mobile-note-back"
          >
            ‹ Notes
          </button>
          <div className="mobile-period-label-wrap">
            <span className="mobile-period-label">{title}</span>
            <span className="mobile-period-sub">{activeNotePath}</span>
          </div>
          <button
            type="button"
            className="mobile-icon-btn is-accent"
            onClick={() => setEditing((prev) => !prev)}
            data-testid="mobile-note-edit-btn"
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>

        <div className="mobile-editor-wrap" onClick={() => !editing && setEditing(true)}>
          <Editor
            key={`${activeNotePath}:${editing ? 'edit' : 'view'}`}
            initial={currentText}
            lineSeparator={currentText.includes('\r\n') ? '\r\n' : '\n'}
            live={!editing}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={(next) => void onSaveNote(activeNotePath, next, currentText)}
            placeholder="Start writing…"
          />
        </div>

        <MobileEditorToolbar view={editorView} visible={editing} onDone={() => setEditing(false)} />
      </section>
    );
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = newTitle.trim();
    if (!clean) return;
    const createdPath = await onCreateNote(clean);
    setNewTitle('');
    setCreating(false);
    if (createdPath) {
      onSelectNote(createdPath);
      setEditing(true);
    }
  };

  return (
    <section className="mobile-notes" data-testid="mobile-notes-browser">
      <div className="mobile-search-bar">
        <input
          type="search"
          className="mobile-search-input"
          placeholder="Search notes…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="mobile-notes-search"
        />
        <button
          type="button"
          className="mobile-icon-btn is-accent"
          onClick={() => setCreating((prev) => !prev)}
          data-testid="mobile-new-note-btn"
        >
          + New
        </button>
      </div>

      {creating && (
        <form className="mobile-card" onSubmit={(e) => void handleCreate(e)} data-testid="mobile-new-note-form">
          <input
            type="text"
            className="mobile-summary-input"
            placeholder="Note title…"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            autoFocus
          />
          <button type="submit" className="mobile-primary-btn" disabled={!newTitle.trim()}>
            Create Note
          </button>
        </form>
      )}

      <div className="mobile-folder-pills" role="tablist" aria-label="Note folders">
        {folders.map((folder) => (
          <button
            key={folder}
            type="button"
            role="tab"
            aria-selected={selectedFolder === folder}
            className={`mobile-folder-pill ${selectedFolder === folder ? 'is-active' : ''}`}
            onClick={() => setSelectedFolder(folder)}
          >
            {folder}
          </button>
        ))}
      </div>

      <div className="mobile-note-list" data-testid="mobile-note-list">
        {filtered.map((note) => {
          const title = note.path.split('/').pop()?.replace(/\.md$/i, '') ?? note.path;
          return (
            <button
              key={note.path}
              type="button"
              className="mobile-note-item"
              onClick={() => onSelectNote(note.path)}
              data-testid={`mobile-note-item-${title}`}
            >
              <span className="mobile-note-item-title">{title}</span>
              <span className="mobile-note-item-path">{note.path}</span>
            </button>
          );
        })}
        {filtered.length === 0 && (
          <p className="vault-sync-notice">No matching notes found.</p>
        )}
      </div>
    </section>
  );
}
