import type { NoteNavMeta, NoteText, VaultFile } from './api';
import { noteTitle } from './links';

export interface FileMeta {
  modified: number;
  size: number;
}

export interface VaultDelta {
  files?: VaultFile[];
  notes?: NoteText[];
  folders?: string[];
}

export interface PathMapDelta {
  readonly rev: number;
  readonly changedPaths: readonly string[];
  readonly removedPaths: readonly string[];
}

export interface FilesMetaDelta {
  readonly rev: number;
  readonly structuralChanged: boolean;
  readonly metaChangedPaths: readonly string[];
}

// A WeakMap keyed by the newest snapshot still retains its entire history if
// each value points to the preceding snapshot. Store identities and a bounded
// list of path changes instead. An identity never keeps the snapshot alive.
const snapshotKeys = new WeakMap<object, symbol>();

export function snapshotKey(snapshot: object): symbol {
  const existing = snapshotKeys.get(snapshot);
  if (existing) return existing;
  const key = Symbol();
  snapshotKeys.set(snapshot, key);
  return key;
}

const MAX_DELTA_HOPS = 8;

function createDeltaLog<T extends object>(hasPath: (snapshot: T, path: string) => boolean) {
  type Step = { from: symbol; delta: PathMapDelta };
  const history = new WeakMap<T, Step[]>();
  let rev = 0;

  function record(prev: T, next: T, changedPaths: readonly string[], removedPaths: readonly string[] = []) {
    if (prev === next) return;
    const steps = history.get(prev)?.slice(0, MAX_DELTA_HOPS - 1) ?? [];
    steps.unshift({ from: snapshotKey(prev), delta: { rev: ++rev, changedPaths, removedPaths } });
    history.set(next, steps);
  }

  function read(prev: T | undefined, next: T): PathMapDelta | null {
    if (prev === undefined) return null;
    const steps = history.get(next);
    if (prev === next) return { rev: steps?.[0]?.delta.rev ?? 0, changedPaths: [], removedPaths: [] };
    const key = snapshotKeys.get(prev);
    if (!key || !steps) return null;
    const first = steps[0]!;
    if (first.from === key) return first.delta;

    const start = steps.findIndex((step) => step.from === key);
    if (start < 0) return null;
    const touched = new Set<string>();
    for (let i = start; i >= 0; i--) {
      const { changedPaths, removedPaths } = steps[i]!.delta;
      for (const path of changedPaths) touched.add(path);
      for (const path of removedPaths) touched.add(path);
    }
    const changedPaths: string[] = [];
    const removedPaths: string[] = [];
    for (const path of touched) {
      if (hasPath(next, path)) changedPaths.push(path);
      else removedPaths.push(path);
    }
    return { rev: first.delta.rev, changedPaths, removedPaths };
  }

  return { record, read };
}

const textMapSteps = createDeltaLog<ReadonlyMap<string, string>>((map, path) => map.has(path));
const metaMapSteps = createDeltaLog<ReadonlyMap<string, FileMeta>>((map, path) => map.has(path));
const navMetaMapSteps = createDeltaLog<ReadonlyMap<string, NoteNavMeta>>((map, path) => map.has(path));
// These transitions only change metadata. Structural changes have no delta hint.
const filesMetaSteps = createDeltaLog<readonly VaultFile[]>(() => true);

/** A null hint means the caller must reconcile the full snapshot. */
export const getTextMapDelta = textMapSteps.read;
export const getMetaMapDelta = metaMapSteps.read;
export const recordNavMetaDelta = navMetaMapSteps.record;

export function recordFilesMetaDelta(
  prev: readonly VaultFile[],
  next: readonly VaultFile[],
  metaChangedPaths: readonly string[],
): void {
  filesMetaSteps.record(prev, next, metaChangedPaths);
}

export function getNavMetaDelta(
  prev: ReadonlyMap<string, NoteNavMeta> | undefined,
  next: ReadonlyMap<string, NoteNavMeta> | undefined,
): PathMapDelta | null {
  if (next === undefined) return prev === undefined ? { rev: 0, changedPaths: [], removedPaths: [] } : null;
  return navMetaMapSteps.read(prev, next);
}

export function getFilesDelta(
  prev: readonly VaultFile[] | undefined,
  next: readonly VaultFile[],
): FilesMetaDelta | null {
  const hint = filesMetaSteps.read(prev, next);
  return hint && { rev: hint.rev, structuralChanged: false, metaChangedPaths: hint.changedPaths };
}

/** All ancestor folders for a vault-relative file or folder path (outermost to innermost). */
export function ancestorFolders(path: string, includeSelf = false): string[] {
  const parts = path.split('/').filter(Boolean);
  const limit = includeSelf ? parts.length : Math.max(0, parts.length - 1);
  const folders: string[] = [];
  for (let i = 1; i <= limit; i += 1) {
    folders.push(parts.slice(0, i).join('/'));
  }
  return folders;
}

/** Inserts a folder and its ancestors in sorted order, preserving array identity when unchanged. */
export function upsertFolderList(folders: string[], folder: string): string[] {
  const needed = ancestorFolders(folder, true);
  if (!needed.length) return folders;
  const existing = new Set(folders);
  const additions = needed.filter((item) => !existing.has(item));
  if (!additions.length) return folders;
  return [...folders, ...additions].sort();
}

/** Inserts or updates a structural VaultFile entry in sorted path order, preserving identity if unchanged. */
export function upsertFileList(files: VaultFile[], file: VaultFile): VaultFile[] {
  const index = files.findIndex((item) => item.path === file.path);
  if (index >= 0) {
    const existing = files[index]!;
    if (existing.kind === file.kind) return files;
    const next = files.slice();
    next[index] = { ...existing, ...file };
    return next;
  }
  const next = files.slice();
  // Keep sorted by path (matching Vault::snapshot).
  let insertAt = next.length;
  for (let i = 0; i < next.length; i += 1) {
    if (next[i]!.path > file.path) {
      insertAt = i;
      break;
    }
  }
  next.splice(insertAt, 0, file);
  return next;
}

/** Removes a path from structural files, preserving array identity when absent. */
export function removeFileList(files: VaultFile[], path: string): VaultFile[] {
  if (!files.some((file) => file.path === path)) return files;
  return files.filter((file) => file.path !== path);
}

/** Updates a single note text immutably, preserving Map identity when unchanged and attaching an O(1) delta hint. */
export function upsertTextMap(texts: ReadonlyMap<string, string>, path: string, text: string): ReadonlyMap<string, string> {
  if (texts.get(path) === text) return texts;
  const next = new Map(texts).set(path, text);
  textMapSteps.record(texts, next, [path]);
  return next;
}

/** Removes a single note text, preserving Map identity when absent and attaching an O(1) delta hint. */
export function removeTextMap(texts: ReadonlyMap<string, string>, path: string): ReadonlyMap<string, string> {
  if (!texts.has(path)) return texts;
  const next = new Map(texts);
  next.delete(path);
  textMapSteps.record(texts, next, [], [path]);
  return next;
}

/** Updates a single file metadata override, preserving Map identity when unchanged and attaching an O(1) delta hint. */
export function upsertMetaMap(meta: ReadonlyMap<string, FileMeta>, path: string, entry: FileMeta): ReadonlyMap<string, FileMeta> {
  const existing = meta.get(path);
  if (existing && existing.modified === entry.modified && existing.size === entry.size) return meta;
  const next = new Map(meta).set(path, entry);
  metaMapSteps.record(meta, next, [path]);
  return next;
}

/** Removes a single file metadata override, preserving Map identity when absent and attaching an O(1) delta hint. */
export function removeMetaMap(meta: ReadonlyMap<string, FileMeta>, path: string): ReadonlyMap<string, FileMeta> {
  if (!meta.has(path)) return meta;
  const next = new Map(meta);
  next.delete(path);
  metaMapSteps.record(meta, next, [], [path]);
  return next;
}

const SIMPLE_LINK_STEM = /^[A-Za-z0-9 _-]+$/;

/**
 * Case-insensitive substring needles that any note affected by renaming/moving `from` -> `to`
 * must contain (excluding `from` itself, which is always included).
 *
 * For plain ASCII names without Markdown-escapable punctuation, any wikilink or Markdown link
 * pointing to `from` or potentially disambiguated by `to` must contain one of the stems or its
 * `%20`-encoded equivalent. For non-ASCII or punctuation-heavy names (where NFC/NFD, HTML entities
 * or backslash escapes can appear), falls back to generic link tokens (`[[`, `](`, `<`) so no
 * valid link is ever missed while still skipping link-free prose notes.
 */
export function renameCandidateNeedles(from: string, to: string): string[] {
  const oldTitle = noteTitle(from);
  const newTitle = noteTitle(to);
  if (!oldTitle || !newTitle || !SIMPLE_LINK_STEM.test(oldTitle) || !SIMPLE_LINK_STEM.test(newTitle)) {
    return ['[[', '](', '<'];
  }
  const needles = new Set<string>([oldTitle, newTitle]);
  if (oldTitle.includes(' ')) needles.add(oldTitle.replace(/ /g, '%20'));
  if (newTitle.includes(' ')) needles.add(newTitle.replace(/ /g, '%20'));
  return [...needles];
}
