import { lookupImage, lookupJson } from '../../lib/api';
import { pacedAsk } from '../../lib/coverRun';
import type { Ask } from '../../lib/covers';
import { imageType } from '../../lib/library';

export const REMOTE_IMAGE_MAX_ENTRIES = 120;
export const REMOTE_IMAGE_MAX_BYTES = 32 * 1024 * 1024;

interface CacheEntry {
  promise: Promise<string>;
  objectUrl?: string;
  bytes: number;
}

// Covers from a lookup, read once per URL through the backend (which allows only the lookup hosts).
// Bounded LRU cache revoking evicted Object URLs so long sessions never leak native blob memory.
const fetched = new Map<string, CacheEntry>();
let totalBytes = 0;
let cacheGeneration = 0;

function revokeEntry(entry: CacheEntry): void {
  if (entry.objectUrl) {
    URL.revokeObjectURL(entry.objectUrl);
    entry.objectUrl = undefined;
  }
  totalBytes = Math.max(0, totalBytes - entry.bytes);
  entry.bytes = 0;
}

function evictOverflow(keepUrl: string): void {
  for (const [key, entry] of fetched) {
    if (fetched.size <= REMOTE_IMAGE_MAX_ENTRIES && totalBytes <= REMOTE_IMAGE_MAX_BYTES) break;
    if (key === keepUrl || entry.objectUrl === undefined) continue;
    fetched.delete(key);
    revokeEntry(entry);
  }
}

/** Revokes all cached remote cover Object URLs and resets cache accounting (on vault switch or tests). */
export function clearRemoteImageCache(): void {
  cacheGeneration += 1;
  for (const entry of fetched.values()) revokeEntry(entry);
  fetched.clear();
  totalBytes = 0;
}

function fetchRemoteImage(url: string): Promise<string> {
  const existing = fetched.get(url);
  if (existing) {
    // Refresh LRU order on cache hit.
    fetched.delete(url);
    fetched.set(url, existing);
    return existing.promise;
  }

  const gen = cacheGeneration;
  const entry: CacheEntry = {
    bytes: 0,
    promise: undefined as unknown as Promise<string>,
  };
  entry.promise = lookupImage(url).then(
    (bytes) => {
      const view = new Uint8Array(bytes);
      const objectUrl = URL.createObjectURL(new Blob([view], { type: imageType(view) ?? 'image/jpeg' }));
      if (gen !== cacheGeneration || fetched.get(url) !== entry) {
        URL.revokeObjectURL(objectUrl);
        return objectUrl;
      }
      entry.objectUrl = objectUrl;
      entry.bytes = view.byteLength;
      totalBytes += view.byteLength;
      evictOverflow(url);
      return objectUrl;
    },
    (error: unknown) => {
      // Temporary failures must not poison the image cache for the rest of the session.
      if (fetched.get(url) === entry) {
        fetched.delete(url);
        revokeEntry(entry);
      }
      throw error;
    },
  );
  fetched.set(url, entry);
  return entry.promise;
}

/** A lookup's cover as a URL to show it from, or `undefined` when it cannot be displayed. */
export function remoteImage(url: string): Promise<string | undefined> {
  return fetchRemoteImage(url).catch(() => undefined);
}

/** A missing image is not a match; network or service failures remain retryable errors. */
export const hasRemoteImage = (url: string) => fetchRemoteImage(url).then(() => true, (error: unknown) => {
  if (/not found/i.test(String(error))) return false;
  throw error;
});

// Every search for a cover waits its turn at its service, across sheets and pages, for the session.
const pacers = new Map<string, () => Promise<void>>();

/** The backend's lookups, paced per service, busy ones asked again; each new run of searches remembers its own answers. */
export const coverAsk = (): Ask => pacedAsk(lookupJson, pacers);
