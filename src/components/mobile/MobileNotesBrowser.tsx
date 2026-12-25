import type { EditorView } from '@codemirror/view';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import { flushBeforeClose } from '../../lib/saving';
import { Editor } from '../Editor';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { validateMobileNoteTitle } from './mobileHabits';

const NOTE_ROW_HEIGHT = 64;
const VIRTUAL_OVERSCAN = 8;
const DEFAULT_VISIBLE_ROWS = 30;
const SAVE_DEBOUNCE_MS = 600;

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
  const deferredQuery = useDeferredValue(query);
  const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ path: string; message: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);

  // Virtual list state
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  // Monotonic debounced save state keyed per note path so switching/back never loses expected token
  const activePathRef = useRef<string | undefined>(activeNotePath);
  const savedByPathRef = useRef<Map<string, string>>(
    new Map(activeNotePath ? [[activeNotePath, texts.get(activeNotePath) ?? '']] : []),
  );
  const pendingDraftRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const onSaveNoteRef = useRef(onSaveNote);
  useEffect(() => {
    onSaveNoteRef.current = onSaveNote;
  }, [onSaveNote]);

  const flushPendingSave = useCallback(async (): Promise<string | undefined> => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const path = activePathRef.current;
    const draft = pendingDraftRef.current;
    if (!path || draft === null) {
      pendingDraftRef.current = null;
      return undefined;
    }
    const currentExpected = savedByPathRef.current.get(path) ?? '';
    if (draft === currentExpected) {
      pendingDraftRef.current = null;
      return undefined;
    }
    const nextToWrite = draft;
    pendingDraftRef.current = null;

    let failedPath: string | undefined;
    const run = saveChainRef.current.then(async () => {
      const expected = savedByPathRef.current.get(path) ?? '';
      if (nextToWrite === expected) return;
      try {
        await onSaveNoteRef.current(path, nextToWrite, expected);
        savedByPathRef.current.set(path, nextToWrite);
        setSaveError(null);
      } catch (error) {
        failedPath = path;
        if (activePathRef.current === path) {
          pendingDraftRef.current = nextToWrite;
        }
        setSaveError({ path, message: error instanceof Error ? error.message : String(error) });
      }
    });
    saveChainRef.current = run.catch(() => undefined);
    await run;
    return failedPath;
  }, []);

  // Sync savedByPathRef when switching notes (flushing any prior dirty note first)
  useEffect(() => {
    const prevPath = activePathRef.current;
    if (prevPath && prevPath !== activeNotePath && pendingDraftRef.current !== null) {
      void flushPendingSave();
    }
    activePathRef.current = activeNotePath;
    if (activeNotePath) {
      savedByPathRef.current.set(activeNotePath, texts.get(activeNotePath) ?? '');
    }
    pendingDraftRef.current = null;
  }, [activeNotePath, flushPendingSave]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep savedByPathRef fresh on external reload when no local draft is dirty
  useEffect(() => {
    if (!activeNotePath) return;
    if (pendingDraftRef.current === null && saveTimerRef.current === null) {
      savedByPathRef.current.set(activeNotePath, texts.get(activeNotePath) ?? '');
    }
  }, [activeNotePath, texts]);

  // Register with global flushBeforeClose + visibilitychange + unmount flush
  useEffect(() => {
    const unregister = flushBeforeClose(() => flushPendingSave(), 'note');
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unregister();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const scheduleDraftSave = useCallback(
    (next: string) => {
      pendingDraftRef.current = next;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [flushPendingSave],
  );

  // Track virtual list container size
  useEffect(() => {
    const el = listRef.current;
    if (!el || activeNotePath) return;
    setViewportHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setViewportHeight(el.clientHeight);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeNotePath]);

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
    const needle = deferredQuery.trim().toLowerCase();
    return notes.filter((note) => {
      const folder = note.path.includes('/') ? note.path.slice(0, note.path.indexOf('/')) : 'Root';
      if (selectedFolder !== 'All' && folder !== selectedFolder) return false;
      if (!needle) return true;
      const body = texts.get(note.path)?.toLowerCase() ?? '';
      return note.path.toLowerCase().includes(needle) || body.includes(needle);
    });
  }, [notes, deferredQuery, selectedFolder, texts]);

  // Compute virtualized slice (~30 visible rows with top/bottom spacers)
  const visibleCount =
    viewportHeight > 0
      ? Math.max(DEFAULT_VISIBLE_ROWS, Math.ceil(viewportHeight / NOTE_ROW_HEIGHT) + VIRTUAL_OVERSCAN * 2)
      : DEFAULT_VISIBLE_ROWS;
  const startIndex = Math.max(0, Math.floor(scrollTop / NOTE_ROW_HEIGHT) - VIRTUAL_OVERSCAN);
  const endIndex = Math.min(filtered.length, startIndex + visibleCount);
  const visibleNotes = filtered.slice(startIndex, endIndex);
  const topSpacerHeight = startIndex * NOTE_ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (filtered.length - endIndex) * NOTE_ROW_HEIGHT);

  if (activeNotePath) {
    const currentText = texts.get(activeNotePath) ?? '';
    const title = activeNotePath.split('/').pop()?.replace(/\.md$/i, '') ?? activeNotePath;
    return (
      <section className="mobile-notes" data-testid="mobile-note-detail">
        <div className="mobile-period-nav">
          <button
            type="button"
            className="mobile-icon-btn"
            aria-label="Back to notes"
            onClick={() => {
              void flushPendingSave();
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
            onClick={() => {
              if (editing) {
                void flushPendingSave();
                setEditing(false);
              } else {
                setEditing(true);
              }
            }}
            data-testid="mobile-note-edit-btn"
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>

        {saveError && saveError.path === activeNotePath && (
          <div className="vault-sync-notice is-error" role="alert" data-testid="mobile-note-save-error">
            <span>Couldn’t save note: {saveError.message}</span>{' '}
            <button
              type="button"
              className="mobile-icon-btn"
              onClick={() => void flushPendingSave()}
            >
              Retry
            </button>
          </div>
        )}

        <div
          className="mobile-editor-wrap"
          onClick={(event) => {
            if (editing) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('a, button, .cm-link, .cm-wikilink, .cm-note-link, [data-wikilink]')) {
              return;
            }
            setEditing(true);
          }}
        >
          <Editor
            key={activeNotePath}
            initial={currentText}
            lineSeparator={currentText.includes('\r\n') ? '\r\n' : '\n'}
            live={!editing}
            passive={!editing}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={scheduleDraftSave}
            placeholder="Start writing…"
          />
        </div>

        <MobileEditorToolbar
          view={editorView}
          visible={editing}
          onDone={() => {
            void flushPendingSave();
            setEditing(false);
          }}
        />
      </section>
    );
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    const validation = validateMobileNoteTitle(newTitle, files);
    if (!validation.ok) {
      setCreateError(validation.error);
      return;
    }
    try {
      const createdPath = await onCreateNote(validation.title);
      setNewTitle('');
      setCreateError(null);
      setCreating(false);
      if (createdPath) {
        onSelectNote(createdPath);
        setEditing(true);
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section className="mobile-notes" data-testid="mobile-notes-browser">
      <div className="mobile-search-bar">
        <input
          type="search"
          className="mobile-search-input"
          placeholder="Search notes…"
          aria-label="Search notes"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setScrollTop(0);
          }}
          data-testid="mobile-notes-search"
        />
        <button
          type="button"
          className="mobile-icon-btn is-accent"
          onClick={() => {
            setCreateError(null);
            setCreating((prev) => !prev);
          }}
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
            aria-label="New note title"
            value={newTitle}
            onChange={(e) => {
              setNewTitle(e.target.value);
              if (createError) setCreateError(null);
            }}
            autoFocus
          />
          {createError && (
            <p className="vault-sync-notice is-error" role="alert" data-testid="mobile-new-note-error">
              {createError}
            </p>
          )}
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
            onClick={() => {
              setSelectedFolder(folder);
              setScrollTop(0);
            }}
          >
            {folder}
          </button>
        ))}
      </div>

      <div
        ref={listRef}
        className="mobile-note-list"
        data-testid="mobile-note-list"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {topSpacerHeight > 0 && <div style={{ height: `${topSpacerHeight}px`, flexShrink: 0 }} aria-hidden="true" />}
        {visibleNotes.map((note) => {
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
        {bottomSpacerHeight > 0 && (
          <div style={{ height: `${bottomSpacerHeight}px`, flexShrink: 0 }} aria-hidden="true" />
        )}
        {filtered.length === 0 && (
          <p className="vault-sync-notice">No matching notes found.</p>
        )}
      </div>
    </section>
  );
}
