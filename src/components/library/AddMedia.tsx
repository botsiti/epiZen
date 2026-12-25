import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createNote, fetchImageIntoVault, lookupJson, saveMediaCover, type VaultFile } from '../../lib/api';
import type { VaultDelta } from '../../lib/vaultDelta';
import {
  coverPath,
  draftProblem,
  findOverview,
  genreName,
  isoDate,
  logMediaActivity,
  mediaNoteText,
  noteFileName,
  notePath,
  type KindSpec,
  type MediaDraft,
} from '../../lib/library';
import { lookupAlbumTracks } from '../../lib/albumTracks';
import { formatOffsetIso } from '../../lib/capture';
import { formatDate } from '../../lib/dates';
import { readDay } from '../../lib/datePicker';
import type { PodcastArtwork } from '../../lib/podcasts';
import { DEFAULT_STOREFRONT, SOURCE_OPTIONS, type AlbumStorefront } from '../../lib/librarySources';
import {
  createLookupCache,
  episodeLength,
  filterEpisodes,
  parseAlbumQuery,
  parseEpisodes,
  parseSearch,
  readDetails,
  runAlbumSearch,
  SEARCH_PAUSE,
  searchRequests,
  SERVICE_NAMES,
  SOURCE_NAMES,
  SOURCE_SERVICES,
  type AlbumSearchOutcome,
  type EpisodeResult,
  type LookupResult,
  type Service,
  type Source,
} from '../../lib/lookup';
import { useEscape } from '../calendar/useEscape';
import { DateField } from '../DateField';
import { order } from '../periodic/effects';
import { LookupCover, RatingRing } from './parts';
import { MediaCoverPicker } from './MediaCoverPicker';
import { GenreSuggestions } from './GenreSuggestions';

interface Props {
  vaultRoot: string;
  spec: KindSpec & { source: NonNullable<KindSpec['source']> };
  files: VaultFile[];
  today: Date;
  genreSuggestions?: string[];
  podcastArtwork?: PodcastArtwork;
  storefront?: AlbumStorefront;
  onClose: () => void;
  /** The note was created: read the vault again and open it. */
  onCreated: (path: string) => Promise<void>;
  onDelta?: (delta: VaultDelta) => void;
}

/** The answers to one search so far, by service, and what the search before it showed until they come. */
interface Answers {
  /** The search's requests, as one key. */
  key: string;
  answers: Partial<Record<Service, unknown>>;
  pending: Service[];
  failed: Partial<Record<Service, string>>;
  previous: LookupResult[];
}

interface AlbumAnswer {
  key: string;
  pending: boolean;
  outcome?: AlbumSearchOutcome;
  previous: LookupResult[];
}

/** What a search shows: its own answers once one has landed, and until then what the one before it showed. */
const shownBy = (source: Source, found?: Answers) => (!found ? [] : Object.keys(found.answers).length ? parseSearch(source, found.answers) : found.previous);

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

const a = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
const names = (services: Service[]) => services.map((service) => SERVICE_NAMES[service]).join(' and ');

// What a picked result reads before its form opens (an album's MusicBrainz page, a Wikipedia
// result's Wikidata item), once per result for the session. A Wikipedia result's is read ahead
// as it is pointed at, so picking it is usually instant; one that fails is tried again next time.
const reads = new Map<string, Promise<LookupResult>>();
function details(result: LookupResult): Promise<LookupResult> {
  let read = reads.get(result.id);
  if (!read) {
    read = readDetails(result, lookupJson).catch(() => {
      reads.delete(result.id);
      return result;
    });
    reads.set(result.id, read);
  }
  return read;
}

/**
 * Adds an album, film, book or podcast episode, after Bookmory's search and add form: search as
 * you type, pick a result (for a podcast, a show and then one of its episodes), check what it
 * filled in, set the rating and the date, save. Saving downloads the cover into the kind's
 * `_attachments` folder and writes the note in the vault's format.
 */
export function AddMedia({
  vaultRoot,
  spec,
  files,
  today,
  genreSuggestions = [],
  podcastArtwork = 'show',
  storefront = DEFAULT_STOREFRONT,
  onClose,
  onCreated,
  onDelta,
}: Props) {
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [composing, setComposing] = useState(false);
  const [sourceOverride, setSourceOverride] = useState<Source>();
  const [retryNonce, setRetryNonce] = useState(0);
  const sessionCache = useMemo(() => createLookupCache(), []);
  const [answer, setAnswer] = useState<Answers>();
  const [albumAnswer, setAlbumAnswer] = useState<AlbumAnswer>();
  // A podcast's show, picked: its episodes are listed to pick one from.
  const [show, setShow] = useState<LookupResult>();
  const [picked, setPicked] = useState<LookupResult>();
  const [manual, setManual] = useState(false);

  const isAlbum = spec.kind === 'album';
  const activeSource: Source = isAlbum && sourceOverride ? sourceOverride : spec.source;
  const normalizedAlbumQuery = useMemo(() => (isAlbum ? parseAlbumQuery(query).normalized : ''), [isAlbum, query]);
  const albumKey = isAlbum && normalizedAlbumQuery.length >= 2 ? `${activeSource}|${storefront}|${normalizedAlbumQuery}|${retryNonce}` : '';
  const requests = useMemo(() => (isAlbum ? [] : searchRequests(activeSource, query, storefront)), [isAlbum, activeSource, query, storefront]);
  const key = isAlbum ? albumKey : `${requests.map((request) => request.url).join(' ')}|${retryNonce}`;

  // Album search: debounced, IME-safe, abortable sequential search (Auto: iTunes -> MusicBrainz -> Wikipedia).
  useEffect(() => {
    if (!isAlbum || !albumKey || composing) return;
    const controller = new AbortController();
    const bypassCache = retryNonce > 0;
    const timer = setTimeout(() => {
      setAlbumAnswer((prev) => ({
        key: albumKey,
        pending: true,
        previous: prev?.outcome?.results.length ? prev.outcome.results : prev?.previous ?? [],
      }));
      void runAlbumSearch(
        { source: activeSource, query: normalizedAlbumQuery, storefront, signal: controller.signal },
        (url) => sessionCache.ask(url, lookupJson, { bypassCache }),
      ).then((outcome) => {
        if (controller.signal.aborted) return;
        setAlbumAnswer((prev) => (prev?.key === albumKey ? { key: albumKey, pending: false, outcome, previous: outcome.results } : prev));
      });
    }, retryNonce > 0 ? 0 : SEARCH_PAUSE[activeSource]);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isAlbum, albumKey, activeSource, normalizedAlbumQuery, storefront, composing, retryNonce, sessionCache]);

  // Non-album searches: ask every service at once when typing pauses, and show each answer as it lands.
  useEffect(() => {
    if (isAlbum || !requests.length || composing) return;
    let cancelled = false;
    const bypassCache = retryNonce > 0;
    const timer = setTimeout(() => {
      setAnswer((prev) => ({ key, answers: {}, pending: requests.map((request) => request.service), failed: {}, previous: shownBy(activeSource, prev) }));
      for (const { service, url } of requests) {
        const settle = (change: (prev: Answers) => Answers) => !cancelled && setAnswer((prev) => (prev?.key === key ? change(prev) : prev));
        const done = (prev: Answers) => prev.pending.filter((other) => other !== service);
        void sessionCache.ask(url, lookupJson, { bypassCache })
          .then((json) => settle((prev) => ({ ...prev, answers: { ...prev.answers, [service]: json }, pending: done(prev) })))
          .catch((err: unknown) => settle((prev) => ({ ...prev, failed: { ...prev.failed, [service]: reason(err) }, pending: done(prev) })));
      }
    }, retryNonce > 0 ? 0 : SEARCH_PAUSE[activeSource]);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isAlbum, requests, key, activeSource, composing, retryNonce, sessionCache]);

  const current = !isAlbum && requests.length && answer?.key === key ? answer : undefined;
  const answered = current ? (Object.keys(current.answers) as Service[]) : [];
  const currentAlbum = isAlbum && albumKey && albumAnswer?.key === albumKey ? albumAnswer : undefined;
  const albumOutcome = currentAlbum?.outcome;
  // Until the first answer to this search lands, the last results stay.
  const results = isAlbum
    ? albumKey
      ? currentAlbum?.outcome
        ? currentAlbum.outcome.results
        : currentAlbum?.previous ?? albumAnswer?.outcome?.results ?? []
      : []
    : requests.length
      ? shownBy(activeSource, answer)
      : [];
  const pending = isAlbum
    ? albumKey
      ? currentAlbum
        ? currentAlbum.pending
          ? SOURCE_SERVICES[activeSource]
          : []
        : SOURCE_SERVICES[activeSource]
      : []
    : current
      ? current.pending
      : requests.map((request) => request.service);
  const failed = current ? (Object.keys(current.failed) as Service[]) : [];
  const albumFailed = isAlbum && albumOutcome ? albumOutcome.attempts.filter((attempt) => !attempt.ok) : [];
  const albumAllFailed = isAlbum && Boolean(albumOutcome?.attempts.length) && albumFailed.length === albumOutcome!.attempts.length;
  const source = SOURCE_NAMES[activeSource];
  const activeServiceLabel = isAlbum && albumOutcome?.activeService ? SERVICE_NAMES[albumOutcome.activeService] : undefined;
  const kickerSource = isAlbum && activeSource === 'auto-album' && activeServiceLabel
    ? `${source} · ${activeServiceLabel}${albumOutcome?.storefrontUsed && albumOutcome.storefrontUsed !== 'us' ? ` (${albumOutcome.storefrontUsed.toUpperCase()})` : ''}`
    : source;

  const hint = isAlbum
    ? !albumKey
      ? activeSource === 'auto-album'
        ? 'Searches iTunes first, then MusicBrainz and Wikipedia as you type. Nothing is sent until you do.'
        : `Searches ${source} as you type. Nothing is sent until you do.`
      : pending.length
        ? activeSource === 'auto-album'
          ? 'Searching catalogues…'
          : `Asking ${source}…`
        : albumAllFailed
          ? `${activeSource === 'auto-album' ? 'Album catalogues' : source} didn't answer: ${albumFailed.at(-1)?.error ?? 'no reason given'}.`
          : !results.length
            ? `Nothing found for “${normalizedAlbumQuery}”.`
            : albumOutcome?.fellBackFrom && activeServiceLabel
              ? `${results.length} found on ${activeServiceLabel} (fallback from ${SERVICE_NAMES[albumOutcome.fellBackFrom]}).`
              : `${results.length} found on ${activeServiceLabel ?? source}${albumOutcome?.storefrontUsed && albumOutcome.storefrontUsed !== 'us' ? ` (${albumOutcome.storefrontUsed.toUpperCase()})` : ''}.`
    : !requests.length
      ? `Searches ${source} as you type${activeSource === 'itunes-podcast' ? ', then lists the show’s episodes' : activeSource === 'wikipedia-podcast' ? '; enter the episode title after choosing a show' : ''}. Nothing is sent until you do.`
      : pending.length && !answered.length
        ? `Asking ${source}…`
        : pending.length
          ? `Asking ${names(pending)}…`
          : failed.length === requests.length
            ? `${source} didn't answer: ${failed.map((service) => current?.failed[service]).find(Boolean) ?? 'no reason given'}.`
            : !results.length
              ? `Nothing found for “${query.trim()}”.`
              : failed.length
                ? `${names(failed)} didn't answer; these are from ${names(answered)}.`
                : `${results.length} found on ${source}.`;
  const mixed = !isAlbum && SOURCE_SERVICES[activeSource].length > 1;
  const canRetry = Boolean((isAlbum && albumKey && !pending.length && (albumAllFailed || !results.length)) || (!isAlbum && requests.length && !pending.length && failed.length === requests.length));

  const form = picked !== undefined || manual;
  const back = () => {
    setPicked(undefined);
    setManual(false);
  };
  // Escape steps back: from the form to the list it came from, from a show's episodes to the shows, then out.
  useEscape(() => {
    if (saving) return;
    if (form) return back();
    if (show) return setShow(undefined);
    onClose();
  });
  const episode = spec.kind === 'podcast';

  return (
    <div className="add-backdrop" onMouseDown={(event) => !saving && event.target === event.currentTarget && onClose()} data-testid="media-add">
      <div className="add-sheet" role="dialog" aria-modal="true" aria-label={`Add ${a(episode ? 'episode' : spec.one)}`}>
        <div className="add-top">
          <div>
            <p className="kicker" data-testid="add-source-kicker">
              Add {a(episode ? 'podcast episode' : spec.one)} · {kickerSource}
            </p>
            <h2 className="add-title">{form ? 'Rate it' : show ? 'Pick the episode' : episode ? 'Find the show' : `Find ${a(spec.one)}`}</h2>
          </div>
          <button type="button" className="wizard-round is-small" disabled={saving} onClick={onClose} aria-label="Close" title="Close (Esc)">
            ×
          </button>
        </div>
        {form ? (
          <AddForm
            saving={saving} setSaving={setSaving}
            vaultRoot={vaultRoot}
            key={picked?.id ?? 'manual'}
            spec={spec}
            files={files}
            genreSuggestions={genreSuggestions}
            today={today}
            result={picked}
            backLabel={show ? '← Episodes' : '← Results'}
            onBack={back}
            onCreated={onCreated}
            onDelta={onDelta}
          />
        ) : show ? (
          <Episodes
            show={show}
            artwork={podcastArtwork}
            onPick={setPicked}
            onManual={() => setPicked({ id: `manual-${show.id}`, title: '', maker: show.title, genres: show.genres, thumb: show.thumb, cover: show.cover })}
            onBack={() => setShow(undefined)}
          />
        ) : (
          <div className="add-body">
            <input
              className="add-search"
              type="search"
              value={query}
              onChange={(event) => {
                setRetryNonce(0);
                setQuery(event.target.value);
              }}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(event) => {
                setComposing(false);
                setRetryNonce(0);
                setQuery(event.currentTarget.value);
              }}
              placeholder={{ album: 'Album or artist', film: 'Film title', book: 'Title or author', podcast: 'Show or host', video: '' }[spec.kind]}
              autoFocus
              spellCheck={false}
              data-testid="add-search"
            />
            <div className="add-hint-row">
              <p className="add-hint" data-testid="add-hint">
                {hint}
              </p>
              {(isAlbum || canRetry) && (
                <div className="add-source-controls" role="group" aria-label="Search source controls">
                  {canRetry && (
                    <button
                      type="button"
                      className="add-source-chip"
                      data-testid="add-retry"
                      onClick={() => setRetryNonce((n) => n + 1)}
                    >
                      Retry
                    </button>
                  )}
                  {isAlbum && SOURCE_OPTIONS.album.map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      className={activeSource === candidate ? 'add-source-chip is-active' : 'add-source-chip'}
                      aria-pressed={activeSource === candidate}
                      data-testid={`add-source-${candidate}`}
                      onClick={() => {
                        setSourceOverride(candidate);
                        setRetryNonce(0);
                      }}
                    >
                      {SOURCE_NAMES[candidate]}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <ul className="add-results">
              {results.map((result, i) => (
                <li key={result.id} className="rise" style={order(Math.min(i, 10))}>
                  <ResultCard spec={spec} result={result} mixed={mixed} onPick={(found) => (found.episodes ? setShow(found) : spec.kind === 'podcast' ? setPicked({ ...found, title: '', maker: found.title, year: undefined }) : setPicked(found))} />
                </li>
              ))}
              <li>
                <button type="button" className="add-result is-manual" onClick={() => setManual(true)} data-testid="add-manual">
                  <span className="add-result-plus" aria-hidden="true">
                    +
                  </span>
                  <span className="add-result-text">
                    <span className="add-result-title">Not there? Enter it yourself</span>
                    <span className="add-result-meta">An empty form, without a cover</span>
                  </span>
                </button>
              </li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/** A result: its cover, its title, who made it and when (or what its source says it is), and, when a search asks more than one service, which one it is from. */
function ResultCard({ spec, result, mixed, onPick }: { spec: KindSpec; result: LookupResult; mixed: boolean; onPick: (result: LookupResult) => void }) {
  const [reading, setReading] = useState(false);
  const needs = Boolean(result.details ?? result.wikidata);
  const pick = () => {
    if (!needs) return onPick(result);
    setReading(true);
    void details(result).then(onPick);
  };
  // Wikidata is read ahead; MusicBrainz takes a request a second, so an album is read only once picked.
  const ahead = () => {
    if (result.wikidata) void details(result);
  };
  return (
    <button type="button" className="add-result" onClick={pick} onPointerEnter={ahead} onFocus={ahead} disabled={reading} data-testid="add-result" data-id={result.id} data-from={result.from}>
      <LookupCover url={result.thumb} title={result.title} className={`add-result-cover is-${spec.kind}`} />
      <span className="add-result-text">
        <span className="add-result-title">{result.title}</span>
        <span className="add-result-meta">{result.about ?? [result.maker, result.year].filter(Boolean).join(' · ')}</span>
        {(result.note || result.genres.length > 0) && <span className="add-result-note">{[result.note, ...result.genres].filter(Boolean).join(' · ')}</span>}
      </span>
      {reading ? (
        <span className="add-result-reading">Reading…</span>
      ) : (
        mixed &&
        result.from && (
          <span className="add-result-from" data-testid="add-result-from">
            {SERVICE_NAMES[result.from]}
          </span>
        )
      )}
    </button>
  );
}

function AddForm({
  saving, setSaving, vaultRoot,
  spec,
  files,
  genreSuggestions,
  today,
  result,
  backLabel,
  onBack,
  onCreated,
  onDelta,
}: {
  saving: boolean;
  setSaving: (saving: boolean) => void;
  vaultRoot: string;
  spec: KindSpec;
  files: VaultFile[];
  genreSuggestions: string[];
  today: Date;
  result?: LookupResult;
  backLabel: string;
  onBack: () => void;
  onCreated: (path: string) => Promise<void>;
  onDelta?: (delta: VaultDelta) => void;
}) {
  const [draft, setDraft] = useState<MediaDraft>(() => ({
    title: result?.title ?? '',
    maker: result?.maker ?? '',
    year: result?.year ?? '',
    genres: result?.genres ?? [],
    rating: '',
    date: '',
    started: '',
  }));
  const [logNow, setLogNow] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [coverFile, setCoverFile] = useState<File>();
  const [trackText, setTrackText] = useState('');
  const [genre, setGenre] = useState('');
  const [error, setError] = useState<string>();
  // A cover that couldn't be downloaded: the next Save goes on without it.
  const [noCover, setNoCover] = useState(!result?.cover);
  const set = (patch: Partial<MediaDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const target = notePath(spec, draft.title, files);
  const addGenre = () => {
    const name = genreName(genre);
    if (name && !draft.genres.map(genreName).includes(name)) set({ genres: [...draft.genres, name] });
    setGenre('');
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const problem = draftProblem(draft) ?? (target.taken ? `There is a note called “${target.path.split('/').pop()}” already. Change the title to keep both.` : undefined);
    if (problem) return setError(problem);
    setSaving(true);
    setError(undefined);
    // Tracks are optional enrichment with a short independent timeout so Save never stalls.
    let trackList = trackText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (spec.kind === 'album' && !trackList.length) {
      trackList = await lookupAlbumTracks(draft.title, draft.maker, result, lookupJson, { timeoutMs: 2_000 }).catch(() => []);
    }
    if (!active.current) return;
    let cover: string | undefined;
    const imagePath = coverPath(spec, draft.title, files);
    if (coverFile) {
      try {
        const bytes = new Uint8Array(await coverFile.arrayBuffer());
        if (!active.current) return;
        cover = await saveMediaCover(vaultRoot, imagePath, bytes);
      } catch (err) {
        setSaving(false);
        return setError(`The selected cover couldn't be saved: ${reason(err)}`);
      }
    } else if (result?.cover && !noCover) {
      try {
        cover = await fetchImageIntoVault(result.cover, imagePath, vaultRoot);
      } catch (err) {
        if (result.coverFallback && result.coverFallback !== result.cover) {
          try {
            cover = await fetchImageIntoVault(result.coverFallback, imagePath, vaultRoot);
          } catch (fallbackErr) {
            setSaving(false);
            setNoCover(true);
            return setError(`The cover couldn't be downloaded: ${reason(fallbackErr)}. Save again to add the ${spec.one} without it.`);
          }
        } else {
          setSaving(false);
          setNoCover(true);
          return setError(`The cover couldn't be downloaded: ${reason(err)}. Save again to add the ${spec.one} without it.`);
        }
      }
    }
    if (!active.current) return;
    const nowMs = Date.now();
    const addedAt = formatOffsetIso(nowMs).iso;
    const effectiveDate = logNow ? '' : draft.date.trim();
    const year = Number((effectiveDate || isoDate(today)).slice(0, 4));
    let text = mediaNoteText(
      spec,
      { ...draft, date: effectiveDate, trackList, addedAt },
      { overview: findOverview(spec, files, year), cover },
    );
    if (logNow) {
      text = logMediaActivity(text, spec, { at: nowMs }).text;
    }
    try {
      await createNote(target.path, text, vaultRoot);
    } catch (err) {
      setSaving(false);
      return setError(`The note wasn't created: ${reason(err)}.${cover ? ` Its cover was saved as ${cover}.` : ''}`);
    }
    if (active.current) {
      const addedFiles: VaultFile[] = [{ path: target.path, kind: 'note', modified: Date.now(), size: new TextEncoder().encode(text).length }];
      if (cover) addedFiles.push({ path: cover, kind: 'image', modified: Date.now() });
      onDelta?.({ files: addedFiles, notes: [{ path: target.path, text }] });
      await onCreated(target.path);
    }
  };

  const rating = /^\d{1,3}$/.test(draft.rating) ? Math.min(100, Number(draft.rating)) : undefined;
  return (
    <form className="add-body add-form" inert={saving} aria-busy={saving} onSubmit={(event) => void save(event)} data-testid="add-form">
      <div className="add-form-cover">
        <MediaCoverPicker kind={spec.kind} onChange={setCoverFile}>
          <LookupCover url={noCover ? undefined : result?.cover} title={draft.title || 'No cover'} className={`add-cover is-${spec.kind}`} onFound={(found) => !found && setNoCover(true)} />
        </MediaCoverPicker>
        <RatingRing value={rating} onSet={(value) => set({ rating: String(value) })} size={136} />
      </div>
      <div className="add-fields">
        <label className="field">
          <span>Title</span>
          <input value={draft.title} onChange={(event) => set({ title: event.target.value })} data-testid="add-title" />
        </label>
        <div className="add-pair">
          <label className="field">
            <span>{spec.makerLabel}</span>
            <input value={draft.maker} onChange={(event) => set({ maker: event.target.value })} data-testid="add-maker" />
          </label>
          {spec.keys.year && (
            <label className="field is-short">
              <span>Year</span>
              <input value={draft.year} inputMode="numeric" onChange={(event) => set({ year: event.target.value })} data-testid="add-year" />
            </label>
          )}
        </div>
        <div className="field" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) addGenre(); }}>
          <span>Genres</span>
          <div className="add-genres">
            {draft.genres.map((name) => (
              <button key={name} type="button" className="media-genre is-removable" onClick={() => set({ genres: draft.genres.filter((g) => g !== name) })} title={`Remove ${name}`}>
                {name} <span aria-hidden="true">×</span>
              </button>
            ))}
            <input
              value={genre}
              onChange={(event) => setGenre(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ',') {
                  event.preventDefault();
                  addGenre();
                }
              }}
              aria-label="Add genres"
              placeholder="add a genre"
              data-testid="add-genre"
            />
          </div>
          <GenreSuggestions query={genre} selected={draft.genres} suggestions={genreSuggestions} onSelect={(name) => { set({ genres: [...draft.genres, name] }); setGenre(''); }} />
        </div>
        <div className="add-pair">
          <label className="field is-short">
            <span>Rating</span>
            <input value={draft.rating} inputMode="numeric" placeholder="0–100" onChange={(event) => set({ rating: event.target.value.trim() })} data-testid="add-rating" />
          </label>
          <div className="field">
            <span>{spec.dateLabel}</span>
            <div className="add-log-mode" role="group" aria-label="Logging mode">
              <button
                type="button"
                className={!logNow && !draft.date.trim() ? 'nav-chip is-action' : 'nav-chip'}
                aria-pressed={!logNow && !draft.date.trim()}
                data-testid="add-mode-only"
                onClick={() => {
                  setLogNow(false);
                  set({ date: '' });
                }}
              >
                Add only
              </button>
              <button
                type="button"
                className={logNow ? 'nav-chip is-action' : 'nav-chip'}
                aria-pressed={logNow}
                data-testid="add-mode-log-now"
                onClick={() => {
                  setLogNow(true);
                  set({ date: isoDate(today) });
                }}
              >
                Log now
              </button>
            </div>
            <DateField
              value={logNow ? isoDate(today) : draft.date}
              onChange={(date) => {
                setLogNow(false);
                set({ date });
              }}
              label={spec.dateLabel}
              today={today}
              testId="add-date"
              inputProps={{ placeholder: 'Optional past date (YYYY-MM-DD)' }}
            />
          </div>
          {spec.keys.started && (
            <label className="field">
              <span>Started</span>
              <DateField value={draft.started} onChange={(started) => set({ started })} label="Started" today={today} testId="add-started" />
            </label>
          )}
        </div>
        {spec.kind === 'album' && <label className="field">
          <span>Track list</span>
          <textarea value={trackText} rows={3} onChange={(event) => setTrackText(event.currentTarget.value)}
            placeholder="One title per line. Leave blank to look up tracks on Wikipedia." />
        </label>}
        {noteFileName(draft.title) && (
          <p className={target.taken ? 'add-where is-taken' : 'add-where'} data-testid="add-where">
            {target.taken ? 'Taken: ' : 'Saves '}
            <code>{target.path}</code>
            {(coverFile || (!noCover && result?.cover)) && <> and its cover in _attachments</>}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert" data-testid="add-error">
            {error}
          </p>
        )}
        <div className="add-actions">
          <button type="button" className="nav-chip" onClick={onBack} data-testid="add-back">
            {backLabel}
          </button>
          <button type="submit" className="primary-button" disabled={saving} data-testid="add-save">
            {saving ? 'Saving…' : `Save ${spec.kind === 'podcast' ? 'episode' : spec.one}`}
          </button>
        </div>
      </div>
    </form>
  );
}

// At most this many episodes are drawn at once; typing narrows them.
const SHOWN_EPISODES = 60;

type Listing = { state: 'loading' } | { state: 'done'; episodes: EpisodeResult[] } | { state: 'error'; message: string };

/** A picked show's latest episodes, newest first, narrowed by what is typed (here, without asking again). */
function Episodes({ show, artwork, onPick, onManual, onBack }: { show: LookupResult; artwork: PodcastArtwork; onPick: (episode: EpisodeResult) => void; onManual: () => void; onBack: () => void }) {
  const [listing, setListing] = useState<Listing>({ state: 'loading' });
  const [filter, setFilter] = useState('');
  useEffect(() => {
    if (!show.episodes) return;
    let cancelled = false;
    lookupJson(show.episodes)
      .then((json) => !cancelled && setListing({ state: 'done', episodes: parseEpisodes(json, show, artwork) }))
      .catch((err: unknown) => !cancelled && setListing({ state: 'error', message: reason(err) }));
    return () => {
      cancelled = true;
    };
  }, [show, artwork]);
  const episodes = listing.state === 'done' ? listing.episodes : [];
  const shown = filterEpisodes(episodes, filter);
  const words = filter.trim();
  return (
    <div className="add-body" data-testid="add-episodes">
      <div className="add-show">
        <LookupCover url={show.thumb} title={show.title} className="add-result-cover is-podcast" />
        <span className="add-result-text">
          <span className="add-result-title" data-testid="add-show-title">
            {show.title}
          </span>
          <span className="add-result-meta">{show.maker}</span>
          {(show.note || show.genres.length > 0) && <span className="add-result-note">{[show.note, ...show.genres].filter(Boolean).join(' · ')}</span>}
        </span>
        <button type="button" className="nav-chip" onClick={onBack} data-testid="add-shows">
          ← Shows
        </button>
      </div>
      <input
        className="add-search"
        type="search"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Filter by title or guest"
        autoFocus
        spellCheck={false}
        data-testid="episode-filter"
      />
      <p className="add-hint" data-testid="episode-hint">
        {listing.state === 'loading'
          ? 'Asking iTunes for its episodes…'
          : listing.state === 'error'
            ? `iTunes didn't answer: ${listing.message}.`
            : !episodes.length
              ? 'iTunes lists no episodes for this show.'
              : words && !shown.length
                ? `No episode here has “${words}”.`
                : `${words ? `${shown.length} of the` : 'The'} latest ${episodes.length} episodes${shown.length > SHOWN_EPISODES ? `, the first ${SHOWN_EPISODES} shown` : ''}. Typing narrows them here; nothing more is sent.`}
      </p>
      <ul className="add-results">
        {shown.slice(0, SHOWN_EPISODES).map((found, i) => (
          <li key={found.id} className="rise" style={order(Math.min(i, 10))}>
            <EpisodeRow episode={found} onPick={onPick} />
          </li>
        ))}
        <li>
          <button type="button" className="add-result is-manual" onClick={onManual} data-testid="add-manual">
            <span className="add-result-plus" aria-hidden="true">
              +
            </span>
            <span className="add-result-text">
              <span className="add-result-title">Not there? Enter it yourself</span>
              <span className="add-result-meta">The form with {show.title}{show.cover ? ' and its cover' : ''} filled in</span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  );
}

/** An episode: the day it came out as a small calendar leaf, its title, its date and length, and the start of what it is about. */
function EpisodeRow({ episode, onPick }: { episode: EpisodeResult; onPick: (episode: EpisodeResult) => void }) {
  const released = readDay(episode.released);
  return (
    <button type="button" className="add-result add-episode" onClick={() => onPick(episode)} data-testid="add-episode" data-id={episode.id}>
      <span className="add-episode-leaf" aria-hidden="true">
        {released ? (
          <>
            <span className="add-episode-month">{formatDate(released, 'MMM')}</span>
            <span className="add-episode-day">{released.getDate()}</span>
            <span className="add-episode-year">{released.getFullYear()}</span>
          </>
        ) : (
          <span className="add-episode-month">—</span>
        )}
      </span>
      <span className="add-result-text">
        <span className="add-result-title">{episode.title}</span>
        <span className="add-result-meta">{[released && formatDate(released, 'D MMMM YYYY'), episode.minutes && episodeLength(episode.minutes)].filter(Boolean).join(' · ')}</span>
        {episode.about && <span className="add-episode-about">{episode.about}</span>}
      </span>
    </button>
  );
}
