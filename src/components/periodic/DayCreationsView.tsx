import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { openExternalUrl } from '../../lib/api';
import { daySummary, type ActivityItem } from '../../lib/dailyActivity';
import type {
  DayCreationLibraryItem,
  DayCreationNoteItem,
  DayCreationsSnapshot,
} from '../../lib/dayCreations';
import { addDays, formatDate, parseDate } from '../../lib/dates';
import { kindSpec } from '../../lib/library';
import { VaultImage } from '../VaultImage';
import { KindMark } from '../library/marks';
import { openClicks } from '../workspace/clicks';
import { ActivityLightbox, PlayIcon } from './ActivityShelf';
import { imagesOf, lightboxEntries, type LightboxEntry } from './shelfModel';
import './periodic.css';
import './dailyActivity.css';
import './dayCreations.css';

type FilterBucket = 'all' | 'notes' | 'library' | 'captures';

const COVER_HEIGHT = 168;
const SYNCED_PAGE = 100;

export interface DayCreationsViewProps {
  dateIso: string;
  todayIso: string;
  dayCreations: DayCreationsSnapshot;
  periodicEnabled?: boolean;
  onNavigateDate: (dateIso: string) => void;
  onOpenNote: (path: string, newTab?: boolean) => void;
  onOpenDay: (date: Date, newTab?: boolean) => void;
  onAddCapture?: (date: Date) => void;
  /** Optional seam connecting to Notebook Navigator `@c:YYYY-MM-DD` filter. */
  onBrowseInNavigator?: (dateIso: string) => void;
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === 'left' ? 'M10 3.5L5.5 8l4.5 4.5' : 'M6 3.5L10.5 8 6 12.5'} />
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

function DocumentIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 2.25h5.25L12.5 5.5v8.25H4z" />
      <path d="M9.25 2.25V5.5h3.25" />
      <path d="M6 8.5h4M6 10.75h3" />
    </svg>
  );
}

function formatShortDay(iso: string): string {
  const parsed = parseDate(iso, 'YYYY-MM-DD');
  return parsed ? formatDate(parsed, 'D MMM') : iso;
}

function isVisualCapture(item: ActivityItem): boolean {
  if (item.shareKind === 'video') return true;
  return item.shareKind === 'photo' && imagesOf(item).length > 0;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'));
}

function NoteCard({
  item,
  leadVisual,
  onOpenNote,
}: {
  item: DayCreationNoteItem;
  leadVisual: boolean;
  onOpenNote: (path: string, newTab?: boolean) => void;
}) {
  const hasImage = Boolean(item.featuredImage);
  const visibleTags = item.tags.slice(0, 3);
  const hasFooter = visibleTags.length > 0 || item.wordCount > 0;

  return (
    <button
      type="button"
      className={`dc-note-card${hasImage ? ' is-visual' : ''}${leadVisual ? ' is-lead' : ''}`}
      data-testid="dc-note-card"
      data-visual={hasImage ? 'true' : 'false'}
      data-wikilink={`/${item.path}`}
      data-dc-card="true"
      {...openClicks((newTab) => onOpenNote(item.path, newTab))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.metaKey) {
          event.preventDefault();
          onOpenNote(item.path, true);
        }
      }}
    >
      <div className="dc-note-content">
        {(item.folder || item.clock) && (
          <div className="dc-note-meta">
            <span className="dc-note-folder">{item.folder ?? ''}</span>
            {item.clock && <time className="dc-note-clock" dateTime={item.isoTimestamp}>{item.clock}</time>}
          </div>
        )}
        <h3 className="dc-note-title">{item.title}</h3>
        {item.excerpt && <p className="dc-note-excerpt">{item.excerpt}</p>}
        {hasFooter && (
          <div className="dc-note-footer">
            {visibleTags.length > 0 && (
              <span className="dc-note-tags">
                {visibleTags.map((tag) => (
                  <span key={tag} className="dc-tag-chip">#{tag}</span>
                ))}
              </span>
            )}
            {item.wordCount > 0 && (
              <span className="dc-word-count">
                {item.wordCount} {item.wordCount === 1 ? 'word' : 'words'}
              </span>
            )}
          </div>
        )}
      </div>
      {item.featuredImage && (
        <div className="dc-note-media">
          <VaultImage lazy path={item.featuredImage} thumbWidth={480} alt="" className="dc-note-img" />
        </div>
      )}
    </button>
  );
}

function LibraryCard({
  item,
  onOpenNote,
}: {
  item: DayCreationLibraryItem;
  onOpenNote: (path: string, newTab?: boolean) => void;
}) {
  const spec = kindSpec(item.kind);
  const coverWidth = Math.round(COVER_HEIGHT * spec.aspect);
  const subtitle = item.maker ? `${item.verb} · ${item.maker}` : item.verb;

  return (
    <button
      type="button"
      className="dc-lib-card"
      style={{ width: Math.max(coverWidth, 128) }}
      data-testid="dc-library-card"
      data-kind={item.kind}
      data-wikilink={`/${item.path}`}
      data-dc-card="true"
      {...openClicks((newTab) => onOpenNote(item.path, newTab))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.metaKey) {
          event.preventDefault();
          onOpenNote(item.path, true);
        }
      }}
    >
      <div className="dc-lib-stage" style={{ width: coverWidth, height: COVER_HEIGHT }}>
        {item.cover ? (
          <VaultImage lazy path={item.cover} thumbWidth={360} alt="" className="dc-lib-img" />
        ) : (
          <span className="dc-lib-fallback" aria-hidden="true">
            <KindMark kind={item.kind} />
          </span>
        )}
        <span className="dc-lib-kind-pill" aria-hidden="true">
          <KindMark kind={item.kind} />
        </span>
        {item.rating !== undefined && (
          <span className="dc-lib-rating-pill" aria-label={`Rated ${item.rating}`}>
            {item.rating}
          </span>
        )}
      </div>
      <div className="dc-lib-caption">
        <span className="dc-lib-title">{item.title}</span>
        <span className="dc-lib-meta">{subtitle}</span>
      </div>
    </button>
  );
}

/**
 * Full editorial "Created on <Date>" visual showcase inside epiZen's 1000px periodic frame.
 * Zero backdrop-filter; supports keyboard navigation, conditional bucket filtering, ActivityLightbox
 * stepping for visual captures, Track A `data-wikilink` chaining, and optional Navigator handoff.
 */
export function DayCreationsView({
  dateIso,
  todayIso,
  dayCreations,
  periodicEnabled = true,
  onNavigateDate,
  onOpenNote,
  onOpenDay,
  onAddCapture,
  onBrowseInNavigator,
}: DayCreationsViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [selectedFilter, setSelectedFilter] = useState<FilterBucket>('all');
  const [syncedPage, setSyncedPage] = useState<{ date: string; limit: number }>();
  const [lightbox, setLightbox] = useState<{ dateIso: string; index: number; returnFocus?: HTMLElement } | undefined>(undefined);

  const parsedDate = useMemo(
    () => parseDate(dateIso, 'YYYY-MM-DD') ?? parseDate(todayIso, 'YYYY-MM-DD') ?? new Date(),
    [dateIso, todayIso],
  );
  // Text-only changes invalidate this day's preview without replacing the calendar summary object.
  const hydrated = dayCreations.hydrateDayCreations(dateIso);
  const prevActiveDay = useMemo(() => dayCreations.getAdjacentActiveDay(dateIso, -1), [dayCreations, dateIso]);
  const nextActiveDay = useMemo(() => dayCreations.getAdjacentActiveDay(dateIso, 1), [dayCreations, dateIso]);
  const narrative = useMemo(() => daySummary(hydrated.activityItems), [hydrated.activityItems]);

  const { summary, notes, library, captures } = hydrated;

  const filterPills = useMemo(() => {
    const present: { key: FilterBucket; label: string; count: number; shortcut: string }[] = [];
    if (notes.length > 0) present.push({ key: 'notes', label: 'Notes', count: notes.length, shortcut: '2' });
    if (library.length > 0) present.push({ key: 'library', label: 'Library', count: library.length, shortcut: '3' });
    if (captures.length > 0) present.push({ key: 'captures', label: 'Captures', count: captures.length, shortcut: '4' });
    if (present.length < 2) return [];
    return [{ key: 'all' as const, label: 'All', count: summary.total, shortcut: '1' }, ...present];
  }, [notes.length, library.length, captures.length, summary.total]);

  const activeFilter: FilterBucket = filterPills.some((pill) => pill.key === selectedFilter) ? selectedFilter : 'all';

  const showNotes = (activeFilter === 'all' || activeFilter === 'notes') && notes.length > 0;
  const showLibrary = (activeFilter === 'all' || activeFilter === 'library') && library.length > 0;
  const showCaptures = (activeFilter === 'all' || activeFilter === 'captures') && captures.length > 0;

  const visualCaptures = useMemo(() => captures.filter(isVisualCapture), [captures]);
  const rowCaptures = useMemo(() => captures.filter((item) => !isVisualCapture(item)), [captures]);
  const boxEntries = useMemo(() => lightboxEntries(visualCaptures), [visualCaptures]);
  const activeLightbox = lightbox && lightbox.dateIso === dateIso ? lightbox : undefined;

  const firstVisualNoteId = useMemo(() => notes.find((n) => Boolean(n.featuredImage))?.id, [notes]);
  const syncedLimit = syncedPage?.date === dateIso ? syncedPage.limit : 0;
  const bulkExpanded = syncedLimit > 0;
  const nextCount = Math.min(SYNCED_PAGE, summary.bulkImportedNotes - syncedLimit);

  const stepDay = useCallback(
    (delta: -1 | 1) => {
      onNavigateDate(formatDate(addDays(parsedDate, delta), 'YYYY-MM-DD'));
    },
    [onNavigateDate, parsedDate],
  );

  const openVisualCapture = (item: ActivityItem, opener: HTMLElement) => {
    const idx = boxEntries.findIndex((entry) => entry.item.id === item.id);
    if (idx >= 0) {
      setLightbox({ dateIso, index: idx, returnFocus: opener });
      return;
    }
    if (item.url) {
      void openExternalUrl(item.url).catch(() => undefined);
    } else if (item.path) {
      onOpenNote(item.path, false);
    }
  };

  const openLightboxEntry = (entry: LightboxEntry) => {
    const { item } = entry;
    if (item.url && item.shareKind === 'video') {
      void openExternalUrl(item.url).catch(() => undefined);
      return;
    }
    if (entry.image) {
      setLightbox(undefined);
      onOpenNote(entry.image, false);
      return;
    }
    if (item.path) {
      setLightbox(undefined);
      onOpenNote(item.path, false);
    }
  };

  const openRowCapture = (item: ActivityItem, newTab: boolean) => {
    if (item.path) {
      onOpenNote(item.path, newTab);
      return;
    }
    if (item.url) {
      void openExternalUrl(item.url).catch(() => undefined);
      return;
    }
    if (periodicEnabled) {
      onOpenDay(parsedDate, newTab);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented
        || activeLightbox
        || isTypingTarget(event.target)
        || document.querySelector('[aria-modal="true"], [data-recording-shortcut="true"], [data-hover-popover-depth]')
      ) {
        return;
      }
      const container = rootRef.current;
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (activeEl && activeEl !== document.body && container && !container.contains(activeEl)) {
        return;
      }

      // ⌥← / ⌥→ jump across active days
      if (event.altKey && !event.metaKey && !event.ctrlKey) {
        if (event.key === 'ArrowLeft' && prevActiveDay) {
          event.preventDefault();
          onNavigateDate(prevActiveDay);
          return;
        }
        if (event.key === 'ArrowRight' && nextActiveDay) {
          event.preventDefault();
          onNavigateDate(nextActiveDay);
          return;
        }
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === '[') {
        event.preventDefault();
        stepDay(-1);
        return;
      }
      if (event.key === ']') {
        event.preventDefault();
        stepDay(1);
        return;
      }

      // 1-4 switch conditional filter pills when toolbar is visible
      if (filterPills.length > 0 && ['1', '2', '3', '4'].includes(event.key)) {
        const keyMap: Record<string, FilterBucket> = { '1': 'all', '2': 'notes', '3': 'library', '4': 'captures' };
        const wanted = keyMap[event.key];
        if (wanted && filterPills.some((pill) => pill.key === wanted)) {
          event.preventDefault();
          setSelectedFilter(wanted);
          return;
        }
      }

      // Arrow keys step focus cleanly across showcase cards
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        const container = rootRef.current;
        if (!container) return;
        const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-dc-card="true"]'));
        if (cards.length === 0) return;
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const currentIdx = activeEl ? cards.indexOf(activeEl) : -1;
        if (currentIdx === -1 && activeEl && !container.contains(activeEl) && activeEl !== document.body) {
          return;
        }
        event.preventDefault();
        const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = currentIdx === -1
          ? (delta > 0 ? 0 : cards.length - 1)
          : (currentIdx + delta + cards.length) % cards.length;
        cards[nextIdx]?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLightbox, filterPills, nextActiveDay, onNavigateDate, prevActiveDay, stepDay]);

  const headingDate = formatDate(parsedDate, 'dddd, D MMMM YYYY');

  return (
    <div ref={rootRef} className="periodic-frame day-creations" data-testid="day-creations-view" data-date={dateIso}>
      <header className="dc-header">
        <div className="dc-topbar">
          <div className="dc-stepper" role="group" aria-label="Change day">
            <button
              type="button"
              className="dc-step-btn"
              aria-label="Previous day"
              title={prevActiveDay ? `Previous day ([) · ⌥← to ${formatShortDay(prevActiveDay)}` : 'Previous day ([)'}
              data-testid="dc-prev-day"
              onClick={(event) => {
                if (event.altKey && prevActiveDay) onNavigateDate(prevActiveDay);
                else stepDay(-1);
              }}
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              className={`dc-step-today${dateIso === todayIso ? ' is-current' : ''}`}
              data-testid="dc-today"
              onClick={() => onNavigateDate(todayIso)}
            >
              Today
            </button>
            <button
              type="button"
              className="dc-step-btn"
              aria-label="Next day"
              title={nextActiveDay ? `Next day (]) · ⌥→ to ${formatShortDay(nextActiveDay)}` : 'Next day (])'}
              data-testid="dc-next-day"
              onClick={(event) => {
                if (event.altKey && nextActiveDay) onNavigateDate(nextActiveDay);
                else stepDay(1);
              }}
            >
              <Chevron dir="right" />
            </button>
          </div>

          <div className="dc-actions">
            {periodicEnabled && (
              <button
                type="button"
                className={`nav-chip${summary.hasDailyNote ? '' : ' is-missing'}`}
                data-testid="dc-open-daily"
                {...openClicks((newTab) => onOpenDay(parsedDate, newTab))}
              >
                {summary.hasDailyNote ? 'Open daily note' : 'Create daily note'}
              </button>
            )}
            {periodicEnabled && onAddCapture && (
              <button
                type="button"
                className="nav-chip is-action"
                data-testid="dc-add-capture"
                onClick={() => onAddCapture(parsedDate)}
              >
                + Capture to day
              </button>
            )}
            {onBrowseInNavigator && (
              <button
                type="button"
                className="nav-chip"
                data-testid="dc-browse-navigator"
                onClick={() => onBrowseInNavigator(dateIso)}
              >
                Browse in Navigator
              </button>
            )}
          </div>
        </div>

        <h1 className="dc-title" data-testid="dc-title">{headingDate}</h1>
        {narrative && <p className="dc-summary" data-testid="dc-summary">{narrative.text}</p>}

        {filterPills.length > 0 && (
          <div className="dc-filters" role="toolbar" aria-label="Filter creations" data-testid="dc-filters">
            {filterPills.map((pill) => {
              const active = activeFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  className={`nav-chip dc-filter-pill${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  data-testid={`dc-filter-${pill.key}`}
                  onClick={() => setSelectedFilter(pill.key)}
                >
                  <span>{pill.label}</span>
                  <span className="dc-pill-count">{pill.count}</span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      {summary.total === 0 ? (
        <section className="dc-empty" data-testid="dc-empty">
          <p className="dc-empty-copy">Nothing recorded as created on this day.</p>
          <div className="dc-empty-actions">
            {periodicEnabled && (
              <button
                type="button"
                className={`nav-chip${summary.hasDailyNote ? '' : ' is-missing'}`}
                {...openClicks((newTab) => onOpenDay(parsedDate, newTab))}
              >
                {summary.hasDailyNote ? 'Open daily note' : 'Create daily note'}
              </button>
            )}
            {prevActiveDay && (
              <button
                type="button"
                className="nav-chip"
                data-testid="dc-jump-prev-active"
                onClick={() => onNavigateDate(prevActiveDay)}
              >
                Jump to previous active day ({formatShortDay(prevActiveDay)})
              </button>
            )}
            {nextActiveDay && (
              <button
                type="button"
                className="nav-chip"
                data-testid="dc-jump-next-active"
                onClick={() => onNavigateDate(nextActiveDay)}
              >
                Jump to next active day ({formatShortDay(nextActiveDay)})
              </button>
            )}
          </div>
        </section>
      ) : (
        <div className="dc-sections">
          {showNotes && (
            <section className="dc-section" aria-labelledby="dc-heading-notes" data-testid="dc-section-notes">
              <div className="dc-section-head">
                <h2 id="dc-heading-notes">Notes</h2>
                <span className="dc-section-count">{notes.length}</span>
              </div>
              <div className="dc-notes-grid">
                {notes.map((item) => (
                  <NoteCard
                    key={item.id}
                    item={item}
                    leadVisual={item.id === firstVisualNoteId}
                    onOpenNote={onOpenNote}
                  />
                ))}
              </div>
            </section>
          )}

          {showLibrary && (
            <section className="dc-section" aria-labelledby="dc-heading-library" data-testid="dc-section-library">
              <div className="dc-section-head">
                <h2 id="dc-heading-library">Library</h2>
                <span className="dc-section-count">{library.length}</span>
              </div>
              <div className="dc-lib-shelf">
                {library.map((item) => (
                  <LibraryCard key={item.id} item={item} onOpenNote={onOpenNote} />
                ))}
              </div>
            </section>
          )}

          {showCaptures && (
            <section className="dc-section" aria-labelledby="dc-heading-captures" data-testid="dc-section-captures">
              <div className="dc-section-head">
                <h2 id="dc-heading-captures">Captures</h2>
                <span className="dc-section-count">{captures.length}</span>
              </div>

              {visualCaptures.length > 0 && (
                <div className="dc-captures-media">
                  {visualCaptures.map((item) => {
                    const photos = imagesOf(item);
                    const isVideo = item.shareKind === 'video';
                    return (
                      <figure key={item.id} className="dc-capture-figure" data-testid="dc-capture-visual">
                        <button
                          type="button"
                          className={`dc-capture-stage${isVideo ? ' is-video' : ' is-photo'}`}
                          aria-label={`View ${item.title}`}
                          data-dc-card="true"
                          onClick={(event) => openVisualCapture(item, event.currentTarget)}
                        >
                          {isVideo ? (
                            item.thumb ? (
                              <VaultImage lazy path={item.thumb} thumbWidth={480} alt="" className="dc-capture-img" />
                            ) : (
                              <span className="dc-video-fallback">
                                <span className="dc-video-site">{item.video?.site === 'vimeo' ? 'Vimeo' : 'YouTube'}</span>
                                <span className="dc-video-name">{item.title}</span>
                              </span>
                            )
                          ) : (
                            <VaultImage lazy path={photos[0]!} thumbWidth={480} alt="" className="dc-capture-img" />
                          )}
                          {isVideo && (
                            <span className="dc-capture-play" aria-hidden="true">
                              <PlayIcon />
                            </span>
                          )}
                          {photos.length > 1 && (
                            <span className="dc-capture-badge">+{photos.length - 1}</span>
                          )}
                        </button>
                        <figcaption className="dc-capture-caption">
                          <span className="dc-capture-title">{item.title}</span>
                          <span className="dc-capture-meta">
                            {[item.channel ?? item.subtitle, item.clock].filter(Boolean).join(' · ')}
                          </span>
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              )}

              {rowCaptures.length > 0 && (
                <ul className="dc-captures-rows">
                  {rowCaptures.map((item) => {
                    const wikilink = item.fileKind === 'note' && item.path ? `/${item.path}` : undefined;
                    return (
                      <li key={item.id} className="dc-capture-row-item">
                        <button
                          type="button"
                          className="dc-capture-row"
                          data-testid="dc-capture-row"
                          data-dc-card="true"
                          {...(wikilink ? { 'data-wikilink': wikilink } : {})}
                          {...openClicks((newTab) => openRowCapture(item, newTab))}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && event.metaKey) {
                              event.preventDefault();
                              openRowCapture(item, true);
                            }
                          }}
                        >
                          <span className="dc-capture-lead">
                            {item.url ? <LinkIcon /> : item.attachments?.length ? <DocumentIcon /> : <NoteIcon />}
                          </span>
                          <span className="dc-capture-body">
                            <span className="dc-capture-row-title">{item.title}</span>
                            {(item.caption || item.subtitle) && (
                              <span className="dc-capture-row-sub">{item.caption ?? item.subtitle}</span>
                            )}
                            {item.tags && item.tags.length > 0 && (
                              <span className="dc-capture-row-tags">
                                {item.tags.slice(0, 3).map((tag) => (
                                  <span key={tag} className="dc-tag-chip">#{tag}</span>
                                ))}
                              </span>
                            )}
                          </span>
                          {item.clock && <time className="dc-note-clock" dateTime={item.isoTimestamp}>{item.clock}</time>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {summary.bulkImportedNotes > 0 && (
        <footer className="dc-bulk-footer" data-testid="dc-bulk-disclosure">
          <button
            type="button"
            className="dc-bulk-toggle"
            aria-expanded={bulkExpanded}
            data-testid="dc-bulk-toggle"
            onClick={() => setSyncedPage(bulkExpanded ? undefined : { date: dateIso, limit: SYNCED_PAGE })}
          >
            <span>
              {summary.bulkImportedNotes} {summary.bulkImportedNotes === 1 ? 'note' : 'notes'} synced to disk on this date
            </span>
            <span className="dc-bulk-action">{bulkExpanded ? 'Hide' : 'Show'}</span>
          </button>
          {bulkExpanded && (
            <ul className="dc-bulk-list" data-testid="dc-bulk-list">
              {hydrated.bulkImportedNotes.slice(0, syncedLimit).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="dc-bulk-row"
                    data-wikilink={`/${item.path}`}
                    {...openClicks((newTab) => onOpenNote(item.path, newTab))}
                  >
                    <span className="dc-bulk-title">{item.title}</span>
                    {item.folder && <span className="dc-bulk-folder">{item.folder}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {bulkExpanded && nextCount > 0 && (
            <button type="button" className="dc-bulk-toggle"
              onClick={() => setSyncedPage({ date: dateIso, limit: syncedLimit + SYNCED_PAGE })}>
              Show {nextCount} more synced {nextCount === 1 ? 'note' : 'notes'}
            </button>
          )}
        </footer>
      )}

      {activeLightbox && boxEntries.length > 0 && (
        <ActivityLightbox
          entries={boxEntries}
          index={activeLightbox.index}
          onIndex={(next) => setLightbox((prev) => (prev ? { ...prev, index: next } : prev))}
          onClose={() => setLightbox(undefined)}
          onOpen={openLightboxEntry}
          returnFocus={activeLightbox.returnFocus}
        />
      )}
    </div>
  );
}
