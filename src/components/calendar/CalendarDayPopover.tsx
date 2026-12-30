import { useLayoutEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { openExternalUrl } from '../../lib/api';
import type { ActivityItem } from '../../lib/dailyActivity';
import type {
  DayCreationLibraryItem,
  DayCreationNoteItem,
  HydratedDayCreations,
} from '../../lib/dayCreations';
import { formatDate, parseDate } from '../../lib/dates';
import type { MediaKind } from '../../lib/library';
import { Layer } from '../Layer';
import { VaultImage } from '../VaultImage';
import { KindMark } from '../library/marks';
import { openClicks } from '../workspace/clicks';
import { imagesOf } from '../periodic/shelfModel';
import type { CalendarHoverAnchor } from './useCalendarDayHover';
import './calendarDayPopover.css';

const MAX_PREVIEW_ROWS = 6;
const CARD_WIDTH = 340;
const EDGE_MARGIN = 12;
const GAP = 10;

interface Props {
  anchor: CalendarHoverAnchor;
  placement: 'right' | 'below';
  hydrated: HydratedDayCreations;
  onMouseEnter: () => void;
  onMouseLeave: (event?: ReactMouseEvent<HTMLDivElement>) => void;
  onClose: () => void;
  onTogglePin?: () => void;
  onBrowseNotes?: (dateIso: string) => void;
  onOpenNote?: (path: string, newTab?: boolean) => void;
  onOpenDay?: (date: Date, newTab?: boolean) => void;
  onOpenCreations?: (dateIso: string, newTab?: boolean) => void;
}

type PreviewRow =
  | { kind: 'note'; id: string; timestamp?: number; sortOrder: number; item: DayCreationNoteItem }
  | { kind: 'library'; id: string; timestamp?: number; sortOrder: number; item: DayCreationLibraryItem }
  | { kind: 'capture'; id: string; timestamp?: number; sortOrder: number; item: ActivityItem };

function coverShape(kind: MediaKind): 'is-square' | 'is-portrait' | 'is-landscape' {
  if (kind === 'book' || kind === 'film') return 'is-portrait';
  if (kind === 'video') return 'is-landscape';
  return 'is-square';
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9" />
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

function LinkIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 10.5L11 5" />
      <path d="M6.5 5H11v4.5" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
      <path d="M5 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L5.9 2.9a.6.6 0 0 0-.9.5z" />
    </svg>
  );
}

function buildPreviewRows(hydrated: HydratedDayCreations): PreviewRow[] {
  const rows: PreviewRow[] = [];
  let idx = 0;
  for (const item of hydrated.library) {
    rows.push({ kind: 'library', id: item.id, timestamp: item.timestamp, sortOrder: idx++, item });
  }
  for (const item of hydrated.notes) {
    rows.push({ kind: 'note', id: item.id, timestamp: item.timestamp, sortOrder: idx++, item });
  }
  for (const item of hydrated.captures) {
    rows.push({ kind: 'capture', id: item.id, timestamp: item.timestamp, sortOrder: idx++, item });
  }
  rows.sort((a, b) => {
    if (a.timestamp !== undefined && b.timestamp !== undefined) {
      if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
    } else if (a.timestamp !== undefined || b.timestamp !== undefined) {
      return a.timestamp !== undefined ? -1 : 1;
    }
    return a.sortOrder - b.sortOrder;
  });
  return rows.slice(0, MAX_PREVIEW_ROWS);
}

/**
 * Calm floating day preview card portaled via `<Layer>` (zero `backdrop-filter`, opaque composite
 * surface). Anchors right of the sidebar mini-calendar or below CalendarView day headers.
 */
export function CalendarDayPopover({
  anchor,
  placement,
  hydrated,
  onMouseEnter,
  onMouseLeave,
  onClose,
  onTogglePin,
  onBrowseNotes,
  onOpenNote,
  onOpenDay,
  onOpenCreations,
}: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const parsedDate = useMemo(() => parseDate(hydrated.dateIso, 'YYYY-MM-DD'), [hydrated.dateIso]);
  const rows = useMemo(() => buildPreviewRows(hydrated), [hydrated]);

  const dateShort = parsedDate ? formatDate(parsedDate, 'D MMM YYYY') : hydrated.dateIso;
  const dateLong = parsedDate ? formatDate(parsedDate, 'D MMMM YYYY') : hydrated.dateIso;
  const weekday = parsedDate ? formatDate(parsedDate, 'ddd') : '';
  const { summary, dailyNotePath } = hydrated;

  const summaryLabel = summary.total > 0
    ? `${summary.total} created`
    : summary.hasDailyNote
      ? 'Daily note'
      : summary.bulkImportedNotes > 0
        ? `${summary.bulkImportedNotes} synced`
        : '';

  useLayoutEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const bounds = anchor.containerRect ?? anchor.anchorRect;
    const availableRight = vw - bounds.right - GAP - EDGE_MARGIN;
    const width = Math.min(CARD_WIDTH, vw - EDGE_MARGIN * 2,
      placement === 'right' && availableRight >= 270 ? availableRight : CARD_WIDTH);
    // Size before measuring. A wide sidebar on a small display can leave
    // less than 340px on the right, but the preview must not cover other dates.
    node.style.width = width + 'px';
    const below = vh - EDGE_MARGIN - anchor.anchorRect.bottom - 6;
    const above = anchor.anchorRect.top - EDGE_MARGIN - 6;
    node.style.maxHeight = placement === 'below' ? Math.max(168, below, above) + 'px' : '';
    const height = node.offsetHeight || 220;

    let left: number;
    let top: number;
    if (placement === 'right') {
      left = availableRight >= width ? bounds.right + GAP : Math.max(EDGE_MARGIN, bounds.left - width - GAP);
      top = Math.min(Math.max(EDGE_MARGIN, anchor.anchorRect.top - 8), Math.max(EDGE_MARGIN, vh - height - EDGE_MARGIN));
    } else {
      const centered = anchor.anchorRect.left + anchor.anchorRect.width / 2 - width / 2;
      left = Math.min(Math.max(EDGE_MARGIN, centered), Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN));
      top = below >= height || below >= above
        ? anchor.anchorRect.bottom + 6
        : Math.max(EDGE_MARGIN, anchor.anchorRect.top - height - 6);
    }

    node.style.left = `${Math.round(left)}px`;
    node.style.top = Math.round(top) + 'px';
    if (anchor.focusPreview) {
      node.querySelector<HTMLElement>('.cal-pop-row, .cal-pop-footer')?.focus({ preventScroll: true });
    }
  }, [anchor, placement, rows.length, summary.total]);

  const openNoteAndClose = (path: string, newTab: boolean) => {
    onClose();
    onOpenNote?.(path, newTab);
  };

  const openCreationsAndClose = (newTab: boolean) => {
    onClose();
    onOpenCreations?.(hydrated.dateIso, newTab);
  };

  const openCaptureAndClose = (item: ActivityItem, newTab: boolean) => {
    onClose();
    if (item.path && item.fileKind === 'note') {
      onOpenNote?.(item.path, newTab);
      return;
    }
    if (item.url && !item.path) {
      void openExternalUrl(item.url).catch(() => undefined);
      return;
    }
    if (onOpenCreations) {
      onOpenCreations(hydrated.dateIso, newTab);
      return;
    }
    if (parsedDate) onOpenDay?.(parsedDate, newTab);
  };

  return (
    <Layer>
      <div
        ref={cardRef}
        className={`calendar-day-popover is-${placement}`}
        role="region"
        aria-label={`Creations on ${dateLong}`}
        data-testid="calendar-day-popover"
        data-date={hydrated.dateIso}
        data-pinned={Boolean(anchor.pinned)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          event.preventDefault();
          buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <div className="cal-pop-head">
          <div className="cal-pop-date-group">
            <span className="cal-pop-date">{dateShort}</span>
            {weekday && <span className="cal-pop-weekday">{weekday}</span>}
          </div>
          <div className="cal-pop-head-right">
            {summaryLabel && (summary.total > 0 || !summary.hasDailyNote) && <span className="cal-pop-count">{summaryLabel}</span>}
            {onTogglePin && (
              <button
                type="button"
                className="cal-pop-expand"
                aria-label={anchor.pinned ? 'Unpin day preview' : 'Pin day preview'}
                aria-pressed={Boolean(anchor.pinned)}
                title={anchor.pinned ? 'Unpin preview (Esc closes)' : 'Pin preview (Shift)'}
                onClick={onTogglePin}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25" aria-hidden="true">
                  <path d="m9 2 5 5m-6-4 5 5-3 1-2 3-4-4 3-2zM6 10l-4 4" />
                </svg>
              </button>
            )}
            {onOpenCreations && (
              <button
                type="button"
                className="cal-pop-expand"
                aria-label={`View all from ${dateLong}`}
                title="View all from this day (⌘⇧Click or ⌥Click)"
                data-testid="calendar-popover-expand"
                {...openClicks((newTab) => openCreationsAndClose(newTab))}
              >
                <ExpandIcon />
              </button>
            )}
          </div>
        </div>

        <div className="cal-pop-list" role="list">
          {rows.map((row) => {
            if (row.kind === 'note') {
              const { item } = row;
              return (
                <button
                  key={row.id}
                  type="button"
                  role="listitem"
                  className="cal-pop-row"
                  data-testid="calendar-popover-row"
                  data-kind="note"
                  data-wikilink={`/${item.path}`}
                  {...openClicks((newTab) => openNoteAndClose(item.path, newTab))}
                >
                  <span className="cal-pop-lead">
                    {item.featuredImage ? (
                      <VaultImage path={item.featuredImage} thumbWidth={64} alt="" className="cal-pop-thumb is-square" />
                    ) : (
                      <NoteIcon />
                    )}
                  </span>
                  <span className="cal-pop-body">
                    <span className="cal-pop-title">{item.title}</span>
                    {item.folder && <span className="cal-pop-meta">{item.folder}</span>}
                  </span>
                  {item.clock && <span className="cal-pop-trail">{item.clock}</span>}
                </button>
              );
            }

            if (row.kind === 'library') {
              const { item } = row;
              return (
                <button
                  key={row.id}
                  type="button"
                  role="listitem"
                  className="cal-pop-row"
                  data-testid="calendar-popover-row"
                  data-kind="library"
                  data-wikilink={`/${item.path}`}
                  {...openClicks((newTab) => openNoteAndClose(item.path, newTab))}
                >
                  <span className="cal-pop-lead">
                    {item.cover ? (
                      <VaultImage path={item.cover} thumbWidth={64} alt="" className={`cal-pop-thumb ${coverShape(item.kind)}`} />
                    ) : (
                      <KindMark kind={item.kind} />
                    )}
                  </span>
                  <span className="cal-pop-body">
                    <span className="cal-pop-title">{item.title}</span>
                    <span className="cal-pop-meta">{item.maker ?? item.verb}</span>
                  </span>
                  {item.rating !== undefined ? (
                    <span className="cal-pop-trail is-rating">{item.rating}</span>
                  ) : item.clock ? (
                    <span className="cal-pop-trail">{item.clock}</span>
                  ) : null}
                </button>
              );
            }

            const { item } = row;
            const photoPaths = imagesOf(item);
            const thumbPath = item.shareKind === 'photo' ? photoPaths[0] : item.shareKind === 'video' ? item.thumb : undefined;
            const wikilink = item.fileKind === 'note' && item.path ? `/${item.path}` : undefined;
            return (
              <button
                key={row.id}
                type="button"
                role="listitem"
                className="cal-pop-row"
                data-testid="calendar-popover-row"
                data-kind="capture"
                {...(wikilink ? { 'data-wikilink': wikilink } : {})}
                {...openClicks((newTab) => openCaptureAndClose(item, newTab))}
              >
                <span className="cal-pop-lead">
                  {thumbPath ? (
                    <VaultImage
                      path={thumbPath}
                      thumbWidth={64}
                      alt=""
                      className={`cal-pop-thumb ${item.shareKind === 'video' ? 'is-landscape' : 'is-square'}`}
                    />
                  ) : item.shareKind === 'video' ? (
                    <PlayIcon />
                  ) : item.url ? (
                    <LinkIcon />
                  ) : (
                    <NoteIcon />
                  )}
                </span>
                <span className="cal-pop-body">
                  <span className="cal-pop-title">{item.title}</span>
                  {item.subtitle && <span className="cal-pop-meta">{item.subtitle}</span>}
                </span>
                {item.clock && <span className="cal-pop-trail">{item.clock}</span>}
              </button>
            );
          })}

          {rows.length === 0 && summary.hasDailyNote && parsedDate && (
            <button
              type="button"
              role="listitem"
              className="cal-pop-row"
              data-testid="calendar-popover-row"
              data-kind="daily-note"
              {...(dailyNotePath ? { 'data-wikilink': `/${dailyNotePath}` } : {})}
              {...openClicks((newTab) => {
                onClose();
                onOpenDay?.(parsedDate, newTab);
              })}
            >
              <span className="cal-pop-lead">
                <NoteIcon />
              </span>
              <span className="cal-pop-body">
                <span className="cal-pop-title">Daily note</span>
                <span className="cal-pop-meta">Open journal entry</span>
              </span>
            </button>
          )}
        </div>

        {summary.bulkImportedNotes > 0 && summary.total === 0 && (
          <p className="cal-pop-bulk-note" data-testid="calendar-popover-bulk-note">
            {summary.bulkImportedNotes} synced notes hidden
          </p>
        )}

        {onBrowseNotes && summary.notes > 0 && (
          <button type="button" className="cal-pop-footer" data-testid="calendar-filter-day"
            onClick={() => { onClose(); onBrowseNotes(hydrated.dateIso); }}>
            Find notes created on {parsedDate ? formatDate(parsedDate, 'D MMM') : hydrated.dateIso}
            <NoteIcon />
          </button>
        )}

        {(summary.total > 0 || summary.bulkImportedNotes > 0) && onOpenCreations && (
          <button
            type="button"
            className="cal-pop-footer"
            data-testid="calendar-popover-view-all"
            {...openClicks((newTab) => openCreationsAndClose(newTab))}
          >
            <span>
              {summary.total > MAX_PREVIEW_ROWS
                ? `View all ${summary.total} from this day`
                : summary.total > 0
                  ? 'View all from this day'
                  : `View ${summary.bulkImportedNotes} synced notes`}
            </span>
            <kbd className="cal-pop-hint">⌘⇧Click</kbd>
          </button>
        )}
      </div>
    </Layer>
  );
}
