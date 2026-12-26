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

interface MapDeltaStep<K, V> {
  readonly prev: ReadonlyMap<K, V>;
  readonly rev: number;
  readonly changedPaths: readonly string[];
  readonly removedPaths: readonly string[];
}

interface FilesMetaStep {
  readonly prev: readonly VaultFile[];
  readonly rev: number;
  readonly metaChangedPaths: readonly string[];
}

const MAX_DELTA_HOPS = 8;
let nextTextDeltaRev = 1;
let nextMetaDeltaRev = 1;
let nextFilesDeltaRev = 1;
let nextNavMetaDeltaRev = 1;

const textMapSteps = new WeakMap<ReadonlyMap<string, string>, MapDeltaStep<string, string>>();
const metaMapSteps = new WeakMap<ReadonlyMap<string, FileMeta>, MapDeltaStep<string, FileMeta>>();
const navMetaMapSteps = new WeakMap<ReadonlyMap<string, NoteNavMeta>, MapDeltaStep<string, NoteNavMeta>>();
const filesMetaSteps = new WeakMap<readonly VaultFile[], FilesMetaStep>();

function resolveMapDelta<V>(
  steps: WeakMap<ReadonlyMap<string, V>, MapDeltaStep<string, V>>,
  prev: ReadonlyMap<string, V> | undefined,
  next: ReadonlyMap<string, V>,
): PathMapDelta | null {
  if (prev === undefined) return null;
  if (prev === next) {
    return { rev: steps.get(next)?.rev ?? 0, changedPaths: [], removedPaths: [] };
  }
  const first = steps.get(next);
  if (!first) return null;
  if (first.prev === prev) {
    return { rev: first.rev, changedPaths: first.changedPaths, removedPaths: first.removedPaths };
  }
  const chain: MapDeltaStep<string, V>[] = [first];
  let cursor = first.prev;
  for (let hop = 1; hop < MAX_DELTA_HOPS; hop += 1) {
    const step = steps.get(cursor);
    if (!step) return null;
    chain.push(step);
    if (step.prev === prev) {
      const touched = new Set<string>();
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        const s = chain[i]!;
        for (const p of s.changedPaths) touched.add(p);
        for (const p of s.removedPaths) touched.add(p);
      }
      const changedPaths: string[] = [];
      const removedPaths: string[] = [];
      for (const path of touched) {
        if (next.has(path)) changedPaths.push(path);
        else removedPaths.push(path);
      }
      return { rev: first.rev, changedPaths, removedPaths };
    }
    cursor = step.prev;
  }
  return null;
}

/**
 * Returns O(1) monotonic delta hints between `prev` and `next` text maps when `next` was
 * produced via `upsertTextMap` / `removeTextMap` within a small chain of updates, or `null`
 * to trigger a full reconciliation scan.
 */
export function getTextMapDelta(
  prev: ReadonlyMap<string, string> | undefined,
  next: ReadonlyMap<string, string>,
): PathMapDelta | null {
  return resolveMapDelta(textMapSteps, prev, next);
}

/** Returns O(1) monotonic delta hints between `prev` and `next` `FileMeta` maps, or `null`. */
export function getMetaMapDelta(
  prev: ReadonlyMap<string, FileMeta> | undefined,
  next: ReadonlyMap<string, FileMeta>,
): PathMapDelta | null {
  return resolveMapDelta(metaMapSteps, prev, next);
}

/** Records an O(1) incremental `NoteNavMeta` map delta between `prev` and `next`. */
export function recordNavMetaDelta(
  prev: ReadonlyMap<string, NoteNavMeta>,
  next: ReadonlyMap<string, NoteNavMeta>,
  changedPaths: readonly string[],
  removedPaths: readonly string[] = [],
): void {
  if (prev === next) return;
  navMetaMapSteps.set(next, { prev, rev: nextNavMetaDeltaRev++, changedPaths, removedPaths });
}

/** Returns O(1) monotonic delta hints between `prev` and `next` `NoteNavMeta` maps, or `null`. */
export function getNavMetaDelta(
  prev: ReadonlyMap<string, NoteNavMeta> | undefined,
  next: ReadonlyMap<string, NoteNavMeta> | undefined,
): PathMapDelta | null {
  if (next === undefined) return prev === undefined ? { rev: 0, changedPaths: [], removedPaths: [] } : null;
  return resolveMapDelta(navMetaMapSteps, prev, next);
}

/** Records a non-structural `modified`/`size` overlay transition on `VaultFile[]`. */
export function recordFilesMetaDelta(
  prev: readonly VaultFile[],
  next: readonly VaultFile[],
  metaChangedPaths: readonly string[],
): void {
  if (prev === next) return;
  filesMetaSteps.set(next, { prev, rev: nextFilesDeltaRev++, metaChangedPaths });
}

/**
 * Returns O(1) metadata-only delta hints between `prev` and `next` `VaultFile[]` snapshots
 * when no paths were added, removed, or retyped, or `null` when structural diffing is required.
 */
export function getFilesDelta(
  prev: readonly VaultFile[] | undefined,
  next: readonly VaultFile[],
): FilesMetaDelta | null {
  if (prev === undefined) return null;
  if (prev === next) {
    return { rev: filesMetaSteps.get(next)?.rev ?? 0, structuralChanged: false, metaChangedPaths: [] };
  }
  const first = filesMetaSteps.get(next);
  if (!first) return null;
  if (first.prev === prev) {
    return { rev: first.rev, structuralChanged: false, metaChangedPaths: first.metaChangedPaths };
  }
  const touched = new Set<string>(first.metaChangedPaths);
  let cursor = first.prev;
  for (let hop = 1; hop < MAX_DELTA_HOPS; hop += 1) {
    const step = filesMetaSteps.get(cursor);
    if (!step) return null;
    for (const p of step.metaChangedPaths) touched.add(p);
    if (step.prev === prev) {
      return { rev: first.rev, structuralChanged: false, metaChangedPaths: [...touched] };
    }
    cursor = step.prev;
  }
  return null;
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

/** Updates a single note text in-place, preserving Map identity when unchanged and attaching an O(1) delta hint. */
export function upsertTextMap(texts: ReadonlyMap<string, string>, path: string, text: string): ReadonlyMap<string, string> {
  if (texts.get(path) === text) return texts;
  const next = new Map(texts).set(path, text);
  textMapSteps.set(next, { prev: texts, rev: nextTextDeltaRev++, changedPaths: [path], removedPaths: [] });
  return next;
}

/** Removes a single note text, preserving Map identity when absent and attaching an O(1) delta hint. */
export function removeTextMap(texts: ReadonlyMap<string, string>, path: string): ReadonlyMap<string, string> {
  if (!texts.has(path)) return texts;
  const next = new Map(texts);
  next.delete(path);
  textMapSteps.set(next, { prev: texts, rev: nextTextDeltaRev++, changedPaths: [], removedPaths: [path] });
  return next;
}

/** Updates a single file metadata override, preserving Map identity when unchanged and attaching an O(1) delta hint. */
export function upsertMetaMap(meta: ReadonlyMap<string, FileMeta>, path: string, entry: FileMeta): ReadonlyMap<string, FileMeta> {
  const existing = meta.get(path);
  if (existing && existing.modified === entry.modified && existing.size === entry.size) return meta;
  const next = new Map(meta).set(path, entry);
  metaMapSteps.set(next, { prev: meta, rev: nextMetaDeltaRev++, changedPaths: [path], removedPaths: [] });
  return next;
}

/** Removes a single file metadata override, preserving Map identity when absent and attaching an O(1) delta hint. */
export function removeMetaMap(meta: ReadonlyMap<string, FileMeta>, path: string): ReadonlyMap<string, FileMeta> {
  if (!meta.has(path)) return meta;
  const next = new Map(meta);
  next.delete(path);
  metaMapSteps.set(next, { prev: meta, rev: nextMetaDeltaRev++, changedPaths: [], removedPaths: [path] });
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
