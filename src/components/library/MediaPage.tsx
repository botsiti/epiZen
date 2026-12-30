import { NoteViewToggle } from '../editor/NoteViewToggle';
import { SynthesisTrigger } from '../editor/SynthesisIcon';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { VaultFile } from '../../lib/api';
import type { VaultDelta } from '../../lib/vaultDelta';
import type { LinkTarget } from '../../lib/completion';
import type { HeadingIndex, NoteHeading } from '../../lib/headingLinks';
import { locateJumpInThoughts } from '../../lib/thoughts';
import type { HeadingJump } from '../NoteMarkdown';
import { parseNote } from '../../lib/frontmatter';
import {
  coverEmbed,
  field,
  inlineTitleProblem,
  keyIn,
  mediaActivityRows,
  normalizeMakerInput,
  normalizeYearInput,
  readEntry,
  type KindSpec,
  type LogMediaActivityInput,
  type MediaActivityRow,
  type RemoveMediaActivityTarget,
} from '../../lib/library';
import { parseIsoTimestamp } from '../../lib/dailyActivity';
import { systemCalendarZone } from '../../lib/calendarZone';
import { sharedLinkResolver } from '../../lib/links';
import { ErrorBoundary } from '../ErrorBoundary';
import { order } from '../periodic/effects';
import { useVaultImage } from '../useVaultImage';
import { FindCover } from './FindCover';
import { RatingRing, ValueField } from './parts';
import { ToolMark } from './marks';
import { MediaLabels } from './MediaLabels';
import { readableTrackTitle } from '../../lib/albumTracks';
import { AlbumTracks } from './AlbumTracks';
import { propertyList, type ListChange } from '../../lib/mediaProperties';
import { Thoughts } from './Thoughts';
import { InlineMediaField } from './InlineMediaField';
import { RelogPopover } from './RelogPopover';
import '../periodic/periodic.css';
import './library.css';

interface Props {
  spec: KindSpec;
  genreSuggestions?: string[];
  path: string;
  vaultRoot?: string;
  text: string;
  files: VaultFile[];
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  /** Writes one property of this note, over the note as it is on disk now. */
  onSetProperty: (key: string, value: string) => void;
  /** Awaitable conditional metadata writer for inline creator/year editing. */
  onSetMetadata?: (fieldKind: 'maker' | 'year', value: string, expectedCurrent?: string) => Promise<void>;
  /** Inline filename rename (reuses runNoteAction without opening the Rename modal). */
  onRenameInline?: (name: string) => Promise<void>;
  /** Appends an explicit timed or date-only consumption log under `### Activity`. */
  onLogActivity?: (input: LogMediaActivityInput) => Promise<void>;
  /** Removes an explicit Activity bullet or legacy scalar-only date and reconciles frontmatter. */
  onRemoveActivity?: (target: RemoveMediaActivityTarget) => Promise<void>;
  onSaveLists?: (changes: ListChange[]) => Promise<void>;
  /** Writes the note's own text, under its properties, link and cover, from `before` to `after`. */
  onSaveThoughts: (before: string, after: string) => Promise<void>;
  /** The page was left with text that couldn't be saved. */
  onUnsavedThoughts: (thoughts: string, message: string) => void;
  /** Per-note heading index for linked-notes parity inside Thoughts. */
  headings?: HeadingIndex;
  /** Vault note texts for lazy on-demand block lookup. */
  texts?: ReadonlyMap<string, string>;
  /** Incoming heading or block jump targeting this media note. */
  scrollToHeading?: HeadingJump;
  /** Called once Thoughts saves settle so heading renames propagate across backlinks. */
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  /** Opens the right sidebar Relationships / Backlinks / Neighborhood panel. */
  onOpenConnections?: () => void;
  /** Notifies workspace when a closed target note receives a new ^block-id via CAS write. */
  onExternalNoteUpdated?: (path: string, text: string) => void;
  /** What `[[` offers while writing. */
  linkTargets: LinkTarget[];
  onEdit: () => void;
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  onRename?: () => void;
  onOpenLibrary: () => void;
  /** Why the last change didn't reach the note, if it didn't. */
  warning?: string;
  /** A cover was found and saved for it (the note and a new image): read the vault again. */
  onCoverSaved?: (delta?: VaultDelta) => Promise<void> | void;
}

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * A rated album, film, book or podcast as a page, after Letterboxd's film page and Bookmory's
 * book page: the cover large over a soft backdrop blurred from it, the title, who
 * made it, its genres, its rating as a ring, and when it was listened to, watched or finished.
 * Setting the rating or a date writes that one property; the note's own text follows below, and
 * is written right there.
 */
export function MediaPage(props: Props) {
  const { spec, path, vaultRoot, text, files, headings, texts, scrollToHeading, onHeadingSettled, onOpenConnections, onExternalNoteUpdated, onOpenLink, onSetProperty, onSetMetadata, onRenameInline, onLogActivity, onRemoveActivity, onSaveThoughts, onUnsavedThoughts, linkTargets, onEdit, onOpenSynthesis, synthesisActive, onOpenLibrary, warning, onCoverSaved, onSaveLists } = props;
  const resolve = useMemo(() => sharedLinkResolver(files), [files]);
  const { properties, body } = useMemo(() => parseNote(text), [text]);
  const entry = useMemo(() => readEntry(path, text, resolve), [path, text, resolve]);
  const cover = useMemo(() => coverEmbed(body, path, resolve), [body, path, resolve]);
  // The hero and its tint share a single Retina-sized decode.
  const image = useVaultImage(cover?.file.path, true, 640, cover?.file.modified);
  const [unavailable, setUnavailable] = useState<string>();
  const artwork = image.url !== unavailable ? image.url : undefined;
  // The text open for writing saves what is left before the whole note opens in the editor.
  const flushThoughts = useRef<() => Promise<boolean>>(undefined);
  const holdFlush = useCallback((flush: (() => Promise<boolean>) | undefined) => {
    flushThoughts.current = flush;
  }, []);
  const edit = useCallback(() => void (flushThoughts.current?.() ?? Promise.resolve(true)).then((saved) => saved && onEdit()), [onEdit]);
  // Incoming jump targeting content hidden by the media card (e.g. Activity) flushes Thoughts safely, then opens full Markdown.
  const handledJumpToken = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!scrollToHeading || handledJumpToken.current === scrollToHeading.token) return;
    const region = locateJumpInThoughts(text, scrollToHeading, cover?.link);
    if (region === 'hidden') {
      handledJumpToken.current = scrollToHeading.token;
      edit();
    }
  }, [scrollToHeading, text, cover, edit]);
  // Finding a cover for it, or another one.
  const [finding, setFinding] = useState(false);
  const [logBusy, setLogBusy] = useState(false);
  const [logError, setLogError] = useState<string>();
  const [removingRowId, setRemovingRowId] = useState<string>();
  const [confirmRowId, setConfirmRowId] = useState<string>();
  const [activityError, setActivityError] = useState<string>();
  const runRemoveActivity = async (row: MediaActivityRow) => {
    if (!onRemoveActivity || removingRowId) return;
    setRemovingRowId(row.id);
    setActivityError(undefined);
    try {
      const saved = await (flushThoughts.current?.() ?? Promise.resolve(true));
      if (!saved) {
        setActivityError('Finish saving your thoughts before removing activity.');
        return;
      }
      const target: RemoveMediaActivityTarget =
        row.source === 'log'
          ? { source: 'log', verb: row.verb, date: row.date, blockId: row.blockId, rawLine: row.rawLine, line: row.line }
          : { source: 'scalar', verb: row.verb, date: row.date };
      await onRemoveActivity(target);
      setConfirmRowId(undefined);
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingRowId(undefined);
    }
  };
  const runLogActivity = async (input: LogMediaActivityInput): Promise<boolean> => {
    if (!onLogActivity || logBusy) return false;
    setLogBusy(true);
    setLogError(undefined);
    try {
      const saved = await (flushThoughts.current?.() ?? Promise.resolve(true));
      if (!saved) {
        setLogError('Finish saving your thoughts before logging activity.');
        return false;
      }
      await onLogActivity(input);
      return true;
    } catch (err) {
      setLogError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setLogBusy(false);
    }
  };
  if (!entry) return null;

  // A value is written under the key the note already uses (`rating` or `Rating`), or the vault's usual one.
  const key = (name: string) => keyIn(properties, name) ?? name;
  const { keys } = spec;
  const commitTitle = async (nextTitle: string) => {
    if (!onRenameInline) return;
    const saved = await (flushThoughts.current?.() ?? Promise.resolve(true));
    if (!saved) throw new Error('Finish saving your thoughts before renaming this note.');
    await onRenameInline(nextTitle);
  };
  const commitMetadata = async (fieldKind: 'maker' | 'year', nextValue: string, expectedCurrent?: string) => {
    if (onSetMetadata) {
      await onSetMetadata(fieldKind, nextValue, expectedCurrent);
      return;
    }
    const targetKey = fieldKind === 'maker' ? key(keys.maker) : keys.year ? key(keys.year) : undefined;
    if (targetKey) onSetProperty(targetKey, nextValue);
  };
  const took = entry.started && entry.date ? days(entry.started, entry.date) : undefined;

  return (
    <div
      className="periodic-frame media-frame"
      data-testid="media-page"
      data-path={path}
      data-kind={spec.kind}
    >
      {warning && (
        <p className="note-warning" data-testid="media-warning">
          {warning}
        </p>
      )}
      <nav className="media-nav" aria-label="Media note">
        <button type="button" className="media-library-link" onClick={onOpenLibrary} data-testid="media-library">
          <ToolMark name="back" />{spec.tab}
        </button>
        <span className="nav-space" />
        <span className="media-path" title={path}>
          {path}
        </span>
        {onOpenSynthesis && <SynthesisTrigger onClick={onOpenSynthesis} active={synthesisActive} />}
        <NoteViewToggle editing={false} onClick={edit} />
      </nav>
      <header className={`media-hero glass rise is-${spec.kind}`} style={order(0)} data-testid="hero">
        {artwork && (
          <div className="media-backdrop" aria-hidden="true">
            <img src={artwork} decoding="async" alt="" />
          </div>
        )}
        <div className="media-veil" aria-hidden="true" />

        <div className={artwork ? 'media-cover-slot has-cover' : 'media-cover-slot'} style={{ '--aspect': spec.aspect } as CSSProperties}>
          {artwork ? (
            <img className="media-cover" src={artwork} decoding="async" alt={entry.title} onError={() => setUnavailable(artwork)} data-testid="vault-image" />
          ) : (
            <span className="media-cover is-blank">{entry.title}</span>
          )}
          {spec.source && onCoverSaved && (
            <button type="button" className="nav-chip media-cover-find" onClick={() => setFinding(true)} data-testid="find-cover-open">
              {cover ? 'Change cover' : 'Find cover'}
            </button>
          )}
        </div>
        {finding &&
          spec.source &&
          onCoverSaved &&
          createPortal(
            <ErrorBoundary label="Finding a cover" frame={(message) => <div className="add-backdrop" onMouseDown={() => setFinding(false)}>{message}</div>}>
              <FindCover vaultRoot={props.vaultRoot} spec={{ ...spec, source: spec.source }} path={path} text={text} files={files} change={Boolean(cover)} onClose={() => setFinding(false)} onSaved={onCoverSaved} />
            </ErrorBoundary>,
            document.body,
          )}

        <div className="media-main">
          <InlineMediaField
            asHeading
            className="hero-title media-title"
            value={entry.title}
            placeholder="Untitled"
            label="Title"
            testId="media-title"
            readOnly={!onRenameInline}
            validate={(draft) => {
              const problem = inlineTitleProblem(draft);
              if (problem) return { value: draft, error: problem };
              return { value: draft.normalize('NFC').trim().replace(/\.md$/i, '').trim() };
            }}
            onCommit={commitTitle}
          />
          <p className="media-byline">
            <InlineMediaField
              className="media-maker"
              value={entry.maker ?? ''}
              placeholder={`Add ${spec.makerLabel.toLowerCase()}`}
              label={spec.makerLabel}
              testId="media-maker"
              validate={normalizeMakerInput}
              onCommit={(nextValue) => commitMetadata('maker', nextValue, entry.maker ?? '')}
            />
            {keys.year && (
              <>
                <span className="faint" aria-hidden="true"> · </span>
                <InlineMediaField
                  className="media-year"
                  inputClassName="is-year"
                  inputMode="numeric"
                  value={entry.year ?? ''}
                  placeholder="Add year"
                  label="Year"
                  testId="media-year"
                  validate={normalizeYearInput}
                  onCommit={(nextValue) => commitMetadata('year', nextValue, entry.year ?? '')}
                />
              </>
            )}
          </p>
          {onSaveLists ? <>
            {keys.genre && <MediaLabels suggestions={props.genreSuggestions} label="Genres" property={key(keys.genre)} values={propertyList(field(properties, keys.genre))} onSave={onSaveLists} />}
            <MediaLabels label="Tags" property={key('tags')} values={propertyList(field(properties, 'tags'))} onSave={onSaveLists} />
          </> : <ul className="media-genres" data-testid="media-genres">{entry.genres.map((genre) => <li key={genre} className="media-genre">{genre}</li>)}</ul>}
          <div className="media-fields">
            {onLogActivity ? (
              <div className="media-date-block">
                <span className="tile-label">{spec.dateLabel}</span>
                <div className="media-date-line">
                  <span
                    className={entry.date ? 'media-date-summary' : 'media-date-summary is-empty'}
                    data-testid="media-date-summary"
                  >
                    {entry.date ?? 'Not yet'}
                  </span>
                  <RelogPopover
                    kind={spec.kind}
                    dateLabel={spec.dateLabel}
                    currentDate={entry.date}
                    busy={logBusy}
                    error={logError}
                    onClearError={() => setLogError(undefined)}
                    onLog={runLogActivity}
                  />
                </div>
              </div>
            ) : (
              <ValueField label={spec.dateLabel} value={entry.date} kind="date" onCommit={(value) => onSetProperty(key(keys.date), value)} testId="media-date" />
            )}
            {keys.started && (
              <ValueField label="Started" value={entry.started} kind="date" onCommit={(value) => onSetProperty(key(keys.started ?? 'Started'), value)} testId="media-started" />
            )}
            {took !== undefined && took >= 0 && <p className="media-took">read in {took === 1 ? 'a day' : `${took} days`}</p>}
          </div>
        </div>

        <div className="media-aside">
          <RatingRing value={entry.rating} onSet={(value) => onSetProperty(key(keys.rating), String(value))} />
          <ValueField label="Rating" value={entry.rating === undefined ? undefined : String(entry.rating)} kind="rating" onCommit={(value) => onSetProperty(key(keys.rating), value)} testId="rating-field" />
        </div>
      </header>

      {spec.kind === 'album' && onSaveLists ? <AlbumTracks title={entry.title} maker={entry.maker} tracks={propertyList(field(properties, 'tracks'))} favorites={entry.tracks} favoriteKey={key(keys.tracks ?? 'favorite tracks')} onSave={onSaveLists} /> : entry.tracks.length > 0 && <section className="card glass media-tracks" data-testid="media-tracks"><p className="tile-label">Favorite tracks</p><ol>{entry.tracks.map((track) => <li key={track}><span>{/^\d+$/.test(track) ? `Track ${track}` : readableTrackTitle(track)}</span><span className="track-star"><ToolMark name="star" /></span></li>)}</ol></section>}

      <Thoughts
        spec={spec}
        path={path}
        text={text}
        files={files}
        vaultRoot={vaultRoot}
        headings={headings}
        texts={texts}
        scrollToHeading={scrollToHeading}
        cover={cover?.link}
        onOpenLink={onOpenLink}
        onHeadingSettled={onHeadingSettled}
        onOpenConnections={onOpenConnections}
        onExternalNoteUpdated={onExternalNoteUpdated}
        linkTargets={linkTargets}
        onSave={onSaveThoughts}
        onUnsaved={onUnsavedThoughts}
        onFlush={holdFlush}
      />
      {(() => {
        const zone = systemCalendarZone();
        const activityRows = mediaActivityRows(entry, spec, zone);
        if (!entry.addedAt && !activityRows.length) return null;
        return (
          <section className="media-activity" data-testid="media-activity">
            <p className="tile-label">Activity</p>
            {activityError && (
              <p className="note-warning" role="alert" data-testid="media-activity-error">
                {activityError}
              </p>
            )}
            <ul className="media-activity-list">
              {activityRows.map((item) => {
                const parsed = item.at ? parseIsoTimestamp(item.at, zone) : undefined;
                const whenLabel = parsed ? `${parsed.day} · ${parsed.clock}` : item.date;
                const confirming = confirmRowId === item.id;
                const needsConfirm = item.source === 'log' && Boolean(item.note);
                const busy = removingRowId === item.id;
                return (
                  <li
                    key={item.id}
                    className="media-activity-row"
                    data-testid="media-activity-row"
                    data-source={item.source}
                  >
                    <span className="media-activity-verb">{item.verb}</span>
                    {item.source === 'log' && item.note && <span className="media-activity-note">{item.note}</span>}
                    <span className="media-activity-tail">
                      <span className="media-activity-when">
                        {parsed ? (
                          <time dateTime={parsed.iso}>{parsed.day} · {parsed.clock}</time>
                        ) : (
                          <span>{item.date}</span>
                        )}
                      </span>
                      {onRemoveActivity && (
                        confirming ? (
                          <span className="media-activity-confirm" role="group" aria-label={`Confirm removing ${item.verb} on ${whenLabel}`}>
                            <button
                              type="button"
                              className="media-activity-confirm-btn"
                              disabled={Boolean(removingRowId)}
                              data-testid="media-activity-confirm-delete"
                              onClick={() => void runRemoveActivity(item)}
                            >
                              {busy ? 'Removing…' : 'Remove'}
                            </button>
                            <button
                              type="button"
                              className="media-activity-cancel-btn"
                              disabled={Boolean(removingRowId)}
                              data-testid="media-activity-cancel-delete"
                              onClick={() => setConfirmRowId(undefined)}
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="media-activity-delete"
                            disabled={Boolean(removingRowId)}
                            aria-label={`Remove ${item.verb} on ${whenLabel}`}
                            title={`Remove ${item.verb} on ${whenLabel}`}
                            data-testid="media-activity-delete"
                            onClick={() => {
                              if (needsConfirm) {
                                setConfirmRowId(item.id);
                              } else {
                                void runRemoveActivity(item);
                              }
                            }}
                          >
                            ×
                          </button>
                        )
                      )}
                    </span>
                  </li>
                );
              })}
              {entry.addedAt && (() => {
                const parsed = parseIsoTimestamp(entry.addedAt, zone);
                return (
                  <li className="media-activity-row" data-testid="media-activity-added">
                    <span className="media-activity-verb">Added</span>
                    <span className="media-activity-when">
                      {parsed ? <time dateTime={parsed.iso}>{parsed.day} · {parsed.clock}</time> : <span>{entry.addedAt}</span>}
                    </span>
                  </li>
                );
              })()}
            </ul>
          </section>
        );
      })()}
    </div>
  );
}
