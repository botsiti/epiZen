import { useEffect, useState } from 'react';
import { readImage } from '../lib/api';

const MIME: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const MAX_CACHE_ENTRIES = 250;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_CONCURRENT_READS = 6;

interface CacheEntry {
  key: string;
  url: string;
  bytes: number;
  refs: number;
}

let activeScope = '';
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<CacheEntry>>();
let totalBytes = 0;

interface QueuedRead {
  cancelled: boolean;
  start: () => void;
}
let activeReads = 0;
const readQueue: QueuedRead[] = [];

function pumpQueue() {
  while (activeReads < MAX_CONCURRENT_READS && readQueue.length > 0) {
    const job = readQueue.shift()!;
    if (job.cancelled) continue;
    activeReads += 1;
    job.start();
  }
}

function enqueueRead(path: string, signal: { cancelled: boolean }): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const item: QueuedRead = {
      get cancelled() { return signal.cancelled; },
      start: () => {
        readImage(path)
          .then(resolve, reject)
          .finally(() => {
            activeReads -= 1;
            pumpQueue();
          });
      },
    };
    readQueue.push(item);
    pumpQueue();
  });
}

function touchEntry(entry: CacheEntry) {
  cache.delete(entry.key);
  cache.set(entry.key, entry);
}

function evictIfNeeded() {
  if (cache.size <= MAX_CACHE_ENTRIES && totalBytes <= MAX_CACHE_BYTES) return;
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_CACHE_ENTRIES && totalBytes <= MAX_CACHE_BYTES) break;
    if (entry.refs > 0) continue;
    cache.delete(key);
    totalBytes = Math.max(0, totalBytes - entry.bytes);
    URL.revokeObjectURL(entry.url);
  }
}

/** Switches vault scope and revokes all cached Blob URLs so images never leak across vaults. */
export function setVaultImageScope(root: string | undefined) {
  const next = root ?? '';
  if (next === activeScope) return;
  clearVaultImageCache();
  activeScope = next;
}

/** Clears the LRU image cache and revokes all cached Blob URLs (called on vault switch and in tests). */
export function clearVaultImageCache() {
  for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
  cache.clear();
  inflight.clear();
  totalBytes = 0;
}

export function vaultImageCacheStats() {
  return { entries: cache.size, bytes: totalBytes, inflight: inflight.size };
}

function cacheKey(path: string) {
  return `${activeScope}\0${path}`;
}

function loadImage(path: string, key: string, signal: { cancelled: boolean }): Promise<CacheEntry> {
  const existing = inflight.get(key);
  if (existing) return existing;
  const scopeAtStart = activeScope;
  const type = MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
  const promise = enqueueRead(path, signal)
    .then((bytes) => {
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const entry: CacheEntry = { key, url, bytes: bytes.byteLength, refs: 0 };
      if (scopeAtStart === activeScope) {
        cache.set(key, entry);
        totalBytes += entry.bytes;
        evictIfNeeded();
      } else {
        URL.revokeObjectURL(url);
      }
      return entry;
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

/**
 * An image from the vault, served from a vault-scoped ref-counted LRU Blob URL cache with
 * in-flight deduplication and a 6-slot concurrency queue. Cache hits paint synchronously in 0ms.
 */
export function useVaultImage(path: string | undefined, ready = true): { url?: string; failed?: boolean } {
  const key = path ? cacheKey(path) : undefined;
  const [image, setImage] = useState<{ key?: string; url?: string; failed?: boolean }>(() => {
    const cached = key && ready ? cache.get(key) : undefined;
    return cached ? { key, url: cached.url } : { key };
  });

  useEffect(() => {
    if (!path || !key || !ready) return;
    const cached = cache.get(key);
    if (cached) {
      cached.refs += 1;
      touchEntry(cached);
      queueMicrotask(() => {
        setImage((prev) => (prev.key === key && prev.url === cached.url ? prev : { key, url: cached.url }));
      });
      return () => {
        cached.refs = Math.max(0, cached.refs - 1);
        evictIfNeeded();
      };
    }

    const signal = { cancelled: false };
    let acquired: CacheEntry | undefined;
    loadImage(path, key, signal)
      .then((entry) => {
        if (signal.cancelled || cache.get(key) !== entry) return;
        acquired = entry;
        entry.refs += 1;
        touchEntry(entry);
        setImage({ key, url: entry.url });
      })
      .catch(() => {
        if (!signal.cancelled) setImage({ key, failed: true });
      });

    return () => {
      signal.cancelled = true;
      if (acquired) {
        acquired.refs = Math.max(0, acquired.refs - 1);
        evictIfNeeded();
      }
    };
  }, [path, key, ready]);

  if (!key || !ready) return {};
  if (image.key === key && (image.url || image.failed)) return { url: image.url, failed: image.failed };
  const hit = cache.get(key);
  return hit ? { url: hit.url } : {};
}
