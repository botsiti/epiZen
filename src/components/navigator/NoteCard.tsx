import { EditableName } from '../workspace/NoteTitle';
import { SidebarRename } from '../workspace/useInlineRename';
import { noteTitle } from '../../lib/links';
import { memo, useContext, useState, type DragEvent, type MouseEvent } from 'react';
import { formatCardDate } from '../../lib/navigator/grouping';
import type { NavigatorDensity, NavigatorNoteItem } from '../../lib/navigator/types';
import { useVaultImage } from '../useVaultImage';
import { NavigatorGlyph } from './NavigatorGlyph';

export interface NoteCardProps {
  item: NavigatorNoteItem;
  height: number;
  selected: boolean;
  density: NavigatorDensity;
  showFolder: boolean;
  todayIso: string;
  timeZone?: string;
  sortByCreated: boolean;
  canMove: boolean;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onDragStart?: (event: DragEvent<HTMLElement>, path: string) => void;
  onClickTag?: (tag: string) => void;
  selectedTags: ReadonlySet<string>;
  onShowTags: (tags: readonly string[], target: HTMLElement) => void;
  onFocusCard?: (path: string) => void;
  onPeekHoverStart?: (path: string, rect: DOMRect, metaKey: boolean) => void;
  onPeekHoverEnd?: (path: string) => void;
}

export const NoteCard = memo(function NoteCard({
  item,
  height,
  selected,
  density,
  showFolder,
  todayIso,
  timeZone,
  sortByCreated,
  canMove,
  onOpenNote,
  onNoteMenu,
  onDragStart,
  onClickTag,
  selectedTags,
  onShowTags,
  onFocusCard,
  onPeekHoverStart,
  onPeekHoverEnd,
}: NoteCardProps) {
  const [thumbFailedUrl, setThumbFailedUrl] = useState<string>();
  const thumb = useVaultImage(item.coverPath, Boolean(item.coverPath), 112, item.coverModified);
  const renaming = useContext(SidebarRename);
  if (renaming?.path === item.path) return <div role="option" aria-selected={selected}
    className="tree-rename-row nav-rename-row" style={{ height }}>
    <EditableName inTree title={noteTitle(item.path)} rename={renaming.edit} />
  </div>;
  const showThumb = Boolean(item.coverPath && thumb.url && !thumb.failed && thumbFailedUrl !== thumb.url);

  const dateIso = sortByCreated ? item.createdDay : item.modifiedDay;
  const dateMs = sortByCreated ? item.createdMs : item.modifiedMs;
  const dateLabel = formatCardDate(dateIso, dateMs, todayIso, timeZone);

  const visibleTags = item.tags.slice(0, 2);
  const overflowTags = Math.max(0, item.tags.length - visibleTags.length);
  const folderShort = showFolder && item.folder ? item.folder.split('/').at(-1) : undefined;
  const isCompact = density === 'compact';

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-nav-tag]')) return;
    onOpenNote(item.path, event.metaKey || event.ctrlKey);
  };

  const handleAuxClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 1 || (event.target as Element).closest('[data-nav-tag]')) return;
    event.preventDefault();
    onOpenNote(item.path, true);
  };

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      className={[
        'nav-card',
        isCompact ? 'is-compact' : 'is-comfortable',
        selected ? 'is-selected' : '',
        showThumb ? 'has-cover' : '',
      ].filter(Boolean).join(' ')}
      style={{ height: `${height}px` }}
      data-testid="nav-note-card"
      data-path={item.path}
      data-hover-note={item.path}
      data-wikilink={`/${item.path}`}
      onClick={handleClick}
      onAuxClick={handleAuxClick}
      onKeyDown={(event) => {
        if (event.key === 't' && !event.metaKey && !event.ctrlKey && !event.altKey && item.tags.length) {
          event.preventDefault();
          event.stopPropagation();
          onShowTags(item.tags, event.currentTarget);
        }
      }}
      onFocus={(event) => { if (event.target === event.currentTarget) onFocusCard?.(item.path); }}
      onContextMenu={(event) => {
        event.preventDefault();
        onNoteMenu(item.path, event.clientX, event.clientY);
      }}
      draggable={canMove && /\.md$/i.test(item.path)}
      onDragStart={(event) => {
        onPeekHoverEnd?.(item.path);
        onDragStart?.(event, item.path);
      }}
      onMouseEnter={(event) => {
        if (!event.metaKey || !onPeekHoverStart) return;
        if (event.currentTarget.closest('[data-suppress-hover="true"]')) return;
        onPeekHoverStart(item.path, event.currentTarget.getBoundingClientRect(), event.metaKey);
      }}
      onMouseLeave={() => onPeekHoverEnd?.(item.path)}
      onMouseDown={() => onPeekHoverEnd?.(item.path)}
    >
      <div className="nav-card-main">
        <div className="nav-card-title-row">
          {item.pinned && (
            <span className="nav-card-pin" aria-label="Pinned" title="Pinned">
              <NavigatorGlyph name="star" size={13} filled />
            </span>
          )}
          <span className="nav-card-title" title={item.displayTitle}>{item.displayTitle}</span>
          {dateLabel && <span className="nav-card-date" title={dateIso}>{dateLabel}</span>}
        </div>

        {!isCompact && item.meta.excerpt && (
          <div className="nav-card-excerpt">{item.meta.excerpt}</div>
        )}

        <div className="nav-card-meta">
          {folderShort && (
            <span className="nav-card-folder" title={item.folder}>
              <NavigatorGlyph name="folder" size={13} />
              <span>{folderShort}</span>
            </span>
          )}
          {item.meta.tasksTotal > 0 && (
            <span
              className={`nav-card-tasks ${item.meta.tasksOpen > 0 ? 'has-open' : ''}`}
              title={`${item.meta.tasksOpen} open of ${item.meta.tasksTotal} tasks`}
            >
              <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                <rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
                {item.meta.tasksOpen === 0 && (
                  <path d="M3.5 6.2 5.3 8 8.6 4.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                )}
              </svg>
              {item.meta.tasksTotal - item.meta.tasksOpen}/{item.meta.tasksTotal}
            </span>
          )}
          {visibleTags.map((tag) => (
            <button
              key={tag}
              type="button"
              tabIndex={-1}
              data-nav-tag={tag}
              className="nav-card-tag"
              aria-pressed={selectedTags.has(tag.toLowerCase())}
              title={(selectedTags.has(tag.toLowerCase()) ? 'Remove #' : 'Filter by #') + tag}
              onClick={(event) => {
                event.stopPropagation();
                onClickTag?.(tag);
              }}
            >
              #{tag}
            </button>
          ))}
          {overflowTags > 0 && (
            <button type="button" className="nav-card-more" tabIndex={-1} data-nav-tag="more"
              aria-haspopup="menu" aria-label={'Show all ' + item.tags.length + ' tags'} title="Show all tags (T)"
              onClick={(event) => {
                event.stopPropagation();
                onShowTags(item.tags, event.currentTarget);
              }}>+{overflowTags}</button>
          )}
        </div>
      </div>

      {showThumb && (
        <img
          className="nav-card-thumb"
          src={thumb.url}
          alt=""
          width={isCompact ? 40 : 56}
          height={isCompact ? 40 : 56}
          decoding="async"
          loading="lazy"
          onError={() => setThumbFailedUrl(thumb.url)}
          data-testid="nav-card-thumb"
        />
      )}
    </div>
  );
});
