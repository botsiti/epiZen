import type { VaultFile } from './api';
import { blockLinkSource, type ResolvedBlockTarget } from './blockCompletion';
import type { TargetIo } from './blockIdApply';
import { getLiveEditors } from './editorRegistry';
import { findBlockMatch, getCachedNoteBlocks } from './blockLinks';
import {
  extractHeadings,
  findHeadingMatch,
  resolveHeadingWikilink,
  type HeadingIndex,
  type NoteHeading,
} from './headingLinks';
import { sharedLinkResolver } from './links';
import type { FragmentKind } from './wikilinkSyntax';

export interface PreviewLinkResolution {
  noteExists: boolean;
  fragmentKind?: FragmentKind;
  heading?: string;
  blockId?: string;
  missingHeading: boolean;
  missingBlock?: boolean;
  duplicateBlock?: boolean;
  blockExcerpt?: string;
  target: string;
  isSameNote: boolean;
}

export interface PreviewAssetResolution {
  kind: 'image' | 'note' | 'base' | 'missing';
  path?: string;
}

export interface NoteLinkAdapters {
  headingsFor: (noteQuery: string, currentDoc: string) => readonly NoteHeading[];
  resolvePreviewLink: (rawDestination: string, currentDoc: string) => PreviewLinkResolution;
  resolvePreviewAsset: (target: string) => PreviewAssetResolution;
}

/**
 * Shared wikilink heading & block lookup and live-preview status adapters for both full-note
 * `NoteEditor` and inline Library `ThoughtsEditor`.
 * Block resolution is strictly lazy (on-demand via bounded LRU cache), never vault-wide eager.
 */
export function createNoteLinkAdapters(options: {
  path: string;
  vaultRoot?: string;
  files: readonly VaultFile[];
  headings?: HeadingIndex;
  texts?: ReadonlyMap<string, string>;
  overlaySelfDoc?: (currentDoc: string) => string;
}): NoteLinkAdapters {
  const { path, vaultRoot, files, headings, texts, overlaySelfDoc } = options;
  const resolveFile = sharedLinkResolver(files);
  const fullSelfDoc = (currentDoc: string) => (overlaySelfDoc ? overlaySelfDoc(currentDoc) : currentDoc);

  // Memoize self-note heading extraction per document text so multi-link notes scan headings once per revision.
  let cachedSelfDoc: string | undefined;
  let cachedSelfHeadings: readonly NoteHeading[] = [];
  const getSelfHeadings = (currentDoc: string): readonly NoteHeading[] => {
    const full = fullSelfDoc(currentDoc);
    if (full !== cachedSelfDoc) {
      cachedSelfDoc = full;
      cachedSelfHeadings = extractHeadings(full);
    }
    return cachedSelfHeadings;
  };

  const headingsFor = (noteQuery: string, currentDoc: string): readonly NoteHeading[] => {
    if (!noteQuery) return getSelfHeadings(currentDoc);
    const target = resolveFile(noteQuery, path);
    if (!target || target.kind !== 'note') return [];
    if (target.path === path) return getSelfHeadings(currentDoc);
    return headings?.get(target.path) ?? [];
  };

  const resolvePreviewLink = (rawDestination: string, currentDoc: string): PreviewLinkResolution => {
    const resolved = resolveHeadingWikilink(rawDestination, resolveFile, path);
    const noteExists = Boolean(resolved.file);
    let missingHeading = false;
    let missingBlock = false;
    let duplicateBlock = false;
    let blockExcerpt: string | undefined;

    if (resolved.file && resolved.file.kind === 'note') {
      if (resolved.fragmentKind === 'block' && resolved.blockId) {
        const targetText =
          resolved.file.path === path
            ? fullSelfDoc(currentDoc)
            : texts?.get(resolved.file.path);
        if (targetText !== undefined) {
          const parsed = getCachedNoteBlocks(vaultRoot, resolved.file.path, targetText);
          const match = findBlockMatch(parsed, resolved.blockId);
          if (match.status === 'found') {
            blockExcerpt = match.block.text.replace(/\s+/g, ' ').trim().slice(0, 72);
          } else if (match.status === 'duplicate') {
            duplicateBlock = true;
          } else {
            missingBlock = true;
          }
        }
      } else if (resolved.heading) {
        const targetHeadings =
          resolved.file.path === path
            ? getSelfHeadings(currentDoc)
            : headings?.get(resolved.file.path);
        if (resolved.file.path === path || headings) {
          missingHeading = !findHeadingMatch(targetHeadings, resolved.heading);
        }
      }
    }
    return {
      noteExists,
      fragmentKind: resolved.fragmentKind,
      heading: resolved.heading,
      blockId: resolved.blockId,
      missingHeading,
      missingBlock,
      duplicateBlock,
      blockExcerpt,
      target: resolved.target,
      isSameNote: resolved.isSameNote,
    };
  };

  const resolvePreviewAsset = (target: string): PreviewAssetResolution => {
    const file = resolveFile(target, path);
    if (!file) return { kind: 'missing' };
    const kind = file.kind === 'image' || file.kind === 'base' || file.kind === 'note' ? file.kind : 'note';
    return { kind, path: file.path };
  };

  return { headingsFor, resolvePreviewLink, resolvePreviewAsset };
}

/**
 * Builds the shared Obsidian-style `[[Note^` / `[[#^` inline block picker completion source for
 * both full-note `NoteEditor` and inline Library `ThoughtsEditor`.
 * Loads ONLY the single resolved target note on demand (preferring live open editor snapshot ->
 * hydrated `texts` -> scoped `readNote`). Never scans the vault or writes while browsing.
 */
export function createBlockPickerSource(options: {
  path: string;
  vaultRoot?: string;
  lineSeparator: '\n' | '\r\n';
  files: readonly VaultFile[];
  texts?: ReadonlyMap<string, string>;
  overlaySelfDoc?: (currentDoc: string) => { fullText: string; sliceStartRaw?: number; sliceEndRaw?: number };
  io?: TargetIo;
  onNotice?: (message: string) => void;
  randomBytes?: (n: number) => Uint8Array;
}) {
  const { path, vaultRoot, lineSeparator, files, texts, overlaySelfDoc, io, onNotice, randomBytes } = options;
  const resolveFile = sharedLinkResolver(files);

  const resolveTarget = async (
    noteQuery: string,
    currentRawDoc: string,
  ): Promise<ResolvedBlockTarget | null> => {
    const buildSelf = (): ResolvedBlockTarget => {
      if (overlaySelfDoc) {
        const overlaid = overlaySelfDoc(currentRawDoc);
        return {
          path,
          snapshot: overlaid.fullText,
          isSameNote: true,
          sliceStartRaw: overlaid.sliceStartRaw,
          sliceEndRaw: overlaid.sliceEndRaw,
        };
      }
      return { path, snapshot: currentRawDoc, isSameNote: true };
    };

    if (!noteQuery) return buildSelf();
    const target = resolveFile(noteQuery, path);
    if (!target || target.kind !== 'note') return null;
    if (target.path === path) return buildSelf();

    // Prefer live open editor snapshot -> hydrated texts -> scoped readNote fallback.
    const liveOwner = getLiveEditors(vaultRoot, target.path)[0];
    if (liveOwner) {
      return { path: target.path, snapshot: liveOwner.getSnapshot(), isSameNote: false };
    }
    const hydrated = texts?.get(target.path);
    if (hydrated !== undefined) {
      return { path: target.path, snapshot: hydrated, isSameNote: false };
    }
    if (io?.readNote) {
      try {
        const diskText = await io.readNote(target.path, vaultRoot);
        return { path: target.path, snapshot: diskText, isSameNote: false };
      } catch {
        return null;
      }
    }
    return null;
  };

  return blockLinkSource({
    vaultRoot: () => vaultRoot,
    lineSeparator,
    resolveTarget,
    io: () => io,
    onNotice,
    randomBytes,
  });
}
