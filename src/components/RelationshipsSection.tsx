import { memo, useMemo, useState, type KeyboardEvent } from 'react';
import type { VaultFile } from '../lib/api';
import { noteFolder, noteTitle } from '../lib/links';
import {
  isValidRelationshipField,
  normalizeRelationshipFieldInput,
  SUGGESTED_RELATIONSHIP_FIELDS,
  type RelationshipGroup,
} from '../lib/relationships';
import { textIdentity } from '../lib/text';
import { openClicks } from './workspace/clicks';
import './relationships.css';

const EMPTY_NOTES: readonly VaultFile[] = [];

interface Props {
  notePath: string;
  outgoingGroups: readonly RelationshipGroup[];
  inverseGroups: readonly RelationshipGroup[];
  availableNotes: readonly VaultFile[];
  onOpen: (target: string, fromPath: string, newTab: boolean) => void;
  onAddRelationship?: (field: string, targetLink: string) => Promise<void> | void;
  onRemoveRelationship?: (field: string, rawTarget: string) => Promise<void> | void;
}

/**
 * Calm dark Liquid Glass relationships inspector for the active note:
 * outgoing typed frontmatter relationships (with one-click remove),
 * automatic inverse relationships, and a compact `+ Link` inline adder.
 */
export const RelationshipsSection = memo(function RelationshipsSection({
  notePath,
  outgoingGroups,
  inverseGroups,
  availableNotes,
  onOpen,
  onAddRelationship,
  onRemoveRelationship,
}: Props) {
  const [adding, setAdding] = useState(false);
  const [field, setField] = useState<string>('related_to');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const candidates = useMemo(() => {
    if (!adding) return EMPTY_NOTES;
    const needle = textIdentity(query);
    return availableNotes
      .filter((file) => file.kind === 'note' && file.path !== notePath)
      .filter((file) => !needle || textIdentity(noteTitle(file.path)).includes(needle) || textIdentity(file.path).includes(needle))
      .slice(0, 8);
  }, [adding, availableNotes, notePath, query]);

  const safeActiveIndex = candidates.length ? Math.min(activeIndex, candidates.length - 1) : 0;
  const hasAny = outgoingGroups.length > 0 || inverseGroups.length > 0;

  const targetLinkFor = (file: VaultFile): string => {
    const title = noteTitle(file.path);
    const sameTitleCount = availableNotes.filter((other) => other.kind === 'note' && noteTitle(other.path).toLowerCase() === title.toLowerCase()).length;
    return sameTitleCount > 1 ? file.path.replace(/\.md$/i, '') : title;
  };

  const commit = async (target: VaultFile) => {
    if (!onAddRelationship || busy) return;
    const normalized = normalizeRelationshipFieldInput(field);
    if (!isValidRelationshipField(normalized)) {
      setError('Use a valid field name (letters, numbers, hyphens, or underscores; no leading "_").');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await onAddRelationship(normalized, targetLinkFor(target));
      setQuery('');
      setActiveIndex(0);
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (edgeField: string, rawTarget: string) => {
    if (!onRemoveRelationship || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onRemoveRelationship(edgeField, rawTarget);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQueryKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && candidates.length) {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % candidates.length);
    } else if (event.key === 'ArrowUp' && candidates.length) {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
    } else if (event.key === 'Enter' && candidates[safeActiveIndex]) {
      event.preventDefault();
      const chosen = candidates[safeActiveIndex];
      if (chosen) void commit(chosen);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setAdding(false);
      setError(undefined);
    }
  };

  return (
    <div className="relationships" data-testid="relationships-section" data-note={notePath}>
      {onAddRelationship && (
        <div className="relationships-toolbar">
          <button
            type="button"
            className="relationship-add-toggle"
            aria-expanded={adding}
            onClick={() => {
              setAdding((open) => !open);
              setError(undefined);
            }}
            data-testid="relationship-add-toggle"
          >
            {adding ? 'Close' : '+ Link'}
          </button>
        </div>
      )}

      {adding && onAddRelationship && (
        <div className="relationship-adder" data-testid="relationship-adder">
          <label className="relationship-adder-label">
            Field
            <input
              type="text"
              className="relationship-adder-input"
              aria-label="Relationship field"
              placeholder="belongs_to, related_to…"
              value={field}
              onChange={(event) => {
                setField(event.target.value);
                setError(undefined);
              }}
              data-testid="relationship-field-input"
            />
          </label>
          <div className="relationship-field-pills" role="group" aria-label="Suggested relationship fields">
            {SUGGESTED_RELATIONSHIP_FIELDS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className={normalizeRelationshipFieldInput(field) === suggestion ? 'relationship-field-pill is-selected' : 'relationship-field-pill'}
                onClick={() => {
                  setField(suggestion);
                  setError(undefined);
                }}
                data-testid={`relationship-suggestion-${suggestion}`}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <label className="relationship-adder-label">
            Target note
            <input
              type="text"
              className="relationship-adder-input"
              aria-label="Target note"
              placeholder="Search vault notes…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleQueryKeyDown}
              data-testid="relationship-target-input"
            />
          </label>
          {candidates.length > 0 ? (
            <ul className="relationship-picker-list" role="listbox" aria-label="Matching notes">
              {candidates.map((file, idx) => {
                const folder = noteFolder(file.path);
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={idx === safeActiveIndex ? 'relationship-picker-option is-active' : 'relationship-picker-option'}
                      disabled={busy}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => void commit(file)}
                      data-testid="relationship-picker-option"
                      data-path={file.path}
                    >
                      <span>{noteTitle(file.path)}</span>
                      {folder && <span className="relationship-picker-folder">{folder}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="panel-quiet">No matching notes.</p>
          )}
          {error && <p className="relationship-adder-error" role="alert">{error}</p>}
          <div className="relationship-adder-actions">
            <button type="button" className="quiet-button" onClick={() => { setAdding(false); setError(undefined); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!adding && error && <p className="relationship-adder-error" role="alert">{error}</p>}

      {hasAny ? (
        <div className="relationship-groups">
          {outgoingGroups.map((group) => (
            <div key={group.key} className="relationship-group" data-testid="relationship-group" data-direction="outgoing" data-field={group.field}>
              <div className="relationship-group-head">
                <span>{group.label}</span>
                <span className="relationship-group-count">{group.items.length}</span>
              </div>
              <ul className="relationship-chips">
                {group.items.map((item) => (
                  <li
                    key={`${group.key}:${item.path ?? item.rawTarget}:${item.heading ?? ''}`}
                    className={item.missing ? 'relationship-chip is-missing' : 'relationship-chip'}
                    data-testid="relationship-chip"
                  >
                    <button
                      type="button"
                      className="relationship-chip-link"
                      title={item.path ?? item.rawTarget}
                      data-wikilink={item.path ? '/' + item.path + (item.heading ? '#' + item.heading : '') : item.rawTarget}
                      data-from-path={notePath}
                      {...openClicks((newTab) => onOpen(item.rawTarget, notePath, newTab))}
                    >
                      <span>{item.title}</span>
                      {item.heading && <span className="relationship-chip-heading">› {item.heading}</span>}
                    </button>
                    {onRemoveRelationship && (
                      <button
                        type="button"
                        className="relationship-chip-remove"
                        aria-label={`Remove ${group.label} link to ${item.title}`}
                        title={`Remove ${item.title}`}
                        disabled={busy}
                        onClick={() => void remove(group.field, item.rawTarget)}
                        data-testid="relationship-remove"
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {inverseGroups.map((group) => (
            <div key={group.key} className="relationship-group" data-testid="relationship-group" data-direction="inverse" data-field={group.field}>
              <div className="relationship-group-head">
                <span>{group.label}</span>
                <span className="relationship-group-count">{group.items.length}</span>
              </div>
              <ul className="relationship-chips">
                {group.items.map((item) => (
                  <li
                    key={`${group.key}:${item.path ?? item.rawTarget}`}
                    className="relationship-chip is-inverse"
                    data-testid="relationship-chip"
                  >
                    <button
                      type="button"
                      className="relationship-chip-link"
                      title={item.path ?? item.rawTarget}
                      data-wikilink={item.path ? '/' + item.path : item.rawTarget}
                      data-from-path={notePath}
                      {...openClicks((newTab) => onOpen(item.path ?? item.rawTarget, notePath, newTab))}
                    >
                      <span>{item.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        !adding && <p className="panel-quiet">No frontmatter relationships yet.</p>
      )}
    </div>
  );
});
