import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { openExternalUrl, revealFile } from '../../lib/api';
import type { CaptureEdit, CaptureRef, RemovedCapture } from '../../lib/captureEdits';
import {
  activityFilterOptions,
  activityKindCounts,
  daySummary,
  filterActivityByKind,
  hiddenActivitySummary,
  type ActivityItem,
  type ActivityKindFilter,
  type DailyActivityProjection,
} from '../../lib/dailyActivity';
import type { MediaKind } from '../../lib/library';
import { ErrorBoundary } from '../ErrorBoundary';
import { KindMark } from '../library/marks';
import { VaultImage } from '../VaultImage';
import { FileMenu, type FileMenuAction } from '../workspace/FileMenu';
import { CaptureEditor } from './ActivityEditor';
import { ActivityLightbox, ActivityShelf, ActivityToast, type ActivityToastState } from './ActivityShelf';
import { lightboxEntries, onShelf, type LightboxEntry } from './shelfModel';
import { Section } from './parts';
import './dailyActivity.css';

const INITIAL_LIMIT = 6;

let toastIds = 0;
const nextToastId = () => (toastIds += 1);
const BATCH_SIZE = 12;
const inFlightCaptureDeletes = new Set<string>();

const PILL_LABEL: Record<ActivityKindFilter, string> = {
  all: 'All',
  photo: 'Photos',
  video: 'Videos',
  clip: 'Clips',
  library: 'Library',
  note: 'Notes',
};

interface Props {
  projection?: DailyActivityProjection;
  vaultRoot?: string;
  onOpenNote: (path: string) => void;
  onAddCapture?: () => void;
  focusToken?: number;
  sectionId?: string;
  compactHeader?: boolean;
  onEditCapture?: (capture: CaptureRef, edit: CaptureEdit) => Promise<string | undefined>;
  onDeleteCapture?: (capture: CaptureRef, onRemoved?: (removed: RemovedCapture) => void) => Promise<string | undefined>;
  onRestoreCapture?: (removed: RemovedCapture) => Promise<string | undefined>;
  onNoteAction?: (path: string, action: 'rename' | 'delete' | 'reveal') => void;
}

function coverShape(kind?: MediaKind): 'is-square' | 'is-portrait' | 'is-landscape' {
  if (kind === 'book' || kind === 'film') return 'is-portrait';
  if (kind === 'video') return 'is-landscape';
  return 'is-square';
}

function DocumentIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 2.25h5.25L12.5 5.5v8.25H4z" />
      <path d="M9.25 2.25V5.5h3.25" />
      <path d="M6 8.5h4M6 10.75h3" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 10.5L11 5" />
      <path d="M6.5 5H11v4.5" />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="2.5" width="10" height="11" rx="1.5" />
      <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={open ? { transform: 'rotate(180deg)' } : undefined}
    >
      <path d="M4.5 6.5L8 10l3.5-3.5" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.6 2.9l2.5 2.5-7.4 7.4-3 .5.5-3z" />
      <path d="M9.4 4.1l2.5 2.5" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </svg>
  );
}

function LeadingMark({ item }: { item: ActivityItem }) {
  if (item.cover) {
    return (
      <span className="activity-mark">
        <VaultImage lazy path={item.cover} alt="" className={`activity-cover ${coverShape(item.mediaKind)}`} />
      </span>
    );
  }
  if (item.mediaKind) {
    return (
      <span className="activity-mark">
        <KindMark kind={item.mediaKind} />
      </span>
    );
  }
  if (item.fileKind === 'image' && item.path) {
    return (
      <span className="activity-mark">
        <VaultImage lazy path={item.path} alt="" className="activity-cover is-square" />
      </span>
    );
  }
  if (item.url) {
    return (
      <span className="activity-mark">
        <LinkIcon />
      </span>
    );
  }
  if (item.fileKind === 'attachment' || (item.attachments && item.attachments.length > 0)) {
    return (
      <span className="activity-mark">
        <DocumentIcon />
      </span>
    );
  }
  return (
    <span className="activity-mark">
      <NoteIcon />
    </span>
  );
}

function OpenIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" />
    </svg>
  );
}

const DailyActivityInner = memo(function DailyActivityInner({ projection, vaultRoot, onOpenNote, onAddCapture, focusToken, sectionId, onEditCapture, onDeleteCapture, onRestoreCapture, onNoteAction }: Props) {
  const [kind, setKind] = useState<ActivityKindFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_LIMIT);
  const [expandedId, setExpandedId] = useState<string>();
  const [statusMessage, setStatusMessage] = useState('');
  // One row at a time is edited or has its menu open.
  const [editingId, setEditingId] = useState<string>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; returnFocus?: HTMLElement }>();
  const [lightbox, setLightbox] = useState<{ index: number; returnFocus?: HTMLElement }>();
  const [toast, setToast] = useState<ActivityToastState>();
  const sectionRef = useRef<HTMLDivElement>(null);
  const inspectRefs = useRef(new Map<string, HTMLButtonElement | null>());

  useEffect(() => {
    if (!focusToken) return;
    sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focusToken]);

  const items = useMemo(() => projection?.items ?? [], [projection]);
  const counts = useMemo(() => activityKindCounts(items), [items]);
  const options = useMemo(() => activityFilterOptions(counts), [counts]);
  // A filter whose rows have all gone falls back to the whole day.
  const activeKind: ActivityKindFilter = options.includes(kind) ? kind : 'all';
  const summary = useMemo(() => daySummary(items), [items]);
  const filtered = useMemo(() => filterActivityByKind(items, activeKind), [items, activeKind]);
  const shelfItems = useMemo(() => filtered.filter(onShelf), [filtered]);
  const ledgerItems = useMemo(() => filtered.filter((item) => !onShelf(item)), [filtered]);
  const entries = useMemo(() => lightboxEntries(shelfItems), [shelfItems]);
  const visible = useMemo(() => ledgerItems.slice(0, visibleLimit), [ledgerItems, visibleLimit]);
  const moreLabel = hiddenActivitySummary(ledgerItems, visible.length);

  const noteCount = activeKind !== 'all'
    ? `${filtered.length} of ${counts.all}`
    : counts.all > 0
      ? String(counts.all)
      : undefined;

  const openPrimary = async (item: ActivityItem) => {
    if (item.path) {
      onOpenNote(item.path);
      return;
    }
    if (item.url) {
      try {
        await openExternalUrl(item.url);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    setExpandedId((current) => (current === item.id ? undefined : item.id));
  };

  const copyReference = async (item: ActivityItem) => {
    const value = item.url ?? (item.path ? `[[${item.path.replace(/\.md$/i, '')}]]` : item.title);
    try {
      await navigator.clipboard.writeText(value);
      setStatusMessage(`Copied ${item.url ? 'link' : 'reference'} for ${item.title}.`);
    } catch {
      setStatusMessage('Clipboard is unavailable.');
    }
  };

  const revealInFinder = async (path: string) => {
    if (!vaultRoot) return;
    try {
      await revealFile(vaultRoot, path);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const editable = (item: ActivityItem) => Boolean(item.capture && onEditCapture);
  const deletable = (item: ActivityItem) => Boolean(item.capture && onDeleteCapture);

  const startEdit = (item: ActivityItem) => {
    setExpandedId(undefined);
    setLightbox(undefined);
    setEditingId(item.id);
  };

  const backToRow = (item: ActivityItem) => {
    queueMicrotask(() => inspectRefs.current.get(item.id)?.focus({ preventScroll: true }));
  };

  const dismissToast = useCallback(() => setToast(undefined), []);

  /**
   * Takes a capture out of the daily note at once, and offers Undo for a few seconds: Undo puts its
   * exact lines back where they were. Linked files are never touched, so they stay in the vault.
   */
  const deleteNow = async (item: ActivityItem) => {
    if (!item.capture || !onDeleteCapture) return;
    const deleteKey = `${vaultRoot ?? ''}:${item.id}`;
    if (inFlightCaptureDeletes.has(deleteKey)) return;
    inFlightCaptureDeletes.add(deleteKey);
    setEditingId(undefined);
    setExpandedId(undefined);
    setLightbox(undefined);
    let removed: RemovedCapture | undefined;
    let problem: string | undefined;
    try {
      problem = await onDeleteCapture(item.capture.ref, (taken) => { removed = taken; });
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      inFlightCaptureDeletes.delete(deleteKey);
    }
        if (problem) {
      setStatusMessage(problem);
      setToast({ id: nextToastId(), message: `${item.title} wasn’t deleted. ${problem}` });
      return;
    }
    setStatusMessage(`Deleted ${item.title} from the daily note.`);
    const taken = removed;
    setToast({
      id: nextToastId(),
      message: `Deleted ${item.title}`,
      ...(item.attachments?.length ? { note: 'Its files stay in your vault' } : {}),
      ...(taken && onRestoreCapture
        ? {
            onUndo: () => {
              setToast(undefined);
              void onRestoreCapture(taken).then(
                (failed) => {
                  if (!failed) {
                    setStatusMessage(`Restored ${item.title}.`);
                    return;
                  }
                                    setStatusMessage(failed);
                  setToast({ id: nextToastId(), message: `${item.title} couldn’t be restored. ${failed}` });
                },
                () => undefined,
              );
            },
          }
        : {}),
    });
  };

  /**
   * What a row offers, honest to where it comes from: a capture is edited and deleted in this
   * daily note; a created note opens, renames or goes to the trash through the app's own dialogs;
   * a Library entry opens in its note, where its log lives.
   */
  const menuGroups = (item: ActivityItem): FileMenuAction[][] => {
    const open: FileMenuAction[] = [];
    if (editable(item)) open.push({ label: 'Edit…', run: () => startEdit(item) });
    if (item.url) open.push({ label: 'Open link', run: () => void openPrimary({ ...item, path: undefined }) });
    if (item.path) open.push({ label: item.category === 'shared' ? 'Open file' : 'Open note', run: () => onOpenNote(item.path!) });
    const copy: FileMenuAction[] = [{ label: item.url ? 'Copy URL' : 'Copy link', run: () => void copyReference(item) }];
    if (item.path && vaultRoot) copy.push({ label: 'Reveal in Finder', run: () => void revealInFinder(item.path!) });
    const change: FileMenuAction[] = [];
    if (deletable(item)) change.push({ label: 'Delete', run: () => void deleteNow(item) });
    else if (item.category === 'note' && item.verb === 'Created' && item.path && onNoteAction) {
      change.push({ label: 'Rename note…', run: () => onNoteAction(item.path!, 'rename') });
      change.push({ label: 'Delete note…', run: () => onNoteAction(item.path!, 'delete') });
    }
    return [open, copy, change];
  };

  const openMenu = (item: ActivityItem, event: ReactMouseEvent<HTMLElement>, fromButton = false) => {
    if (!fromButton) {
      // Text fields keep the system's own copy and paste menu.
      if ((event.target as HTMLElement).closest('input, textarea')) return;
      event.preventDefault();
      setMenu({ id: item.id, x: event.clientX, y: event.clientY, returnFocus: inspectRefs.current.get(item.id) ?? (event.target as HTMLElement) });
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ id: item.id, x: rect.right - 180, y: rect.bottom + 6, returnFocus: event.currentTarget });
  };

  const menuItem = menu ? items.find((item) => item.id === menu.id) : undefined;

  const selectKind = (next: ActivityKindFilter) => {
    setKind(next);
    setVisibleLimit(INITIAL_LIMIT);
    setExpandedId(undefined);
  };

  const openEntry = (entry: LightboxEntry) => {
    if (entry.item.shareKind === 'video' || !entry.image) void openPrimary({ ...entry.item, path: undefined });
    else onOpenNote(entry.image);
  };

  const closeLightbox = useCallback(() => setLightbox(undefined), []);
  const stepLightbox = useCallback((index: number) => setLightbox((current) => (current ? { ...current, index } : current)), []);

  const shelfEditing = editingId ? shelfItems.find((item) => item.id === editingId) : undefined;

  const editorFor = (item: ActivityItem) => item.capture && onEditCapture && (
    <CaptureEditor
      key={item.capture.ref.raw}
      fields={item.capture.fields}
      onCancel={() => { setEditingId(undefined); backToRow(item); }}
      onSave={async (edit) => {
        const problem = await onEditCapture(item.capture!.ref, edit);
        if (!problem) {
          setEditingId(undefined);
          setStatusMessage(`Saved ${item.title}.`);
          backToRow(item);
        }
        return problem;
      }}
    />
  );

  const headerActions = onAddCapture && (
    <div className="activity-actions">
      <button type="button" className="nav-chip is-action" data-testid="activity-add-button" onClick={onAddCapture}>
        + Add
      </button>
    </div>
  );

  return (
    <div ref={sectionRef} id={sectionId} className="activity-section" data-testid="daily-activity">
      <Section title="Activity" note={noteCount} action={headerActions} i={7}>
        <div className="sr-only" aria-live="polite" data-testid="activity-live-region">
          {statusMessage}
        </div>
        {summary && (
          <p className="activity-summary" data-testid="activity-summary">
            {summary.lead}{' '}
            {summary.parts.map((part, index) => (
              <span key={part}>
                {index > 0 && (index === summary.parts.length - 1 ? ' and ' : ', ')}
                <b>{part}</b>
              </span>
            ))}
            .
          </p>
        )}
        {options.length > 0 && (
          <div className="activity-pills" role="group" aria-label="Filter activity" data-testid="activity-filter-pills">
            {options.map((option) => (
              <button
                key={option}
                type="button"
                className="nav-chip activity-pill"
                aria-pressed={activeKind === option}
                data-kind={option}
                onClick={() => selectKind(option)}
              >
                {PILL_LABEL[option]}
                <span className="activity-pill-count">{counts[option]}</span>
              </button>
            ))}
          </div>
        )}
        {projection?.ambiguousCaptureHeadings && (
          <p className="activity-empty" role="status">
            This note has more than one Captures heading. Review it in source view before automatic capture writes.
          </p>
        )}
        {shelfItems.length > 0 && (
          <ActivityShelf
            items={shelfItems}
            icons={{ edit: <PencilIcon />, remove: <TrashIcon />, open: <OpenIcon /> }}
            actions={{
              view: (item, opener) => {
                const index = entries.findIndex((entry) => entry.item.id === item.id);
                if (index >= 0) setLightbox({ index, returnFocus: opener });
              },
              open: (item) => void openPrimary(item.category === 'shared' && item.shareKind === 'video' ? { ...item, path: undefined } : item),
              ...(onEditCapture ? { edit: startEdit } : {}),
              ...(onDeleteCapture ? { remove: (item: ActivityItem) => void deleteNow(item) } : {}),
              menu: (item, event) => openMenu(item, event),
            }}
          >
            {shelfEditing && <div className="activity-shelf-editor">{editorFor(shelfEditing)}</div>}
          </ActivityShelf>
        )}
        {filtered.length === 0 && activeKind !== 'all' && (
          <p className="activity-empty" data-testid="activity-empty-filtered">
            No {PILL_LABEL[activeKind].toLowerCase()} on this day.
          </p>
        )}
        {ledgerItems.length > 0 && (
          <>
            <ul className="activity-list" data-testid="activity-list">
              {visible.map((item) => {
                const isExpanded = expandedId === item.id;
                const detailId = `activity-detail-${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                const actionable = Boolean(item.path || item.url);
                return (
                  <li key={item.id} className="activity-entry" data-testid="activity-row" data-category={item.category}
                    onContextMenu={(event) => openMenu(item, event)}>
                    <div
                      className={['activity-row', isExpanded && 'is-expanded', editingId === item.id && 'is-active'].filter(Boolean).join(' ')}
                      onKeyDown={(event) => {
                        if (event.key === ' ' && event.target === event.currentTarget) {
                          event.preventDefault();
                          setExpandedId(isExpanded ? undefined : item.id);
                        } else if (event.key === 'Escape' && isExpanded) {
                          event.preventDefault();
                          setExpandedId(undefined);
                          inspectRefs.current.get(item.id)?.focus();
                        }
                      }}
                    >
                      <LeadingMark item={item} />
                      <div className="activity-main">
                        <button
                          type="button"
                          className={actionable ? 'activity-title-btn' : 'activity-title-btn is-static'}
                          title={item.title}
                          onClick={() => void openPrimary(item)}
                          onKeyDown={(event) => {
                            if (event.key === ' ') {
                              event.preventDefault();
                              setExpandedId(isExpanded ? undefined : item.id);
                            }
                          }}
                        >
                          {item.title}
                        </button>
                        {item.subtitle && (
                          <>
                            <span className="activity-sep" aria-hidden="true">·</span>
                            <span className="activity-subtitle" title={item.subtitle}>{item.subtitle}</span>
                          </>
                        )}
                        <span className="activity-verb-inline">· {item.verb}</span>
                      </div>
                      <span className="activity-verb">{item.verb}</span>
                      <div className="activity-row-actions" role="group" aria-label={`Actions for ${item.title}`}>
                        {editable(item) && (
                          <button type="button" className="activity-row-action" aria-label={`Edit ${item.title}`} title="Edit"
                            onClick={() => startEdit(item)} data-testid="activity-edit-button">
                            <PencilIcon />
                          </button>
                        )}
                        {deletable(item) && (
                          <button type="button" className="activity-row-action is-danger" aria-label={`Delete ${item.title}`} title="Delete"
                            onClick={() => void deleteNow(item)} data-testid="activity-delete-button">
                            <TrashIcon />
                          </button>
                        )}
                        <button type="button" className="activity-row-action" aria-label={`More actions for ${item.title}`} title="More"
                          aria-haspopup="menu" aria-expanded={menu?.id === item.id}
                          onClick={(event) => openMenu(item, event, true)} data-testid="activity-more-button">
                          <MoreIcon />
                        </button>
                      </div>
                      <div className="activity-time-cell">
                        {item.clock ? (
                          <time
                            className={item.clockMismatch ? 'activity-time is-mismatch' : 'activity-time'}
                            dateTime={item.isoTimestamp}
                            title={item.provenanceLabel}
                          >
                            {item.clock}
                          </time>
                        ) : (
                          <span className="sr-only">time unknown</span>
                        )}
                        <button
                          ref={(node) => {
                            inspectRefs.current.set(item.id, node);
                          }}
                          type="button"
                          className="activity-inspect-btn"
                          aria-label={`Details for ${item.title}`}
                          aria-expanded={isExpanded}
                          aria-controls={detailId}
                          data-testid="activity-inspect-button"
                          onClick={() => setExpandedId(isExpanded ? undefined : item.id)}
                        >
                          <ChevronIcon open={isExpanded} />
                        </button>
                      </div>
                    </div>
                    {isExpanded && (
                      <div
                        id={detailId}
                        className="activity-detail"
                        data-testid="activity-detail"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            setExpandedId(undefined);
                            inspectRefs.current.get(item.id)?.focus();
                          }
                        }}
                      >
                        <p className="activity-detail-title">{item.title}</p>
                        {item.caption && <p className="activity-detail-caption">{item.caption}</p>}
                        {item.excerpt && <p className="activity-detail-caption" data-testid="activity-excerpt">{item.excerpt}</p>}
                        {item.fileKind === 'image' && item.path && (
                          <VaultImage path={item.path} alt={item.title} className="activity-detail-preview" />
                        )}
                        <dl className="activity-detail-grid">
                          <dt>Time</dt>
                          <dd>{item.clock ? `${item.clock} · ${item.provenanceLabel}` : item.provenanceLabel}</dd>
                          {item.details.map((detail, idx) => (
                            <div key={`${detail.label}-${idx}`} style={{ display: 'contents' }}>
                              <dt>{detail.label}</dt>
                              <dd>{detail.value}</dd>
                            </div>
                          ))}
                        </dl>
                        {item.attachments && item.attachments.length > 1 && (
                          <ul className="activity-detail-attachments" data-testid="activity-batch-attachments">
                            {item.attachments.map((att, idx) => (
                              <li key={`${att.target}-${idx}`} className="activity-detail-attachment">
                                {att.path ? (
                                  <button type="button" className="activity-title-btn" onClick={() => onOpenNote(att.path!)}>
                                    {att.label}
                                  </button>
                                ) : (
                                  <span className="activity-subtitle">{att.label} (missing)</span>
                                )}
                                {att.path && vaultRoot && (
                                  <button type="button" className="activity-detail-action" onClick={() => void revealInFinder(att.path!)}>
                                    Reveal
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="activity-detail-actions">
                          {item.path && (
                            <button type="button" className="activity-detail-action" onClick={() => onOpenNote(item.path!)}>
                              Open
                            </button>
                          )}
                          {item.url && (
                            <button type="button" className="activity-detail-action" onClick={() => void openPrimary(item)}>
                              Open link
                            </button>
                          )}
                          <button type="button" className="activity-detail-action" onClick={() => void copyReference(item)}>
                            Copy link
                          </button>
                          {item.path && vaultRoot && (
                            <button type="button" className="activity-detail-action" onClick={() => void revealInFinder(item.path!)}>
                              Reveal in Finder
                            </button>
                          )}
                          {editable(item) && (
                            <button type="button" className="activity-detail-action" onClick={() => startEdit(item)}>
                              Edit
                            </button>
                          )}
                          {deletable(item) && (
                            <button type="button" className="activity-detail-action is-danger" onClick={() => void deleteNow(item)}>
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {editingId === item.id && editorFor(item)}
                  </li>
                );
              })}
            </ul>
            {(moreLabel || visibleLimit > INITIAL_LIMIT) && (
              <div className="activity-footer">
                {moreLabel ? (
                  <button
                    type="button"
                    className="activity-more-btn"
                    data-testid="activity-show-more"
                    onClick={() => setVisibleLimit((limit) => limit + BATCH_SIZE)}
                  >
                    {moreLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="activity-more-btn"
                    data-testid="activity-show-less"
                    onClick={() => setVisibleLimit(INITIAL_LIMIT)}
                  >
                    Show fewer
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </Section>
      {menu && menuItem && (
        <FileMenu
          label={`Actions for ${menuItem.title}`}
          x={menu.x}
          y={menu.y}
          testId="activity-menu"
          groups={menuGroups(menuItem)}
          returnFocus={menu.returnFocus}
          onClose={() => setMenu(undefined)}
        />
      )}
      {lightbox && entries.length > 0 && (
        <ActivityLightbox
          entries={entries}
          index={Math.min(lightbox.index, entries.length - 1)}
          onIndex={stepLightbox}
          onClose={closeLightbox}
          onOpen={openEntry}
          returnFocus={lightbox.returnFocus}
          {...(onEditCapture ? { onEdit: (item: ActivityItem) => { if (editable(item)) startEdit(item); } } : {})}
          {...(onDeleteCapture ? { onDelete: (item: ActivityItem) => void deleteNow(item) } : {})}
        />
      )}
      {toast && <ActivityToast key={toast.id} toast={toast} onDismiss={dismissToast} />}
    </div>
  );
});

export const DailyActivitySection = memo(function DailyActivitySection(props: Props) {
  return (
    <ErrorBoundary
      label="Daily activity"
      frame={() => (
        <Section title="Activity" i={7}>
          <p className="activity-empty" role="alert">
            Activity could not be shown for this day.
          </p>
        </Section>
      )}
    >
      <DailyActivityInner {...props} />
    </ErrorBoundary>
  );
});
