import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ActivityItem } from '../../lib/dailyActivity';
import { kindSpec } from '../../lib/library';
import { VaultImage } from '../VaultImage';
import { imagesOf, SHELF_HEIGHT, shelfMeta, UNDO_MS, type LightboxEntry } from './shelfModel';

export function PlayIcon({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M5 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L5.9 2.9a.6.6 0 0 0-.9.5z" />
    </svg>
  );
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === 'left' ? 'M10 3.5L5.5 8l4.5 4.5' : 'M6 3.5L10.5 8 6 12.5'} />
    </svg>
  );
}

/** A video without a cached thumbnail: a quiet card with the site's name, never a network image. */
function VideoCard({ item }: { item: ActivityItem }) {
  return (
    <span className="activity-video-card" aria-hidden="true">
      <span className="activity-video-site">{item.video?.site === 'vimeo' ? 'Vimeo' : 'YouTube'}</span>
      <span className="activity-video-title">{item.title}</span>
    </span>
  );
}

export interface ShelfActions {
  /** Opens the lightbox on this item's first picture, or the item itself when it has none. */
  view: (item: ActivityItem, opener: HTMLElement) => void;
  open: (item: ActivityItem) => void;
  /** Captures only: Library covers are edited in their own note. */
  edit?: (item: ActivityItem) => void;
  remove?: (item: ActivityItem) => void;
  menu: (item: ActivityItem, event: ReactMouseEvent<HTMLElement>) => void;
}

function ShelfCard({ item, actions, icons }: { item: ActivityItem; actions: ShelfActions; icons: { edit: ReactNode; remove: ReactNode; open: ReactNode } }) {
  const images = imagesOf(item);
  const isPhoto = item.shareKind === 'photo';
  const isVideo = item.shareKind === 'video';
  const isCover = item.category === 'library';
  const aspect = isVideo ? 16 / 9 : isCover ? kindSpec(item.mediaKind ?? 'album').aspect : undefined;
  const variant = isPhoto ? 'is-photo' : isVideo ? 'is-video' : 'is-cover';
  return (
    <figure className={`activity-shelf-card ${variant}`} data-testid="activity-shelf-card" data-kind={isPhoto ? 'photo' : isVideo ? 'video' : 'library'}
      onContextMenu={(event) => actions.menu(item, event)}>
      <div className="activity-shelf-stage">
        <button
          type="button"
          className={`activity-shelf-media ${variant}`}
          style={aspect ? { width: Math.round(SHELF_HEIGHT * aspect) } : undefined}
          aria-label={isCover ? `Open ${item.title}` : `View ${item.title}`}
          title={item.title}
          onClick={(event) => (isCover ? actions.open(item) : actions.view(item, event.currentTarget))}
        >
          {isPhoto && <VaultImage lazy path={images[0]!} thumbWidth={480} alt="" className="activity-shelf-img" />}
          {isVideo && (item.thumb ? <VaultImage lazy path={item.thumb} thumbWidth={480} alt="" className="activity-shelf-img" /> : <VideoCard item={item} />)}
          {isCover && <VaultImage lazy path={item.cover!} thumbWidth={360} alt="" className="activity-shelf-img" />}
          {isVideo && <span className="activity-shelf-play"><PlayIcon /></span>}
          {images.length > 1 && <span className="activity-shelf-badge">+{images.length - 1}</span>}
        </button>
        <div className="activity-shelf-tools" role="group" aria-label={`Actions for ${item.title}`}>
          {actions.edit && item.capture && (
            <button type="button" className="activity-row-action" aria-label={`Edit ${item.title}`} title="Edit" onClick={() => actions.edit!(item)}>
              {icons.edit}
            </button>
          )}
          {actions.remove && item.capture && (
            <button type="button" className="activity-row-action is-danger" aria-label={`Delete ${item.title}`} title="Delete" onClick={() => actions.remove!(item)}>
              {icons.remove}
            </button>
          )}
          {!isCover && (
            <button type="button" className="activity-row-action" aria-label={`Open ${item.title}`} title={isVideo ? 'Open link' : 'Open'} onClick={() => actions.open(item)}>
              {icons.open}
            </button>
          )}
        </div>
      </div>
      <figcaption>
        <span className="activity-shelf-title" title={item.title}>{item.title}</span>
        <span className="activity-shelf-meta">{shelfMeta(item)}</span>
      </figcaption>
    </figure>
  );
}

/**
 * The day's visual things on one horizontal shelf, above the ledger: photos at their own ratio,
 * videos 16:9, album covers square, books and films 2:3, all standing on one hairline baseline.
 * It scrolls sideways with snap points, fades at the edge that has more, and shows quiet ‹ › buttons
 * only while it overflows.
 */
export function ActivityShelf({ items, actions, icons, children }: {
  items: readonly ActivityItem[];
  actions: ShelfActions;
  icons: { edit: ReactNode; remove: ReactNode; open: ReactNode };
  children?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const node = track.current;
    if (!node) return;
    const start = node.scrollLeft > 2;
    const end = node.scrollLeft + node.clientWidth < node.scrollWidth - 2;
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }));
  }, []);

  useLayoutEffect(() => {
    measure();
    const node = track.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure, items]);

  const scroll = (direction: 1 | -1) => {
    const node = track.current;
    node?.scrollBy?.({ left: direction * node.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <section className="activity-shelf" aria-label="Photos, videos and covers" data-testid="activity-shelf">
      <div ref={track} className="activity-shelf-track" data-fade-start={edges.start || undefined} data-fade-end={edges.end || undefined} onScroll={measure}>
        {items.map((item) => <ShelfCard key={item.id} item={item} actions={actions} icons={icons} />)}
      </div>
      {edges.start && (
        <button type="button" className="activity-shelf-scroll is-start" aria-label="Scroll shelf left" onClick={() => scroll(-1)}>
          <Chevron dir="left" />
        </button>
      )}
      {edges.end && (
        <button type="button" className="activity-shelf-scroll is-end" aria-label="Scroll shelf right" onClick={() => scroll(1)}>
          <Chevron dir="right" />
        </button>
      )}
      {children}
    </section>
  );
}

/**
 * A photo or video at full size over the page: ← → step through the day's pictures, Esc closes,
 * and the bar carries the caption with Open, Edit and Delete. Focus returns to the card it came from.
 */
export function ActivityLightbox({ entries, index, onIndex, onClose, onOpen, onEdit, onDelete, returnFocus }: {
  entries: readonly LightboxEntry[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  onOpen: (entry: LightboxEntry) => void;
  onEdit?: (item: ActivityItem) => void;
  onDelete?: (item: ActivityItem) => void;
  returnFocus?: HTMLElement;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const entry = entries[Math.min(index, entries.length - 1)];
  const count = entries.length;

  useEffect(() => {
    close.current?.focus({ preventScroll: true });
    return () => returnFocus?.focus?.({ preventScroll: true });
  }, [returnFocus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowRight' && index < count - 1) {
        event.preventDefault();
        onIndex(index + 1);
      } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        onIndex(index - 1);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [count, index, onClose, onIndex]);

  if (!entry) return null;
  const { item } = entry;
  const isVideo = item.shareKind === 'video';
  return createPortal(
    <div className="activity-lightbox-layer" data-testid="activity-lightbox-layer" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="activity-lightbox" role="dialog" aria-modal="true" aria-label={item.title} data-testid="activity-lightbox">
        <div className="activity-lightbox-stage">
          <div className={isVideo ? 'activity-lightbox-media is-video' : 'activity-lightbox-media'}>
            {entry.image
              ? <VaultImage key={entry.key} path={entry.image} thumbWidth={1600} alt={item.title} className="activity-lightbox-img" />
              : <VideoCard item={item} />}
            {isVideo && (
              <button type="button" className="activity-lightbox-play" aria-label={`Watch ${item.title}`} onClick={() => onOpen(entry)}>
                <PlayIcon size={22} />
              </button>
            )}
          </div>
          {index > 0 && (
            <button type="button" className="activity-lightbox-nav is-prev" aria-label="Previous" onClick={() => onIndex(index - 1)}>
              <Chevron dir="left" />
            </button>
          )}
          {index < count - 1 && (
            <button type="button" className="activity-lightbox-nav is-next" aria-label="Next" onClick={() => onIndex(index + 1)}>
              <Chevron dir="right" />
            </button>
          )}
        </div>
        <div className="activity-lightbox-bar">
          <div className="activity-lightbox-text">
            <p className="activity-lightbox-title">{item.title}</p>
            <p className="activity-lightbox-meta">
              {shelfMeta(item)}
              {count > 1 && <span> · {index + 1} of {count}</span>}
            </p>
            {item.caption && <p className="activity-lightbox-caption">{item.caption}</p>}
          </div>
          <div className="activity-lightbox-actions">
            <button type="button" className="activity-detail-action" onClick={() => onOpen(entry)}>{isVideo ? 'Open link' : 'Open'}</button>
            {onEdit && <button type="button" className="activity-detail-action" onClick={() => onEdit(item)}>Edit</button>}
            {onDelete && <button type="button" className="activity-detail-action is-danger" onClick={() => onDelete(item)}>Delete</button>}
            <button ref={close} type="button" className="activity-detail-action" aria-label="Close" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface ActivityToastState {
  id: number;
  message: string;
  note?: string;
  onUndo?: () => void;
}

/** A small pill at the bottom of the window: what just happened, and Undo while it is still on offer. */
export function ActivityToast({ toast, onDismiss }: { toast: ActivityToastState; onDismiss: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);
  return createPortal(
    <div className="activity-toast" role="status" data-testid="activity-toast" style={{ '--activity-toast-ms': `${UNDO_MS}ms` } as CSSProperties}>
      <span className="activity-toast-message">
        {toast.message}
        {toast.note && <span className="activity-toast-note">{toast.note}</span>}
      </span>
      {toast.onUndo && (
        <button type="button" className="activity-toast-undo" data-testid="activity-undo" onClick={toast.onUndo}>Undo</button>
      )}
      <button type="button" className="activity-toast-close" aria-label="Dismiss" onClick={onDismiss}>×</button>
      {toast.onUndo && <span key={toast.id} className="activity-toast-bar" aria-hidden="true" />}
    </div>,
    document.body,
  );
}
