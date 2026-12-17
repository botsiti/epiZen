import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { VaultFile } from '../../lib/api';
import {
  findMentionTargets,
} from '../../lib/capture';
import { validateExternalUrl } from '../../lib/dailyActivity';
import { formatDate, parseDate, sameDay, today as currentDay } from '../../lib/dates';
import { noteTitle } from '../../lib/links';
import { DateField } from '../DateField';
import './quickEntry.css';

import type { CaptureDestination, QuickEntryDraftState } from './quickEntryDraft';

interface Props {
  draft: QuickEntryDraftState;
  onChange: (next: QuickEntryDraftState) => void;
  onSubmit: () => Promise<void>;
  onDismiss: () => void;
  onClear?: () => void;
  onPickFiles?: () => void;
  onDropFiles?: (files: File[]) => void;
  vaultName?: string;
  files: readonly VaultFile[];
  vaultTags: readonly string[];
  isExcluded?: (path: string) => boolean;
  today?: Date;
  busy?: boolean;
  error?: string;
  extraTools?: ReactNode;
}

function formatDestinationChip(destination: CaptureDestination, todayDate: Date): string {
  if (destination.kind === 'note') return noteTitle(destination.path);
  const parsed = parseDate(destination.dateIso, 'YYYY-MM-DD');
  if (!parsed) return destination.dateIso;
  if (sameDay(parsed, todayDate)) return `Today · ${formatDate(parsed, 'D MMM')}`;
  return formatDate(parsed, 'D MMM YYYY');
}

function formatBytes(size?: number): string | undefined {
  if (size === undefined || !Number.isFinite(size)) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function activeTokenAtCursor(text: string, cursor: number): { kind: 'tag' | 'mention'; start: number; query: string } | undefined {
  const before = text.slice(0, cursor);
  const match = /(?:^|\s)([#@])([\p{L}\p{N}_/-]*)$/u.exec(before);
  if (!match) return undefined;
  const symbol = match[1]!;
  const query = match[2] ?? '';
  const start = cursor - query.length - 1;
  return { kind: symbol === '#' ? 'tag' : 'mention', start, query };
}

export function QuickEntryComposer({
  draft,
  onChange,
  onSubmit,
  onDismiss,
  onClear,
  onPickFiles,
  onDropFiles,
  vaultName,
  files,
  vaultTags,
  isExcluded,
  today = currentDay(),
  busy = false,
  error,
  extraTools,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingCursor.current === null) return;
    const pos = pendingCursor.current;
    pendingCursor.current = null;
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(pos, pos);
  }, [draft.text]);
  const [cursor, setCursor] = useState(0);
  const [showLinkInputs, setShowLinkInputs] = useState(Boolean(draft.url));
  const [destOpen, setDestOpen] = useState(false);
  const [destTab, setDestTab] = useState<'day' | 'note'>(draft.destination.kind);
  const [noteQuery, setNoteQuery] = useState('');
  const [clipboardNotice, setClipboardNotice] = useState<string>();
  const [dragging, setDragging] = useState(false);

  const token = useMemo(() => activeTokenAtCursor(draft.text, cursor), [draft.text, cursor]);

  const tagSuggestions = useMemo(() => {
    if (token?.kind !== 'tag') return [];
    const needle = token.query.toLowerCase();
    return vaultTags.filter((tag) => !needle || tag.toLowerCase().includes(needle)).slice(0, 6);
  }, [token, vaultTags]);

  const mentionSuggestions = useMemo(() => {
    if (token?.kind !== 'mention') return [];
    return findMentionTargets(files, token.query, isExcluded, 6);
  }, [token, files, isExcluded]);

  const noteCandidates = useMemo(
    () => (destOpen && destTab === 'note' ? findMentionTargets(files, noteQuery, isExcluded, 8) : []),
    [destOpen, destTab, files, noteQuery, isExcluded],
  );

  const canSubmit = !busy && Boolean(draft.text.trim() || draft.url.trim() || draft.files.length > 0);

  const insertTag = (tag: string) => {
    if (!token) return;
    const nextText = `${draft.text.slice(0, token.start)}#${tag} ${draft.text.slice(cursor)}`;
    const nextCursor = token.start + tag.length + 2;
    onChange({ ...draft, text: nextText });
    setCursor(nextCursor);
    pendingCursor.current = nextCursor;
  };

  const insertMention = (path: string, title: string) => {
    if (!token) return;
    const handle = title.trim();
    const nextText = `${draft.text.slice(0, token.start)}@${handle} ${draft.text.slice(cursor)}`;
    const nextCursor = token.start + handle.length + 2;
    const mentions = [
      ...draft.mentions.filter((item) => item.handle.toLowerCase() !== handle.toLowerCase()),
      { handle, path },
    ];
    onChange({ ...draft, text: nextText, mentions });
    setCursor(nextCursor);
    pendingCursor.current = nextCursor;
  };

  const pasteClipboardLink = async () => {
    setClipboardNotice(undefined);
    try {
      const raw = await navigator.clipboard.readText();
      const valid = validateExternalUrl(raw);
      if (!valid) {
        setClipboardNotice('Clipboard does not contain a valid http or https link.');
        return;
      }
      setShowLinkInputs(true);
      onChange({ ...draft, url: valid });
    } catch {
      setClipboardNotice('Clipboard access was unavailable.');
    }
  };

  const hasDraft = Boolean(draft.text.trim() || draft.url.trim() || draft.files.length > 0);

  return (
    <div
      className={dragging ? 'quick-entry quick-entry-dropzone is-dragging' : 'quick-entry quick-entry-dropzone'}
      onDragOver={(event) => {
        if (!onDropFiles || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (!onDropFiles) return;
        event.preventDefault();
        setDragging(false);
        const dropped = [...event.dataTransfer.files];
        if (dropped.length) onDropFiles(dropped);
      }}
    >
      {vaultName && (
        <div className="quick-entry-vault" data-testid="quick-entry-vault">
          <span>Vault · {vaultName}</span>
        </div>
      )}

      <div className="quick-entry-field-wrap">
        <textarea
          ref={textareaRef}
          data-initial-focus=""
          className="quick-entry-textarea"
          aria-label="Capture note or link"
          placeholder="Write a thought, paste a link, or attach files… Use #tags or @mentions"
          value={draft.text}
          data-testid="quick-entry-text"
          onChange={(event) => {
            setCursor(event.target.selectionStart ?? event.target.value.length);
            onChange({ ...draft, text: event.target.value });
          }}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              if (canSubmit) void onSubmit();
            } else if (event.key === 'Escape' && destOpen) {
              event.stopPropagation();
              setDestOpen(false);
            }
          }}
        />

        {tagSuggestions.length > 0 && (
          <div className="quick-entry-suggestions" role="listbox" aria-label="Tag suggestions" data-testid="quick-entry-tag-suggestions">
            {tagSuggestions.map((tag) => (
              <button key={tag} type="button" className="quick-entry-suggestion" onClick={() => insertTag(tag)}>
                #{tag}
              </button>
            ))}
          </div>
        )}

        {mentionSuggestions.length > 0 && (
          <div className="quick-entry-suggestions" role="listbox" aria-label="Mention suggestions" data-testid="quick-entry-mention-suggestions">
            {mentionSuggestions.map((item) => (
              <button key={item.path} type="button" className="quick-entry-suggestion" onClick={() => insertMention(item.path, item.title)}>
                <span>@{item.title}</span>
                {item.folder && <span className="quick-entry-suggestion-folder">{item.folder}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {draft.mentions.length > 0 && (
        <div className="quick-entry-mentions" data-testid="quick-entry-linked-mentions">
          <span>Linked:</span>
          {draft.mentions.map((mention) => (
            <span key={mention.path} className="quick-entry-attachment-token">
              <span>@{mention.handle}</span>
              <button
                type="button"
                className="quick-entry-attachment-remove"
                aria-label={`Unlink @${mention.handle}`}
                onClick={() => onChange({ ...draft, mentions: draft.mentions.filter((m) => m.path !== mention.path) })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {(showLinkInputs || Boolean(draft.url)) && (
        <div className="quick-entry-link-row" data-testid="quick-entry-link-fields">
          <input
            type="url"
            className="quick-entry-input"
            aria-label="Link URL"
            placeholder="https://example.org/article"
            value={draft.url}
            data-testid="quick-entry-url"
            onChange={(event) => onChange({ ...draft, url: event.target.value })}
          />
          <input
            type="text"
            className="quick-entry-input"
            aria-label="Link title (optional)"
            placeholder="Title (optional)"
            value={draft.urlTitle}
            data-testid="quick-entry-url-title"
            onChange={(event) => onChange({ ...draft, urlTitle: event.target.value })}
          />
        </div>
      )}

      {draft.files.length > 0 && (
        <ul className="quick-entry-attachments" data-testid="quick-entry-attachments">
          {draft.files.map((item) => (
            <li key={item.id} className="quick-entry-attachment-token">
              <span className="quick-entry-attachment-name" title={item.name}>{item.name}</span>
              {formatBytes(item.size) && <span className="quick-entry-attachment-size">{formatBytes(item.size)}</span>}
              {item.error && <span className="quick-entry-attachment-size" role="alert">{item.error}</span>}
              <button
                type="button"
                className="quick-entry-attachment-remove"
                aria-label={`Remove ${item.name}`}
                onClick={() => onChange({ ...draft, files: draft.files.filter((f) => f.id !== item.id) })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="quick-entry-tools">
        <button
          type="button"
          className={destOpen ? 'quick-entry-chip is-active' : 'quick-entry-chip'}
          aria-expanded={destOpen}
          data-testid="quick-entry-destination-chip"
          onClick={() => {
            setDestTab(draft.destination.kind);
            setDestOpen((open) => !open);
          }}
        >
          <span>{formatDestinationChip(draft.destination, today)}</span>
        </button>

        <button
          type="button"
          className={showLinkInputs || draft.url ? 'quick-entry-chip is-active' : 'quick-entry-chip'}
          data-testid="quick-entry-link-toggle"
          onClick={() => setShowLinkInputs((shown) => !shown)}
        >
          Link
        </button>

        <button
          type="button"
          className="quick-entry-chip"
          data-testid="quick-entry-clipboard-link"
          onClick={() => void pasteClipboardLink()}
        >
          Use clipboard link
        </button>

        {onPickFiles && (
          <button type="button" className="quick-entry-chip" data-testid="quick-entry-attach" onClick={onPickFiles}>
            Attach files
          </button>
        )}

        {extraTools}
      </div>

      {destOpen && (
        <div className="quick-entry-dest-panel" data-testid="quick-entry-destination-panel">
          <div className="quick-entry-dest-tabs" role="tablist" aria-label="Destination kind">
            <button
              type="button"
              role="tab"
              aria-selected={destTab === 'day'}
              className={destTab === 'day' ? 'quick-entry-chip is-active' : 'quick-entry-chip'}
              onClick={() => setDestTab('day')}
            >
              Daily note
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={destTab === 'note'}
              className={destTab === 'note' ? 'quick-entry-chip is-active' : 'quick-entry-chip'}
              onClick={() => setDestTab('note')}
            >
              Project note
            </button>
          </div>

          {destTab === 'day' ? (
            <div className="quick-entry-tools">
              <DateField
                label="Destination day"
                testId="quick-entry-date"
                today={today}
                value={draft.destination.kind === 'day' ? draft.destination.dateIso : formatDate(today, 'YYYY-MM-DD')}
                onChange={(dateIso) => onChange({ ...draft, destination: { kind: 'day', dateIso } })}
                onPick={(dateIso) => {
                  onChange({ ...draft, destination: { kind: 'day', dateIso } });
                  setDestOpen(false);
                }}
              />
              <button
                type="button"
                className="quick-entry-chip"
                onClick={() => {
                  onChange({ ...draft, destination: { kind: 'day', dateIso: formatDate(today, 'YYYY-MM-DD') } });
                  setDestOpen(false);
                }}
              >
                Today
              </button>
            </div>
          ) : (
            <>
              <input
                type="text"
                className="quick-entry-input"
                aria-label="Find destination note"
                placeholder="Search a note in your vault…"
                value={noteQuery}
                data-testid="quick-entry-note-search"
                onChange={(event) => setNoteQuery(event.target.value)}
              />
              <div className="quick-entry-note-results" data-testid="quick-entry-note-results">
                {noteCandidates.map((candidate) => (
                  <button
                    key={candidate.path}
                    type="button"
                    className={
                      draft.destination.kind === 'note' && draft.destination.path === candidate.path
                        ? 'quick-entry-note-option is-selected'
                        : 'quick-entry-note-option'
                    }
                    onClick={() => {
                      onChange({ ...draft, destination: { kind: 'note', path: candidate.path } });
                      setDestOpen(false);
                    }}
                  >
                    <span>{candidate.title}</span>
                    {candidate.folder && <span className="quick-entry-suggestion-folder">{candidate.folder}</span>}
                  </button>
                ))}
                {noteCandidates.length === 0 && <p className="activity-empty">No matching notes.</p>}
              </div>
            </>
          )}
        </div>
      )}

      {(clipboardNotice || error) && (
        <p className="quick-entry-error" role="alert" data-testid="quick-entry-error">
          {error ?? clipboardNotice}
        </p>
      )}

      <div className="quick-entry-footer">
        <button type="button" className="quiet-button" onClick={onDismiss}>
          Close (Esc)
        </button>
        <div className="quick-entry-footer-right">
          {hasDraft && onClear && (
            <button type="button" className="quiet-button" data-testid="quick-entry-clear" onClick={onClear}>
              Clear
            </button>
          )}
          <button
            type="button"
            className="quick-entry-save"
            disabled={!canSubmit}
            data-testid="quick-entry-save"
            onClick={() => void onSubmit()}
          >
            {busy ? 'Saving…' : 'Save ⌘↩'}
          </button>
        </div>
      </div>
    </div>
  );
}
