import { useLayoutEffect, useRef, useState } from 'react';
import type {
  NavigatorDensity,
  NavigatorGroupBy,
  NavigatorScope,
  NavigatorSort,
} from '../../lib/navigator/types';
import { Layer } from '../Layer';
import { NavigatorGlyph } from './NavigatorGlyph';

export interface NavigatorHeaderProps {
  scope: NavigatorScope;
  count: number;
  filtered: boolean;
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
  onResetScope: () => void;
  onFullSearch?: () => void;
  onNewNote: (folder?: string) => void;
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
  filtered,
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
  onResetScope,
  onFullSearch,
  onNewNote,
}: NavigatorHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dismiss = () => {
    setMenuOpen(false);
    menuBtnRef.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const button = menuBtnRef.current;
    if (!menuOpen || !menu || !button) return;
    const place = () => {
      const rect = button.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    };
    place();
    menu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [menuOpen]);

  const title = filtered && scope.kind === 'all' ? 'Matches' : scopeLabel(scope);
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
            <NavigatorGlyph name="back" />
          </button>
        )}

        <div className="nav-list-scope">
          <span className="nav-list-title" title={title} data-testid="nav-scope-title">{title}</span>
          <span className="nav-list-count" data-testid="nav-scope-count" aria-live="polite">{count}</span>
          {scope.kind !== 'all' && (
            <button type="button" className="nav-filter-clear" aria-label="Search all notes" title="Remove scope" onClick={onResetScope}>
              <NavigatorGlyph name="close" size={14} />
            </button>
          )}
        </div>

        <div className="nav-list-actions" role="toolbar" aria-label="Note list controls">
          {onFullSearch && (
            <button type="button" className="nav-icon-btn" title="Search full text (⇧⌘F)" aria-label="Search vault"
              data-testid="open-search" onClick={onFullSearch}><NavigatorGlyph name="searchFiles" size={18} /></button>
          )}
          <button
            ref={menuBtnRef}
            type="button"
            className="nav-icon-btn"
            aria-label="Sort and view options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Sort, group, and density"
            onClick={() => setMenuOpen(!menuOpen)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setMenuOpen(true);
              }
            }}
            data-testid="nav-view-options"
          >
            <NavigatorGlyph name="sort" size={18} />
          </button>

          <button
            type="button"
            className="nav-icon-btn"
            aria-label="New note"
            title="New note (⌘N)"
            onClick={() => onNewNote(createFolder)}
            data-testid="nav-new-note"
          >
            <NavigatorGlyph name="compose" size={18} />
          </button>
        </div>
      </div>

      {menuOpen && (
        <Layer>
          <div className="tab-menu-backdrop" onMouseDown={dismiss}>
            <div
              ref={menuRef}
              className="nav-options-popover"
              role="menu"
              aria-label="List options"
              onMouseDown={(event) => {
                event.stopPropagation();
                if (!(event.target as Element).closest('button')) event.preventDefault();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' || event.key === 'Tab') {
                  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
                  dismiss();
                  return;
                }
                const buttons = [...event.currentTarget.querySelectorAll('button')];
                const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                const positions: Record<string, number> = {
                  ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: buttons.length - 1,
                };
                const index = positions[event.key];
                if (index === undefined) return;
                event.preventDefault();
                buttons[(index + buttons.length) % buttons.length]?.focus();
              }}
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
                  onClick={() => { dismiss(); onChangeSort(opt.value); }}
                >
                  <span>{opt.label}</span>
                  {sort === opt.value && <NavigatorGlyph name="check" size={15} />}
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
                  onClick={() => { dismiss(); onChangeGroupBy(opt.value); }}
                >
                  <span>{opt.label}</span>
                  {groupBy === opt.value && <NavigatorGlyph name="check" size={15} />}
                </button>
              ))}

              <div className="nav-popover-divider" role="separator" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={density === 'compact'}
                className="nav-popover-item"
                onClick={() => { dismiss(); onChangeDensity(density === 'compact' ? 'comfortable' : 'compact'); }}
              >
                <span>Compact rows</span>
                {density === 'compact' && <NavigatorGlyph name="check" size={15} />}
              </button>
              {scope.kind === 'folder' && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={includeSubfolders}
                  className="nav-popover-item"
                  onClick={() => { dismiss(); onToggleSubfolders(); }}
                >
                  <span>Include subfolders</span>
                  {includeSubfolders && <NavigatorGlyph name="check" size={15} />}
                </button>
              )}
            </div>
          </div>
        </Layer>
      )}
    </>
  );
}
