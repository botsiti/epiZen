import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { filterNavigatorItems } from '../../lib/navigator/filter';
import {
  allTagOptions, commitTags, countTagMatches, emptyFilter, filterExpression, relatedTags, suggestTags, tagCompletion, toggleFilterTag,
  type NavigatorFilter, type TagOption,
} from '../../lib/navigator/tagFilter';
import type { NavigatorNoteItem, NavigatorScope, TagTreeNode } from '../../lib/navigator/types';

interface Props {
  filter: NavigatorFilter;
  open: boolean;
  onOpen: () => void;
  onChange: (filter: NavigatorFilter) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  items: readonly NavigatorNoteItem[];
  tagTree: readonly TagTreeNode[];
  tagCounts?: ReadonlyMap<string, TagOption>;
  scope: NavigatorScope;
  todayIso: string;
  includeSubfolders: boolean;
  recentFiles: readonly string[];
  onSave: (expression: string) => void;
  saved: boolean;
}

function useTagOptions(
  { items, tagTree, tagCounts, scope, todayIso, includeSubfolders, recentFiles }:
    Pick<Props, 'items' | 'tagTree' | 'tagCounts' | 'scope' | 'todayIso' | 'includeSubfolders' | 'recentFiles'>,
  tags: readonly string[],
  prefix: string | undefined,
) {
  // Opening the tag picker shouldn't scan every note again. Derive unrestricted
  // suggestions from the existing tree and cache them through subsequent typing.
  const everyTag = useMemo(() => allTagOptions(tagTree), [tagTree]);
  return useMemo(() => {
    if (prefix === undefined) return [];
    const base = commitTags({ tags, text: prefix });
    const query = filterExpression(base);
    if (!query && scope.kind === 'all') return everyTag;
    if (!prefix && tagCounts) return relatedTags(tagCounts, base.tags);
    const inScope = filterNavigatorItems(items, scope, query, { todayIso, includeSubfolders, recentFiles });
    return relatedTags(countTagMatches(inScope), base.tags);
  }, [items, scope, todayIso, includeSubfolders, recentFiles, tags, prefix, everyTag, tagCounts]);
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" strokeLinecap="round" />
    </svg>
  );
}

export function NavigatorFilterBar({
  filter, open, onOpen, onChange, inputRef, onKeyDown, items, tagTree, tagCounts, scope, todayIso, includeSubfolders, recentFiles, onSave, saved,
}: Props) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [browsingTags, setBrowsingTags] = useState(false);
  const expression = filterExpression(filter);
  const completion = browsingTags ? { prefix: filter.text.trimEnd(), needle: '', explicit: true }
    : focused ? tagCompletion(filter.text) : undefined;
  const prefix = completion?.prefix;
  const options = useTagOptions({ items, tagTree, tagCounts, scope, todayIso, includeSubfolders, recentFiles }, filter.tags, prefix);
  const suggestions = completion ? suggestTags(options, completion.needle) : [];
  const active = highlight < suggestions.length ? highlight : -1;
  const accept = (tag: string) => {
    onChange(toggleFilterTag({ tags: filter.tags, text: prefix ?? '' }, tag));
    setHighlight(-1);
    setBrowsingTags(false);
    inputRef.current?.focus();
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && browsingTags) {
      event.preventDefault();
      setBrowsingTags(false);
      setHighlight(-1);
      return;
    }
    if (event.key === 'Escape' && filter.tags.length && filter.text) {
      event.preventDefault();
      onChange({ ...filter, text: '' });
      return;
    }
    if (event.key === 'Backspace' && !filter.text && filter.tags.length) {
      event.preventDefault();
      onChange({ ...filter, tags: filter.tags.slice(0, -1) });
      return;
    }
    const first = suggestions[0];
    if (first && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const last = suggestions.length - 1;
      setHighlight(event.key === 'ArrowDown' ? (active >= last ? 0 : active + 1) : (active <= 0 ? last : active - 1));
      return;
    }
    if (first && (event.key === 'Enter' || (event.key === ' ' && completion?.explicit))) {
      const match = suggestions[active] ?? (first.key === completion?.needle || (completion?.explicit && event.key === 'Enter') ? first : undefined);
      if (match) {
        event.preventDefault();
        accept(match.tag);
        return;
      }
    }
    onKeyDown(event);
  };

  const editing = open || Boolean(expression);
  return (
    <div className="nav-filter-bar" data-testid={editing ? 'nav-filter-bar' : undefined}>
      {filter.tags.length > 0 && (
        <div className="nav-active-tags" role="group" aria-label="Match all tags">
          {filter.tags.map((tag) => (
            <button type="button" key={tag} title={'Remove #' + tag} aria-label={'Remove #' + tag}
              onClick={() => onChange(toggleFilterTag(filter, tag))}>
              <span>#{tag}</span><span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      <div className="nav-filter-input-wrap">
        <SearchIcon />
        <input
          ref={inputRef}
          type="search"
          className="nav-filter-input"
          aria-label="Filter notes in navigator"
          placeholder={filter.tags.length ? 'Add a tag or keyword' : 'Find notes or #tags'}
          title="Search titles, aliases, previews and tags. Try #tag, -#tag, .status, @today or has:task."
          value={filter.text}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={suggestions.length ? id : undefined}
          aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
          onFocus={() => { setFocused(true); if (!editing) onOpen(); }}
          onClick={() => { if (!editing) onOpen(); }}
          onBlur={() => { setFocused(false); setHighlight(-1); setBrowsingTags(false); }}
          onChange={(event) => {
            setHighlight(-1);
            setBrowsingTags(false);
            onChange({ ...filter, text: event.target.value });
          }}
          onKeyDown={handleKey}
          data-testid={editing ? 'nav-filter-input' : 'nav-toggle-filter'}
        />
        <button type="button" className="nav-filter-clear nav-add-tag" aria-label="Browse related tags"
          title="Browse related tags" aria-expanded={browsingTags} onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            setHighlight(-1);
            setBrowsingTags(!browsingTags);
          }}>#</button>
        {expression && (
          <>
            <button type="button" className="nav-filter-clear" aria-label={saved ? 'Remove filter shortcut' : 'Pin filter as shortcut'}
              aria-pressed={saved} title={saved ? 'Remove filter shortcut' : 'Save filter to Shortcuts'}
              onClick={() => onSave(expression)} data-testid="nav-save-filter-shortcut">
              <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.3"
                fill={saved ? 'currentColor' : 'none'} strokeLinejoin="round" aria-hidden="true">
                <path d="m8 1.5 2 4.1 4.6.7-3.3 3.2.8 4.6L8 12l-4.1 2.1.8-4.6-3.3-3.2L6 5.6z" />
              </svg>
            </button>
            <button type="button" className="nav-filter-clear" aria-label="Clear filter" title="Clear all filters"
              onClick={() => { setBrowsingTags(false); onChange(emptyFilter); inputRef.current?.focus(); }} data-testid="nav-filter-clear">
              ×
            </button>
          </>
        )}
      </div>
      {browsingTags && !suggestions.length && (
        <div className="nav-suggestions nav-no-suggestions" role="status">No other tags in these notes</div>
      )}
      {suggestions.length > 0 && (
        <div className="nav-suggestions" role="listbox" aria-label="Matching tags" id={id}>
          {suggestions.map((option, i) => (
            <button key={option.key} type="button" role="option" aria-selected={active === i} id={id + '-' + i}
              tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => accept(option.tag)}>
              <span>#{option.tag}</span><span>{option.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
