import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { NoteHeading } from '../../lib/headingLinks';
import { textIdentity } from '../../lib/text';
import { PreferenceIcon } from '../settings/icons';
import './noteOutline.css';

interface Entry {
  heading: NoteHeading;
  children: Entry[];
}

function outlineTree(headings: readonly NoteHeading[], query: string) {
  const roots: Entry[] = [];
  const path: Entry[] = [];
  const branches = new Set<number>();
  for (const heading of headings) {
    // A skipped level still belongs to the nearest preceding shallower heading.
    while (path.length && path.at(-1)!.heading.level >= heading.level) path.pop();
    const parent = path.at(-1);
    if (parent) branches.add(parent.heading.line);
    const entry: Entry = { heading, children: [] };
    (parent?.children ?? roots).push(entry);
    path.push(entry);
  }

  const matches = (heading: NoteHeading) => textIdentity(heading.text).includes(query);
  function keepMatchOrAncestor(entry: Entry): boolean {
    entry.children = entry.children.filter(keepMatchOrAncestor);
    return entry.children.length > 0 || matches(entry.heading);
  }
  return {
    entries: query ? roots.filter(keepMatchOrAncestor) : roots,
    firstMatch: query ? headings.find(matches) : undefined,
    branches,
  };
}

interface Props {
  headings: readonly NoteHeading[];
  activeLine?: number;
  onJump: (heading: NoteHeading) => void;
}

export function NoteOutline({ headings, activeLine, onJump }: Props) {
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<number>());
  const query = textIdentity(search);
  const { entries, firstMatch, branches } = useMemo(() => outlineTree(headings, query), [headings, query]);
  const allClosed = !query && entries.every(({ heading, children }) => !children.length || collapsed.has(heading.line));
  // When the current heading is folded away, indicate its nearest visible parent.
  let visibleLine = activeLine;
  if (!query && collapsed.size && activeLine !== undefined) {
    let depth = 7;
    for (let i = headings.length - 1; i >= 0; i--) {
      const h = headings[i]!;
      if (h.line > activeLine || h.level >= depth) continue;
      depth = h.level;
      if (collapsed.has(h.line)) visibleLine = h.line;
    }
  }
  const foldLabel = allClosed ? 'Expand all headings' : 'Collapse all headings';
  const current = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!query) current.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeLine, query]);

  function toggle(line: number) {
    const next = new Set(collapsed);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    setCollapsed(next);
  }

  function renderEntries(items: Entry[]): ReactNode {
    return <ol role="list">
      {items.map(({ heading, children }) => {
        const { line, text, level } = heading;
        const open = !!query || !collapsed.has(line);
        const active = line === visibleLine;
        const label = `${open ? 'Collapse' : 'Expand'} ${text}`;
        return <li key={line}>
          <div className={active ? 'note-outline-row is-active' : 'note-outline-row'}>
            {children.length > 0 && !query && (
              <button type="button" className="note-outline-toggle" aria-label={label} title={label}
                aria-expanded={open} onClick={() => toggle(line)}>
                <span className={open ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="note-outline-jump" data-testid="outline-heading" data-line={line}
              ref={active ? current : undefined} aria-current={active ? 'location' : undefined}
              title={`H${level} · ${text}`} onClick={() => onJump(heading)}>
              {text}
            </button>
          </div>
          {open && children.length > 0 && renderEntries(children)}
        </li>;
      })}
    </ol>;
  }

  return <nav className="note-outline" data-testid="note-outline" aria-label="Note outline">
    {headings.length > 0 && <div className="note-outline-tools">
      <label className="note-outline-search">
        <PreferenceIcon name="search" />
        <input type="search" aria-label="Search headings" placeholder="Search headings" value={search}
          onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && search) {
              event.preventDefault();
              event.stopPropagation();
              setSearch('');
            } else if (event.key === 'Enter' && firstMatch) {
              event.preventDefault();
              onJump(firstMatch);
            }
          }} />
      </label>
      {branches.size > 0 && <button type="button" title={foldLabel} aria-label={foldLabel} disabled={!!query}
        onClick={() => setCollapsed(allClosed ? new Set() : branches)}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={allClosed ? 'm5 7 5-5 5 5M5 13l5 5 5-5' : 'm5 3 5 5 5-5M5 17l5-5 5 5'} />
        </svg>
      </button>}
    </div>}
    <div className="note-outline-scroll">
      {entries.length ? renderEntries(entries) : (
        <p role="status">{headings.length ? 'No matching headings.' : 'No headings in this note.'}</p>
      )}
    </div>
  </nav>;
}
