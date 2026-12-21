import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { VaultFile } from '../../lib/api';
import { noteFolder, noteTitle } from '../../lib/links';
import {
  isValidRelationshipField,
  normalizeRelationshipFieldInput,
  SUGGESTED_RELATIONSHIP_FIELDS,
} from '../../lib/relationships';
import { textIdentity } from '../../lib/text';
import {
  EVERGREEN_MATURITIES,
  type EvergreenMaturity,
  type PromoteCaptureInput,
  type TriageCaptureItem,
  type TriageItem,
  type TriageRelationshipDraft,
  type TriageUndoPayload,
} from '../../lib/triageInbox';
import { keyOf } from '../workspace/fileShortcuts';
import './triageInbox.css';

export const UNDO_TOAST_MS = 6000;

type FilterKind = 'all' | 'capture' | 'note';

interface ToastState {
  message: string;
  undo: TriageUndoPayload;
  restoreId: string;
}

export interface TriageInboxProps {
  items: readonly TriageItem[];
  availableNotes: readonly VaultFile[];
  folders?: readonly string[];
  defaultPromoteFolder?: string;
  onMarkOrganized: (item: TriageItem) => Promise<TriageUndoPayload | undefined>;
  onDismiss: (item: TriageItem) => Promise<TriageUndoPayload | undefined>;
  onUndo: (undo: TriageUndoPayload) => Promise<void>;
  onPromoteCapture: (item: TriageCaptureItem, input: PromoteCaptureInput) => Promise<string>;
  onAttachRelationship: (item: TriageItem, field: string, targetLink: string) => Promise<void>;
  onOpenNote: (path: string, newTab?: boolean) => void;
}

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]') !== null);

const targetLinkFor = (file: VaultFile, availableNotes: readonly VaultFile[]): string => {
  const title = noteTitle(file.path);
  const sameTitleCount = availableNotes.filter(
    (other) => other.kind === 'note' && noteTitle(other.path).toLowerCase() === title.toLowerCase(),
  ).length;
  return sameTitleCount > 1 ? file.path.replace(/\.md$/i, '') : title;
};

/**
 * Calm dark Liquid Glass Knowledge Triage Inbox:
 * processes recent daily captures and clipped/inbox notes via Cmd+E auto-advance with a 6s Undo toast,
 * promotes captures to Evergreen notes with maturity + typed relationships, or links inline.
 */
export const TriageInbox = memo(function TriageInbox({
  items,
  availableNotes,
  folders = [],
  defaultPromoteFolder = '',
  onMarkOrganized,
  onDismiss,
  onUndo,
  onPromoteCapture,
  onAttachRelationship,
  onOpenNote,
}: TriageInboxProps) {
  const [filter, setFilter] = useState<FilterKind>('all');
  const [selectedId, setSelectedId] = useState<string | undefined>(items[0]?.id);
  const [busyId, setBusyId] = useState<string | undefined>();
  const busyRef = useRef(false);
  const [error, setError] = useState<string | undefined>();
  const [toast, setToast] = useState<ToastState | undefined>();
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Active inline drawer (`promote` or `link`) for a single item at a time.
  const [drawer, setDrawer] = useState<{ itemId: string; mode: 'promote' | 'link' } | undefined>();

  // Inline Promote form state
  const [promoteTitle, setPromoteTitle] = useState('');
  const [promoteFolder, setPromoteFolder] = useState(defaultPromoteFolder);
  const [promoteMaturity, setPromoteMaturity] = useState<EvergreenMaturity>('seedling');
  const [promoteBody, setPromoteBody] = useState('');
  const [promoteRels, setPromoteRels] = useState<TriageRelationshipDraft[]>([]);
  const [promoteRelField, setPromoteRelField] = useState<string>('belongs_to');
  const [promoteRelQuery, setPromoteRelQuery] = useState('');

  // Inline + Link form state
  const [linkField, setLinkField] = useState<string>('related_to');
  const [linkQuery, setLinkQuery] = useState('');
  const [linkIndex, setLinkIndex] = useState(0);

  const counts = useMemo(() => {
    let captures = 0;
    let notes = 0;
    for (const item of items) {
      if (item.kind === 'capture') captures += 1;
      else notes += 1;
    }
    return { all: items.length, capture: captures, note: notes };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.kind === filter);
  }, [items, filter]);

  const activeIndex = useMemo(() => {
    if (!filteredItems.length) return -1;
    if (!selectedId) return 0;
    const found = filteredItems.findIndex((item) => item.id === selectedId);
    return found >= 0 ? found : 0;
  }, [filteredItems, selectedId]);

  const activeItem = activeIndex >= 0 ? filteredItems[activeIndex] : undefined;

  const clearToast = useCallback(() => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = undefined;
    }
    setToast(undefined);
  }, []);

  const showUndoToast = useCallback(
    (message: string, undo: TriageUndoPayload, restoreId: string) => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      setToast({ message, undo, restoreId });
      toastTimer.current = setTimeout(() => {
        toastTimer.current = undefined;
        setToast(undefined);
      }, UNDO_TOAST_MS);
    },
    [],
  );

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const nextSelectionAfter = useCallback(
    (itemId: string): string | undefined => {
      const idx = filteredItems.findIndex((entry) => entry.id === itemId);
      if (idx < 0) return filteredItems[0]?.id;
      return filteredItems[idx + 1]?.id ?? filteredItems[idx - 1]?.id;
    },
    [filteredItems],
  );

  const handleMarkOrganized = useCallback(
    async (item: TriageItem) => {
      if (busyRef.current || busyId) return;
      busyRef.current = true;
      setBusyId(item.id);
      setError(undefined);
      const nextId = nextSelectionAfter(item.id);
      try {
        const undo = await onMarkOrganized(item);
        if (drawer?.itemId === item.id) setDrawer(undefined);
        setSelectedId(nextId);
        if (undo) {
          showUndoToast(`Marked “${item.title}” organized`, undo, item.id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusyId(undefined);
      }
    },
    [busyId, drawer?.itemId, nextSelectionAfter, onMarkOrganized, showUndoToast],
  );

  const handleDismiss = useCallback(
    async (item: TriageItem) => {
      if (busyRef.current || busyId) return;
      busyRef.current = true;
      setBusyId(item.id);
      setError(undefined);
      const nextId = nextSelectionAfter(item.id);
      try {
        const undo = await onDismiss(item);
        if (drawer?.itemId === item.id) setDrawer(undefined);
        setSelectedId(nextId);
        if (undo) {
          showUndoToast(`Dismissed “${item.title}”`, undo, item.id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusyId(undefined);
      }
    },
    [busyId, drawer?.itemId, nextSelectionAfter, onDismiss, showUndoToast],
  );

  const handleUndoClick = useCallback(async () => {
    if (!toast || busyRef.current || busyId) return;
    busyRef.current = true;
    const currentToast = toast;
    setBusyId(currentToast.restoreId);
    setError(undefined);
    clearToast();
    try {
      await onUndo(currentToast.undo);
      setSelectedId(currentToast.restoreId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      busyRef.current = false;
      setBusyId(undefined);
    }
  }, [toast, busyId, clearToast, onUndo]);

  const openPromoteDrawer = useCallback(
    (item: TriageCaptureItem) => {
      if (drawer?.itemId === item.id && drawer.mode === 'promote') {
        setDrawer(undefined);
        return;
      }
      setSelectedId(item.id);
      setPromoteTitle(item.title);
      setPromoteFolder(defaultPromoteFolder);
      setPromoteMaturity('seedling');
      setPromoteBody(item.draftBody);
      setPromoteRels([]);
      setPromoteRelField('belongs_to');
      setPromoteRelQuery('');
      setError(undefined);
      setDrawer({ itemId: item.id, mode: 'promote' });
    },
    [defaultPromoteFolder, drawer],
  );

  const openLinkDrawer = useCallback(
    (item: TriageItem) => {
      if (drawer?.itemId === item.id && drawer.mode === 'link') {
        setDrawer(undefined);
        return;
      }
      setSelectedId(item.id);
      setLinkField('related_to');
      setLinkQuery('');
      setLinkIndex(0);
      setError(undefined);
      setDrawer({ itemId: item.id, mode: 'link' });
    },
    [drawer],
  );

  const handlePromoteSubmit = useCallback(
    async (item: TriageCaptureItem) => {
      if (busyRef.current || busyId) return;
      busyRef.current = true;
      setBusyId(item.id);
      setError(undefined);
      const nextId = nextSelectionAfter(item.id);
      try {
        await onPromoteCapture(item, {
          title: promoteTitle.trim() || item.title,
          folder: promoteFolder.trim(),
          maturity: promoteMaturity,
          body: promoteBody,
          relationships: promoteRels,
        });
        setDrawer(undefined);
        setSelectedId(nextId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusyId(undefined);
      }
    },
    [busyId, nextSelectionAfter, onPromoteCapture, promoteBody, promoteFolder, promoteMaturity, promoteRels, promoteTitle],
  );

  const handleLinkCommit = useCallback(
    async (item: TriageItem, target: VaultFile) => {
      if (busyRef.current || busyId) return;
      const normalized = normalizeRelationshipFieldInput(linkField);
      if (item.kind === 'note' && !isValidRelationshipField(normalized)) {
        setError('Use a valid field name (letters, numbers, hyphens, or underscores; no leading "_").');
        return;
      }
      busyRef.current = true;
      setBusyId(item.id);
      setError(undefined);
      try {
        await onAttachRelationship(item, normalized || 'related_to', targetLinkFor(target, availableNotes));
        setDrawer(undefined);
        setLinkQuery('');
        setLinkIndex(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusyId(undefined);
      }
    },
    [availableNotes, busyId, linkField, onAttachRelationship],
  );

  // Cmd+E marks the active item organized and advances to the next item; ArrowUp/ArrowDown navigate the queue.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[aria-modal="true"]') !== null) return;

      if (isEditableTarget(event.target)) return;

      const key = keyOf(event);
      if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && key === 'e') {
        if (!activeItem || busyRef.current || busyId) return;
        event.preventDefault();
        void handleMarkOrganized(activeItem);
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!filteredItems.length) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIdx = (activeIndex + 1) % filteredItems.length;
        setSelectedId(filteredItems[nextIdx]?.id);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prevIdx = (activeIndex - 1 + filteredItems.length) % filteredItems.length;
        setSelectedId(filteredItems[prevIdx]?.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, activeItem, busyId, filteredItems, handleMarkOrganized]);

  const filterNoteCandidates = useCallback(
    (query: string, excludePath?: string): VaultFile[] => {
      const needle = textIdentity(query);
      return availableNotes
        .filter((file) => file.kind === 'note' && file.path !== excludePath)
        .filter((file) => !needle || textIdentity(noteTitle(file.path)).includes(needle) || textIdentity(file.path).includes(needle))
        .slice(0, 6);
    },
    [availableNotes],
  );

  const linkCandidates = useMemo(() => {
    if (!drawer || drawer.mode !== 'link') return [];
    const targetItem = filteredItems.find((entry) => entry.id === drawer.itemId);
    return filterNoteCandidates(linkQuery, targetItem?.kind === 'note' ? targetItem.path : undefined);
  }, [drawer, filterNoteCandidates, filteredItems, linkQuery]);

  const promoteRelCandidates = useMemo(() => {
    if (!drawer || drawer.mode !== 'promote') return [];
    return filterNoteCandidates(promoteRelQuery);
  }, [drawer, filterNoteCandidates, promoteRelQuery]);

  const safeLinkIndex = linkCandidates.length ? Math.min(linkIndex, linkCandidates.length - 1) : 0;

  const handleLinkInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>, item: TriageItem) => {
    if (event.key === 'ArrowDown' && linkCandidates.length) {
      event.preventDefault();
      setLinkIndex((prev) => (prev + 1) % linkCandidates.length);
    } else if (event.key === 'ArrowUp' && linkCandidates.length) {
      event.preventDefault();
      setLinkIndex((prev) => (prev - 1 + linkCandidates.length) % linkCandidates.length);
    } else if (event.key === 'Enter' && linkCandidates[safeLinkIndex]) {
      event.preventDefault();
      const chosen = linkCandidates[safeLinkIndex];
      if (chosen) void handleLinkCommit(item, chosen);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setDrawer(undefined);
    }
  };

  return (
    <section className="triage-inbox" aria-label="Knowledge Triage Inbox" data-testid="triage-inbox">
      <header className="triage-header">
        <div className="triage-title-row">
          <div>
            <p className="eyebrow">Knowledge Triage</p>
            <div className="triage-heading-group">
              <h1 className="triage-title">Triage Inbox</h1>
              <span className="triage-count-badge" data-testid="triage-total-count" aria-label={`${counts.all} unprocessed items`}>
                {counts.all}
              </span>
            </div>
          </div>
          <p className="triage-shortcut-hint">
            <kbd>⌘E</kbd> mark organized &amp; advance · <kbd>↑</kbd><kbd>↓</kbd> move
          </p>
        </div>

        <div className="triage-filters" role="group" aria-label="Filter inbox items">
          {([
            ['all', 'All', counts.all],
            ['capture', 'Captures', counts.capture],
            ['note', 'Notes', counts.note],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              className={filter === key ? 'triage-filter-pill is-active' : 'triage-filter-pill'}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              data-testid={`triage-filter-${key}`}
            >
              <span>{label}</span>
              <span className="triage-pill-count">{count}</span>
            </button>
          ))}
        </div>
      </header>

      {error && (
        <p className="triage-error" role="alert" data-testid="triage-error">
          {error}
        </p>
      )}

      {filteredItems.length > 0 ? (
        <ul className="triage-list" role="listbox" aria-label="Unprocessed items" data-testid="triage-list">
          {filteredItems.map((item) => {
            const isSelected = activeItem?.id === item.id;
            const isBusy = busyId === item.id;
            const promoting = drawer?.itemId === item.id && drawer.mode === 'promote';
            const linking = drawer?.itemId === item.id && drawer.mode === 'link';

            return (
              <li
                key={item.id}
                role="option"
                aria-selected={isSelected}
                className={isSelected ? 'triage-card is-selected' : 'triage-card'}
                data-testid="triage-item"
                data-item-id={item.id}
              >
                <div
                  className="triage-card-main"
                  onClick={() => setSelectedId(item.id)}
                >
                  <div className="triage-card-body">
                    <div className="triage-card-meta">
                      <span className={item.kind === 'capture' ? 'triage-kind-chip is-capture' : 'triage-kind-chip'}>
                        {item.kind === 'capture' ? 'Capture' : 'Note'}
                      </span>
                      {item.kind === 'capture' ? (
                        <span>{item.dayIso}{item.clock ? ` · ${item.clock}` : ''}</span>
                      ) : (
                        <span>{item.sourceLabel ?? (item.folder || 'Vault root')}</span>
                      )}
                      {item.kind === 'note' && item.relationshipCount > 0 && (
                        <span>{item.relationshipCount} {item.relationshipCount === 1 ? 'link' : 'links'}</span>
                      )}
                    </div>
                    <h2 className="triage-card-title">{item.title}</h2>
                    {item.excerpt && <p className="triage-card-excerpt">{item.excerpt}</p>}
                    {(item.tags.length > 0 || item.url) && (
                      <div className="triage-card-tags">
                        {item.tags.map((tag) => (
                          <span key={tag} className="triage-tag">#{tag}</span>
                        ))}
                        {item.url && <span className="triage-url-pill" title={item.url}>{item.url}</span>}
                      </div>
                    )}
                  </div>
                </div>

                <div className="triage-actions">
                  <button
                    type="button"
                    className="triage-btn is-primary"
                    disabled={isBusy}
                    onClick={() => void handleMarkOrganized(item)}
                    title="Mark organized and advance (⌘E)"
                    data-testid="triage-organize-btn"
                  >
                    Mark organized
                  </button>

                  {item.kind === 'capture' && (
                    <button
                      type="button"
                      className="triage-btn"
                      aria-expanded={promoting}
                      disabled={isBusy}
                      onClick={() => openPromoteDrawer(item)}
                      data-testid="triage-promote-toggle"
                    >
                      Promote → Note
                    </button>
                  )}

                  <button
                    type="button"
                    className="triage-btn"
                    aria-expanded={linking}
                    disabled={isBusy}
                    onClick={() => openLinkDrawer(item)}
                    data-testid="triage-link-toggle"
                  >
                    + Link
                  </button>

                  <button
                    type="button"
                    className="triage-btn is-quiet"
                    onClick={(event) => onOpenNote(item.path, event.metaKey || event.ctrlKey)}
                    data-testid="triage-open-btn"
                  >
                    Open
                  </button>

                  <button
                    type="button"
                    className="triage-btn is-quiet"
                    disabled={isBusy}
                    onClick={() => void handleDismiss(item)}
                    data-testid="triage-dismiss-btn"
                  >
                    Dismiss
                  </button>
                </div>

                {promoting && item.kind === 'capture' && (
                  <div className="triage-inline-drawer" data-testid="triage-promote-drawer">
                    <div className="triage-field-row">
                      <label className="triage-field">
                        Note title
                        <input
                          type="text"
                          className="triage-input"
                          value={promoteTitle}
                          onChange={(e) => setPromoteTitle(e.target.value)}
                          placeholder="Evergreen note title"
                          data-testid="promote-title-input"
                        />
                      </label>
                      <label className="triage-field">
                        Folder (optional)
                        <input
                          type="text"
                          className="triage-input"
                          list="triage-folder-options"
                          value={promoteFolder}
                          onChange={(e) => setPromoteFolder(e.target.value)}
                          placeholder="Vault root or folder"
                          data-testid="promote-folder-input"
                        />
                      </label>
                    </div>

                    <div className="triage-field">
                      <span>Maturity</span>
                      <div className="triage-pill-group" role="group" aria-label="Note maturity">
                        {EVERGREEN_MATURITIES.map((level) => (
                          <button
                            key={level}
                            type="button"
                            className={promoteMaturity === level ? 'triage-choice-pill is-selected' : 'triage-choice-pill'}
                            aria-pressed={promoteMaturity === level}
                            onClick={() => setPromoteMaturity(level)}
                            data-testid={`promote-maturity-${level}`}
                          >
                            {level}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="triage-field">
                      Body
                      <textarea
                        className="triage-textarea"
                        value={promoteBody}
                        onChange={(e) => setPromoteBody(e.target.value)}
                        data-testid="promote-body-input"
                      />
                    </label>

                    <div className="triage-field">
                      <span>Typed relationships (optional)</span>
                      <div className="triage-pill-group" role="group" aria-label="Suggested relationship fields">
                        {SUGGESTED_RELATIONSHIP_FIELDS.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            className={promoteRelField === suggestion ? 'triage-choice-pill is-selected' : 'triage-choice-pill'}
                            onClick={() => setPromoteRelField(suggestion)}
                            data-testid={`promote-rel-field-${suggestion}`}
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        className="triage-input"
                        value={promoteRelQuery}
                        onChange={(e) => setPromoteRelQuery(e.target.value)}
                        placeholder={`Link target for ${promoteRelField}…`}
                        aria-label="Search note to relate"
                        data-testid="promote-rel-search"
                      />
                      {promoteRelQuery.trim() && promoteRelCandidates.length > 0 && (
                        <ul className="triage-suggestions" role="listbox" aria-label="Relationship targets">
                          {promoteRelCandidates.map((candidate) => (
                            <li key={candidate.path}>
                              <button
                                type="button"
                                className="triage-suggestion-btn"
                                onClick={() => {
                                  const target = targetLinkFor(candidate, availableNotes);
                                  setPromoteRels((prev) =>
                                    prev.some((r) => r.field === promoteRelField && r.target === target)
                                      ? prev
                                      : [...prev, { field: promoteRelField, target }],
                                  );
                                  setPromoteRelQuery('');
                                }}
                                data-testid={`promote-rel-option-${noteTitle(candidate.path)}`}
                              >
                                <span>{noteTitle(candidate.path)}</span>
                                <span className="triage-suggestion-folder">{noteFolder(candidate.path)}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {promoteRels.length > 0 && (
                        <div className="triage-staged-rels">
                          {promoteRels.map((rel, idx) => (
                            <span key={`${rel.field}:${rel.target}:${idx}`} className="triage-staged-chip">
                              {rel.field}: [[{rel.target}]]
                              <button
                                type="button"
                                className="triage-staged-remove"
                                aria-label={`Remove ${rel.field} ${rel.target}`}
                                onClick={() => setPromoteRels((prev) => prev.filter((_, i) => i !== idx))}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="triage-drawer-actions">
                      <button type="button" className="triage-btn is-quiet" onClick={() => setDrawer(undefined)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="triage-btn is-primary"
                        disabled={isBusy}
                        onClick={() => void handlePromoteSubmit(item)}
                        data-testid="promote-submit-btn"
                      >
                        Create Evergreen note
                      </button>
                    </div>
                  </div>
                )}

                {linking && (
                  <div className="triage-inline-drawer" data-testid="triage-link-drawer">
                    {item.kind === 'note' && (
                      <>
                        <label className="triage-field">
                          Relationship field
                          <input
                            type="text"
                            className="triage-input"
                            value={linkField}
                            onChange={(e) => setLinkField(e.target.value)}
                            placeholder="belongs_to, related_to…"
                            data-testid="triage-link-field-input"
                          />
                        </label>
                        <div className="triage-pill-group" role="group" aria-label="Suggested relationship fields">
                          {SUGGESTED_RELATIONSHIP_FIELDS.map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              className={normalizeRelationshipFieldInput(linkField) === suggestion ? 'triage-choice-pill is-selected' : 'triage-choice-pill'}
                              onClick={() => setLinkField(suggestion)}
                              data-testid={`triage-link-field-${suggestion}`}
                            >
                              {suggestion}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    <label className="triage-field">
                      Target note
                      <input
                        type="text"
                        className="triage-input"
                        autoFocus
                        value={linkQuery}
                        onChange={(e) => {
                          setLinkQuery(e.target.value);
                          setLinkIndex(0);
                        }}
                        onKeyDown={(e) => handleLinkInputKeyDown(e, item)}
                        placeholder="Search notes to link…"
                        data-testid="triage-link-search-input"
                      />
                    </label>

                    {linkCandidates.length > 0 ? (
                      <ul className="triage-suggestions" role="listbox" aria-label="Matching notes">
                        {linkCandidates.map((candidate, idx) => (
                          <li key={candidate.path}>
                            <button
                              type="button"
                              className={idx === safeLinkIndex ? 'triage-suggestion-btn is-active' : 'triage-suggestion-btn'}
                              onClick={() => void handleLinkCommit(item, candidate)}
                              data-testid={`triage-link-option-${noteTitle(candidate.path)}`}
                            >
                              <span>{noteTitle(candidate.path)}</span>
                              <span className="triage-suggestion-folder">{noteFolder(candidate.path)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="triage-shortcut-hint">No matching notes found.</p>
                    )}

                    <div className="triage-drawer-actions">
                      <button type="button" className="triage-btn is-quiet" onClick={() => setDrawer(undefined)}>
                        Close
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="triage-empty" data-testid="triage-empty">
          <h2>{counts.all === 0 ? 'Inbox clear' : `No unprocessed ${filter === 'capture' ? 'captures' : 'notes'}`}</h2>
          <p>
            {counts.all === 0
              ? 'Recent daily captures and clipped notes are all organized.'
              : 'Switch filters above to review the remaining items in your queue.'}
          </p>
        </div>
      )}

      {folders.length > 0 && (
        <datalist id="triage-folder-options">
          {folders.map((folder) => (
            <option key={folder} value={folder} />
          ))}
        </datalist>
      )}

      {toast && (
        <div className="triage-toast" role="status" aria-live="polite" data-testid="triage-undo-toast">
          <span>{toast.message}</span>
          <button
            type="button"
            className="triage-toast-undo"
            onClick={() => void handleUndoClick()}
            data-testid="triage-undo-button"
          >
            Undo
          </button>
          <button
            type="button"
            className="triage-toast-close"
            aria-label="Dismiss notification"
            onClick={clearToast}
          >
            ×
          </button>
        </div>
      )}
    </section>
  );
});
