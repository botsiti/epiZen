import type { NoteText, VaultFile } from './api';
import { noteTitle } from './links';
import type { FileMeta } from './vaultIndex';

export interface VaultDelta {
  files?: VaultFile[];
  notes?: NoteText[];
  folders?: string[];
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

/** Updates a single note text in-place, preserving Map identity when unchanged. */
export function upsertTextMap(texts: ReadonlyMap<string, string>, path: string, text: string): ReadonlyMap<string, string> {
  if (texts.get(path) === text) return texts;
  return new Map(texts).set(path, text);
}

/** Removes a single note text, preserving Map identity when absent. */
export function removeTextMap(texts: ReadonlyMap<string, string>, path: string): ReadonlyMap<string, string> {
  if (!texts.has(path)) return texts;
  const next = new Map(texts);
  next.delete(path);
  return next;
}

/** Removes a single file metadata override, preserving Map identity when absent. */
export function removeMetaMap(meta: ReadonlyMap<string, FileMeta>, path: string): ReadonlyMap<string, FileMeta> {
  if (!meta.has(path)) return meta;
  const next = new Map(meta);
  next.delete(path);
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
