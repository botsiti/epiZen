import { KINDS, type MediaKind } from '../../lib/library';
import { parseSearch, readDetails, searchRequests, type Service } from '../../lib/lookup';
import { lookupJson } from '../../lib/api';

/** Resolve only the selected media catalogue through Epizen's bounded lookup API. */
export async function searchCatalog(kind: MediaKind, query: string) {
  const source = KINDS.find((spec) => spec.kind === kind)?.source;
  if (!source) return [];
  const answers: Partial<Record<Service, unknown>> = {};
  const results = await Promise.allSettled(searchRequests(source, query).map(async ({ service, url }) => { answers[service] = await lookupJson(url); }));
  if (results.every((result) => result.status === 'rejected') && results.length) throw new Error('The catalogue is unavailable. You can still enter this title manually.');
  const found = parseSearch(source, answers).slice(0, 8);
  return Promise.all(found.map((result) => readDetails(result, lookupJson).catch(() => result)));
}
