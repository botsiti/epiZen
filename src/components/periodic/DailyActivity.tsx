import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { openExternalUrl, revealFile } from '../../lib/api';
import {
  filterDailyActivity,
  hiddenActivitySummary,
  type ActivityFilter,
  type ActivityItem,
  type DailyActivityProjection,
} from '../../lib/dailyActivity';
import type { MediaKind } from '../../lib/library';
import { ErrorBoundary } from '../ErrorBoundary';
import { KindMark } from '../library/marks';
import { VaultImage } from '../VaultImage';
import { Section } from './parts';
import './dailyActivity.css';

const INITIAL_LIMIT = 6;
const BATCH_SIZE = 12;

interface Props {
  projection?: DailyActivityProjection;
  vaultRoot?: string;
  onOpenNote: (path: string) => void;
  onAddCapture?: () => void;
  focusToken?: number;
  sectionId?: string;
  compactHeader?: boolean;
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

function filterLabel(filter: ActivityFilter): string | undefined {
  if (filter.category === 'all') return undefined;
  if (filter.category === 'shared') return 'Shared';
  if (filter.category === 'note') return 'Notes';
  if (filter.libraryAction === 'logged') return 'Library · Logged';
  if (filter.libraryAction === 'added') return 'Library · Added';
  return 'Library';
}

function DailyActivityInner({ projection, vaultRoot, onOpenNote, onAddCapture, focusToken, sectionId }: Props) {
  const [filter, setFilter] = useState<ActivityFilter>({ category: 'all' });
  const [filterOpen, setFilterOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_LIMIT);
  const [expandedId, setExpandedId] = useState<string>();
  const [statusMessage, setStatusMessage] = useState('');
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const filterWrapRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const inspectRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const popoverId = useId();

  useEffect(() => {
    if (!focusToken) return;
    sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focusToken]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!filterWrapRef.current?.contains(event.target as Node)) setFilterOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFilterOpen(false);
        filterButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [filterOpen]);

  const items = useMemo(() => projection?.items ?? [], [projection]);
  const filtered = useMemo(() => filterDailyActivity(items, filter), [items, filter]);
  const visible = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const activeFilterName = filterLabel(filter);
  const moreLabel = hiddenActivitySummary(filtered, visible.length);

  const counts = projection?.counts ?? { all: 0, shared: 0, note: 0, library: 0 };
  const noteCount = activeFilterName
    ? `${filtered.length} of ${counts.all} · ${activeFilterName}`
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

  const selectFilter = (next: ActivityFilter) => {
    setFilter(next);
    setVisibleLimit(INITIAL_LIMIT);
    setExpandedId(undefined);
    if (next.category !== 'library') {
      setFilterOpen(false);
      filterButtonRef.current?.focus();
    }
  };

  const headerActions = (
    <div className="activity-actions">
      {counts.all > 0 && (
        <div className="activity-filter-wrap" ref={filterWrapRef}>
          <button
            ref={filterButtonRef}
            type="button"
            className={activeFilterName ? 'nav-chip is-action' : 'nav-chip'}
            aria-haspopup="menu"
            aria-expanded={filterOpen}
            aria-controls={filterOpen ? popoverId : undefined}
            data-testid="activity-filter-button"
            onClick={() => setFilterOpen((open) => !open)}
          >
            {activeFilterName ? `Filter: ${activeFilterName}` : 'Filter'}
          </button>
          {filterOpen && (
            <div id={popoverId} className="activity-popover" role="menu" aria-label="Filter activity" data-testid="activity-filter-menu">
              <div className="activity-popover-group">
                {(
                  [
                    ['all', 'All', counts.all],
                    ['shared', 'Shared', counts.shared],
                    ['note', 'Notes', counts.note],
                    ['library', 'Library', counts.library],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={filter.category === key}
                    className={filter.category === key ? 'activity-popover-item is-selected' : 'activity-popover-item'}
                    onClick={() => selectFilter(key === 'library' ? { category: 'library', libraryAction: 'all' } : { category: key })}
                  >
                    <span>{label}</span>
                    <span className="activity-popover-count">{count}</span>
                  </button>
                ))}
              </div>
              {filter.category === 'library' && (
                <>
                  <div className="activity-popover-divider" />
                  <span className="activity-popover-label">Library kind</span>
                  <div className="activity-popover-group">
                    {(
                      [
                        ['all', 'All Library'],
                        ['logged', 'Logged'],
                        ['added', 'Added'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        role="menuitemradio"
                        aria-checked={(filter.libraryAction ?? 'all') === mode}
                        className={(filter.libraryAction ?? 'all') === mode ? 'activity-popover-item is-selected' : 'activity-popover-item'}
                        onClick={() => {
                          setFilter({ category: 'library', libraryAction: mode });
                          setVisibleLimit(INITIAL_LIMIT);
                          setFilterOpen(false);
                          filterButtonRef.current?.focus();
                        }}
                      >
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {onAddCapture && (
        <button type="button" className="nav-chip is-action" data-testid="activity-add-button" onClick={onAddCapture}>
          + Add
        </button>
      )}
    </div>
  );

  return (
    <div ref={sectionRef} id={sectionId} className="activity-section" data-testid="daily-activity">
      <Section title="Activity" note={noteCount} action={headerActions} i={7}>
        <div className="sr-only" aria-live="polite" data-testid="activity-live-region">
          {statusMessage}
        </div>
        {projection?.ambiguousCaptureHeadings && (
          <p className="activity-empty" role="status">
            This note has more than one Captures heading. Review it in source view before automatic capture writes.
          </p>
        )}
        {filtered.length === 0 ? (
          activeFilterName ? (
            <p className="activity-empty" data-testid="activity-empty-filtered">
              No {activeFilterName.toLowerCase()} activity on this day.
            </p>
          ) : null
        ) : (
          <>
            <ul className="activity-list" data-testid="activity-list">
              {visible.map((item) => {
                const isExpanded = expandedId === item.id;
                const detailId = `activity-detail-${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                const actionable = Boolean(item.path || item.url);
                return (
                  <li key={item.id} className="activity-entry" data-testid="activity-row" data-category={item.category}>
                    <div
                      className={isExpanded ? 'activity-row is-expanded' : 'activity-row'}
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
                        </div>
                      </div>
                    )}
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
    </div>
  );
}

export function DailyActivitySection(props: Props) {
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
}
