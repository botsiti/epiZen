import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type {
  NavigatorDensity,
  NavigatorGroupBy,
  NavigatorScope,
  NavigatorSort,
} from '../../lib/navigator/types';
import { Layer } from '../Layer';
import { PreferenceIcon } from '../settings/icons';

export interface NavigatorHeaderProps {
  scope: NavigatorScope;
  count: number;
  singlePane: boolean;
  onBackToNav?: () => void;
  includeSubfolders: boolean;
  onToggleSubfolders: () => void;
  sort: NavigatorSort;
  onChangeSort: (sort: NavigatorSort) => void;
  groupBy: NavigatorGroupBy;
  onChangeGroupBy: (groupBy: NavigatorGroupBy) => void;
  density: NavigatorDensity;
  onChangeDensity: (density: NavigatorDensity) => void;
  filterOpen: boolean;
  onToggleFilter: () => void;
  filterQuery: string;
  onChangeFilterQuery: (next: string) => void;
  filterInputRef?: RefObject<HTMLInputElement | null>;
  onFilterKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onNewNote: (folder?: string) => void;
  onSaveQueryShortcut?: (query: string) => void;
}

function scopeLabel(scope: NavigatorScope): string {
  switch (scope.kind) {
    case 'all': return 'All Notes';
    case 'recent': return 'Recent';
    case 'folder': return scope.path ? (scope.path.split('/').at(-1) ?? scope.path) : 'Vault root';
    case 'tag': return `#${scope.tag}`;
    case 'query': return scope.label;
  }
}

const SORT_OPTIONS: { value: NavigatorSort; label: string }[] = [
  { value: 'modified-desc', label: 'Modified (newest)' },
  { value: 'modified-asc', label: 'Modified (oldest)' },
  { value: 'created-desc', label: 'Created (newest)' },
  { value: 'created-asc', label: 'Created (oldest)' },
  { value: 'title-asc', label: 'Title (A–Z)' },
  { value: 'title-desc', label: 'Title (Z–A)' },
];

const GROUP_OPTIONS: { value: NavigatorGroupBy; label: string }[] = [
  { value: 'date', label: 'Group by date' },
  { value: 'folder', label: 'Group by folder' },
  { value: 'none', label: 'No grouping' },
];

export function NavigatorHeader({
  scope,
  count,
  singlePane,
  onBackToNav,
  includeSubfolders,
  onToggleSubfolders,
  sort,
  onChangeSort,
  groupBy,
  onChangeGroupBy,
  density,
  onChangeDensity,
  filterOpen,
  onToggleFilter,
  filterQuery,
  onChangeFilterQuery,
  filterInputRef,
  onFilterKeyDown,
  onNewNote,
  onSaveQueryShortcut,
}: NavigatorHeaderProps) {
  const [menuPos, setMenuPos] = useState<{ x: number; y: number }>();
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuPos) return;
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuPos(undefined);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuPos]);

  const title = scopeLabel(scope);
  const createFolder = scope.kind === 'folder' ? scope.path : undefined;

  return (
    <>
      <div className="nav-list-header" data-testid="nav-list-header">
        {singlePane && onBackToNav && (
          <button
            type="button"
            className="nav-list-back"
            aria-label="Back to folders and tags"
            title="Folders & tags (←)"
            onClick={onBackToNav}
            data-testid="nav-back-to-tree"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}

        <div className="nav-list-scope">
          <span className="nav-list-title" title={title} data-testid="nav-scope-title">{title}</span>
          <span className="nav-list-count" data-testid="nav-scope-count">{count}</span>
        </div>

        <div className="nav-list-actions" role="toolbar" aria-label="Note list controls">
          <button
            type="button"
            className="nav-icon-btn"
            aria-label="Filter notes"
            aria-pressed={filterOpen || Boolean(filterQuery)}
            title="Filter notes (#tag, .prop, @date)"
            onClick={onToggleFilter}
            data-testid="nav-toggle-filter"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="m10.5 10.5 3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>

          <button
            ref={menuBtnRef}
            type="button"
            className="nav-icon-btn"
            aria-label="Sort and view options"
            aria-haspopup="menu"
            aria-expanded={Boolean(menuPos)}
            title="Sort, group, and density"
            onClick={(event) => {
              if (menuPos) {
                setMenuPos(undefined);
                return;
              }
              const rect = event.currentTarget.getBoundingClientRect();
              setMenuPos({
                x: Math.max(8, Math.min(rect.right - 210, window.innerWidth - 218)),
                y: Math.min(rect.bottom + 4, window.innerHeight - 320),
              });
            }}
            data-testid="nav-view-options"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M3 4.5h10M3 8h7M3 11.5h4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>

          <button
            type="button"
            className="nav-icon-btn"
            aria-label="New note"
            title="New note (⌘N)"
            onClick={() => onNewNote(createFolder)}
            data-testid="nav-new-note"
          >
            <PreferenceIcon name="note" />
          </button>
        </div>
      </div>

      {(filterOpen || Boolean(filterQuery)) && (
        <div className="nav-filter-bar" data-testid="nav-filter-bar">
          <div className="nav-filter-input-wrap">
            <input
              ref={filterInputRef}
              type="search"
              className="nav-filter-input"
              aria-label="Filter notes in navigator"
              placeholder="Filter #tag, .prop, @date…"
              value={filterQuery}
              onChange={(event) => onChangeFilterQuery(event.target.value)}
              onKeyDown={onFilterKeyDown}
              data-testid="nav-filter-input"
            />
            {filterQuery && (
              <>
                {onSaveQueryShortcut && (
                  <button
                    type="button"
                    className="nav-filter-clear"
                    aria-label="Pin filter as shortcut"
                    title="Save filter to Shortcuts"
                    onClick={() => onSaveQueryShortcut(filterQuery)}
                    data-testid="nav-save-filter-shortcut"
                  >
                    ★
                  </button>
                )}
                <button
                  type="button"
                  className="nav-filter-clear"
                  aria-label="Clear filter"
                  title="Clear filter"
                  onClick={() => onChangeFilterQuery('')}
                  data-testid="nav-filter-clear"
                >
                  ×
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {menuPos && (
        <Layer>
          <div className="tab-menu-backdrop" onMouseDown={() => setMenuPos(undefined)}>
            <div
              className="nav-options-popover"
              role="menu"
              aria-label="List options"
              style={{ left: `${menuPos.x}px`, top: `${menuPos.y}px` }}
              onMouseDown={(event) => event.stopPropagation()}
              data-testid="nav-options-menu"
            >
              <div className="nav-popover-label">Sort</div>
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={sort === opt.value}
                  className="nav-popover-item"
                  onClick={() => { onChangeSort(opt.value); setMenuPos(undefined); }}
                >
                  <span>{opt.label}</span>
                  {sort === opt.value && <span aria-hidden="true">✓</span>}
                </button>
              ))}

              <div className="nav-popover-divider" role="separator" />
              <div className="nav-popover-label">Group</div>
              {GROUP_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={groupBy === opt.value}
                  className="nav-popover-item"
                  onClick={() => { onChangeGroupBy(opt.value); setMenuPos(undefined); }}
                >
                  <span>{opt.label}</span>
                  {groupBy === opt.value && <span aria-hidden="true">✓</span>}
                </button>
              ))}

              <div className="nav-popover-divider" role="separator" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={density === 'compact'}
                className="nav-popover-item"
                onClick={() => { onChangeDensity(density === 'compact' ? 'comfortable' : 'compact'); setMenuPos(undefined); }}
              >
                <span>Compact rows</span>
                {density === 'compact' && <span aria-hidden="true">✓</span>}
              </button>
              {scope.kind === 'folder' && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={includeSubfolders}
                  className="nav-popover-item"
                  onClick={() => { onToggleSubfolders(); setMenuPos(undefined); }}
                >
                  <span>Include subfolders</span>
                  {includeSubfolders && <span aria-hidden="true">✓</span>}
                </button>
              )}
            </div>
          </div>
        </Layer>
      )}
    </>
  );
}
