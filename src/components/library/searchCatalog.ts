import { KINDS, type MediaKind } from '../../lib/library';
import { coalescedLookup, parseSearch, readDetails, runAlbumSearch, searchRequests, type Service } from '../../lib/lookup';
import { lookupJson } from '../../lib/api';

const ask = (url: string) => coalescedLookup(url, lookupJson);

/** Resolve only the selected media catalogue through Epizen's bounded lookup API. */
export async function searchCatalog(kind: MediaKind, query: string) {
  const source = KINDS.find((spec) => spec.kind === kind)?.source;
  if (!source) return [];
  if (kind === 'album') {
    const outcome = await runAlbumSearch({ source, query }, ask);
    if (!outcome.results.length && outcome.attempts.length && outcome.attempts.every((attempt) => !attempt.ok)) {
      throw new Error('The catalogue is unavailable. You can still enter this title manually.');
    }
    // Never fan out 8 eager MusicBrainz detail calls; search results already carry title, artist, year and cover.
    return outcome.results.slice(0, 8);
  }
  const answers: Partial<Record<Service, unknown>> = {};
  const results = await Promise.allSettled(searchRequests(source, query).map(async ({ service, url }) => { answers[service] = await ask(url); }));
  if (results.every((result) => result.status === 'rejected') && results.length) {
    throw new Error('The catalogue is unavailable. You can still enter this title manually.');
  }
  const found = parseSearch(source, answers).slice(0, 8);
  return Promise.all(
    found.map((result, index) => (result.details || index >= 3 ? Promise.resolve(result) : readDetails(result, ask).catch(() => result))),
  );
}
