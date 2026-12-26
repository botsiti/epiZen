import { Fragment, memo, useMemo, useState, type KeyboardEvent } from 'react';
import { noteFolder, noteTitle } from '../../lib/links';
import type { NeighborhoodItem, NoteNeighborhood } from '../../lib/relationships';
import './neighborhood.css';

const SECTION_ITEM_LIMIT = 50;
const EMPTY_EXPANDED: ReadonlySet<string> = new Set();

interface FlatEntry {
  id: string;
  sectionKey: string;
  item: NeighborhoodItem;
}

interface SectionSpec {
  key: string;
  label: string;
  direction: 'outgoing' | 'inverse' | 'body-backlinks' | 'body-outgoing';
  items: readonly NeighborhoodItem[];
}

interface Props {
  /** Local neighborhood data computed for the pinned center note. */
  neighborhood: NoteNeighborhood;
  /** Optional type hint (e.g. from the center note's frontmatter `type` property). */
  centerType?: string;
  /** Note currently open in the main editor (highlighted subtly while previewing). */
  previewedPath?: string;
  /** Previously pivoted center notes, oldest first. */
  trail: readonly string[];
  /** Plain click / Enter: open neighbor in editor WITHOUT replacing the pinned center. */
  onPreview: (item: NeighborhoodItem) => void;
  /** ⌘+Click / ⌘+Enter / pivot arrow: make neighbor the new pinned center. */
  onPivot: (targetPath: string) => void;
  /** Step back along the pivot trail (omit index to step back one hop). */
  onStepBack: (trailIndex?: number) => void;
  /** Exit Neighborhood Mode back to the standard right-sidebar inspector. */
  onClose: () => void;
}

/**
 * Neighborhood Mode for local graph relationship browsing:
 * pins a center note with a breadcrumb pivot trail, groups outgoing relationships,
 * automatic inverses, body backlinks, and outgoing body links (preserving multi-group truth),
 * and keeps plain-click / Enter preview distinct from ⌘+Click / ⌘+Enter pivoting.
 */
export const NeighborhoodPanel = memo(function NeighborhoodPanel({
  neighborhood,
  centerType,
  previewedPath,
  trail,
  onPreview,
  onPivot,
  onStepBack,
  onClose,
}: Props) {
  const sections = useMemo<SectionSpec[]>(() => {
    const result: SectionSpec[] = [];
    for (const group of neighborhood.outgoingGroups) {
      result.push({ key: group.key, label: group.label, direction: 'outgoing', items: group.items });
    }
    for (const group of neighborhood.inverseGroups) {
      result.push({ key: group.key, label: group.label, direction: 'inverse', items: group.items });
    }
    if (neighborhood.bodyBacklinks.length) {
      result.push({
        key: 'body:backlinks',
        label: 'Body backlinks',
        direction: 'body-backlinks',
        items: neighborhood.bodyBacklinks,
      });
    }
    if (neighborhood.bodyOutgoing.length) {
      result.push({
        key: 'body:outgoing',
        label: 'Outgoing links',
        direction: 'body-outgoing',
        items: neighborhood.bodyOutgoing,
      });
    }
    return result;
  }, [neighborhood]);

  const [expandedSections, setExpandedSections] = useState<{ center: string; keys: ReadonlySet<string> }>({
    center: neighborhood.centerPath,
    keys: EMPTY_EXPANDED,
  });
  const activeExpanded = expandedSections.center === neighborhood.centerPath ? expandedSections.keys : EMPTY_EXPANDED;
  const expandSection = (key: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev.center === neighborhood.centerPath ? prev.keys : EMPTY_EXPANDED);
      next.add(key);
      return { center: neighborhood.centerPath, keys: next };
    });
  };

  const visibleSections = useMemo(
    () =>
      sections.map((section) => {
        const expanded = activeExpanded.has(section.key) || section.items.length <= SECTION_ITEM_LIMIT;
        return {
          ...section,
          visibleItems: expanded ? section.items : section.items.slice(0, SECTION_ITEM_LIMIT),
          hiddenCount: expanded ? 0 : section.items.length - SECTION_ITEM_LIMIT,
        };
      }),
    [sections, activeExpanded],
  );

  const flatEntries = useMemo<FlatEntry[]>(() => {
    const list: FlatEntry[] = [];
    for (const section of visibleSections) {
      section.visibleItems.forEach((item, index) => {
        list.push({
          id: `${section.key}:${item.path ?? item.rawTarget}:${item.heading ?? ''}:${index}`,
          sectionKey: section.key,
          item,
        });
      });
    }
    return list;
  }, [visibleSections]);

  const [focusState, setFocusState] = useState<{ center: string; index: number }>({
    center: neighborhood.centerPath,
    index: 0,
  });

  const focusedIndex = focusState.center === neighborhood.centerPath
    ? Math.min(focusState.index, Math.max(0, flatEntries.length - 1))
    : 0;

  const setFocusedIndex = (index: number) => {
    setFocusState({ center: neighborhood.centerPath, index });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.altKey && event.key === 'ArrowLeft') {
      if (trail.length) {
        event.preventDefault();
        onStepBack();
      }
      return;
    }
    if (!flatEntries.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setFocusedIndex((focusedIndex + 1) % flatEntries.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setFocusedIndex((focusedIndex - 1 + flatEntries.length) % flatEntries.length);
      return;
    }
    if (event.key === 'Enter') {
      const entry = flatEntries[focusedIndex];
      if (!entry) return;
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && entry.item.path) {
        onPivot(entry.item.path);
      } else {
        onPreview(entry.item);
      }
    }
  };

  const centerTitle = noteTitle(neighborhood.centerPath);
  const centerFolder = noteFolder(neighborhood.centerPath);
  const entryIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    flatEntries.forEach((entry, index) => map.set(entry.id, index));
    return map;
  }, [flatEntries]);

  return (
    <section
      className="neighborhood-panel"
      aria-label={`Neighborhood of ${centerTitle}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-testid="neighborhood-panel"
      data-center={neighborhood.centerPath}
    >
      <header className="neighborhood-header">
        {trail.length > 0 && (
          <nav className="neighborhood-trail" aria-label="Neighborhood trail" data-testid="neighborhood-trail">
            <button
              type="button"
              className="neighborhood-back"
              onClick={() => onStepBack()}
              title="Back to previous center (⌥←)"
              data-testid="neighborhood-back"
            >
              ← Back
            </button>
            {trail.map((crumbPath, index) => (
              <Fragment key={`${crumbPath}:${index}`}>
                {index > 0 && <span className="neighborhood-crumb-sep" aria-hidden="true">›</span>}
                <button
                  type="button"
                  className="neighborhood-crumb"
                  title={crumbPath}
                  onClick={() => onStepBack(index)}
                  data-testid="neighborhood-crumb"
                >
                  {noteTitle(crumbPath)}
                </button>
              </Fragment>
            ))}
          </nav>
        )}

        <div className="neighborhood-center-row">
          <div className="neighborhood-center-info">
            <p className="neighborhood-center-label">Pinned center</p>
            <h2 className="neighborhood-center-title" title={neighborhood.centerPath} data-testid="neighborhood-center-title">
              {centerTitle}
            </h2>
            {(centerType || centerFolder) && (
              <div className="neighborhood-center-meta">
                {centerType && <span className="neighborhood-type-badge">{centerType}</span>}
                {centerFolder && <span>{centerFolder}</span>}
              </div>
            )}
          </div>
          <button
            type="button"
            className="neighborhood-close"
            onClick={onClose}
            aria-label="Exit Neighborhood Mode"
            data-testid="neighborhood-close"
          >
            Done
          </button>
        </div>

        <p className="neighborhood-hint">Click / ↵ preview · ⌘-click / ⌘↵ pivot · ⌥← back</p>
      </header>

      <div className="neighborhood-body">
        {visibleSections.length > 0 ? (
          visibleSections.map((section) => (
            <div
              key={section.key}
              className="neighborhood-section"
              data-testid="neighborhood-group"
              data-group-key={section.key}
              data-direction={section.direction}
            >
              <div className="neighborhood-section-head">
                <span>{section.label}</span>
                <span className="neighborhood-section-count">{section.items.length}</span>
              </div>
              <ul className="neighborhood-list">
                {section.visibleItems.map((item, idx) => {
                  const id = `${section.key}:${item.path ?? item.rawTarget}:${item.heading ?? ''}:${idx}`;
                  const flatIndex = entryIndexByKey.get(id) ?? -1;
                  const isFocused = flatIndex === focusedIndex;
                  const isPreviewing = Boolean(item.path && previewedPath && item.path === previewedPath);
                  const rowClass = [
                    'neighborhood-row',
                    isFocused ? 'is-focused' : '',
                    isPreviewing ? 'is-previewing' : '',
                    item.missing ? 'is-missing' : '',
                  ].filter(Boolean).join(' ');

                  return (
                    <li
                      key={id}
                      className={rowClass}
                      data-testid="neighborhood-row"
                      data-path={item.path ?? ''}
                      data-focused={isFocused ? 'true' : undefined}
                      data-previewing={isPreviewing ? 'true' : undefined}
                    >
                      <button
                        type="button"
                        className="neighborhood-item-btn"
                        title={item.path ?? item.rawTarget}
                        data-wikilink={!item.missing && item.path ? '/' + item.path + (item.heading ? '#' + item.heading : '') : undefined}
                        onMouseEnter={() => { if (flatIndex >= 0) setFocusedIndex(flatIndex); }}
                        onClick={(event) => {
                          if (flatIndex >= 0) setFocusedIndex(flatIndex);
                          if ((event.metaKey || event.ctrlKey) && item.path) {
                            event.preventDefault();
                            onPivot(item.path);
                          } else {
                            onPreview(item);
                          }
                        }}
                        data-testid="neighborhood-item"
                      >
                        <span className="neighborhood-item-top">
                          <span className="neighborhood-item-title">
                            {item.heading ? `${item.title} › ${item.heading}` : item.title}
                          </span>
                          {item.folder && <span className="neighborhood-item-folder">{item.folder}</span>}
                        </span>
                        {item.context && <span className="neighborhood-item-context">{item.context}</span>}
                      </button>

                      {item.path && (
                        <button
                          type="button"
                          className="neighborhood-pivot-btn"
                          aria-label={`Pivot Neighborhood to ${item.title}`}
                          title={`Pivot center to ${item.title} (⌘-click)`}
                          onClick={() => onPivot(item.path!)}
                          data-testid="neighborhood-pivot"
                        >
                          →
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {section.hiddenCount > 0 && (
                <button
                  type="button"
                  className="neighborhood-show-more quiet-button"
                  onClick={() => expandSection(section.key)}
                  data-testid="neighborhood-show-more"
                >
                  Show {section.hiddenCount} more
                </button>
              )}
            </div>
          ))
        ) : (
          <p className="panel-quiet">No connections for this note yet.</p>
        )}
      </div>
    </section>
  );
});
