import type { VaultFile } from './api';
import { blockLinkSource, type ResolvedBlockTarget } from './blockCompletion';
import type { TargetIo } from './blockIdApply';
import { getLiveEditors } from './editorRegistry';
import { findBlockMatch, getCachedNoteBlocks, type BlockMatchResult, type ExtractedBlocks } from './blockLinks';
import {
  extractHeadings,
  findHeadingMatch,
  resolveHeadingWikilink,
  type HeadingIndex,
  type NoteHeading,
} from './headingLinks';
import { linkResolver } from './links';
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

/**
 * Lazy document handle passed by live-preview surfaces so non-self links never flatten
 * CodeMirror's `Text` rope and self-note heading/block links read cached incremental
 * indexes keyed by document revision.
 */
export interface SelfDocHandle {
  /** Monotonic revision incremented only on document text changes (`docChanged`). */
  readonly revision: number;
  /** Lazily materialize full document text only when genuinely needed (e.g. slice overlay). */
  getText: () => string;
  /** Cached self-note headings maintained incrementally by document revision. */
  getSelfHeadings?: () => readonly NoteHeading[];
  /** Cached self-note block lookup maintained incrementally by document revision. */
  findSelfBlock?: (blockId: string) => BlockMatchResult;
}

export type LivePreviewDocInput = string | SelfDocHandle;

export interface NoteLinkAdapters {
  headingsFor: (noteQuery: string, currentDoc: LivePreviewDocInput) => readonly NoteHeading[];
  resolvePreviewLink: (rawDestination: string, currentDoc: LivePreviewDocInput) => PreviewLinkResolution;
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
  const resolveFile = linkResolver([...files]);
  const fullSelfDoc = (currentDoc: string) => (overlaySelfDoc ? overlaySelfDoc(currentDoc) : currentDoc);

  // Memoize self-note heading/block extraction by revision (or exact string) so multi-link notes
  // and scroll/caret frames never flatten CodeMirror's rope or re-parse unchanged documents.
  let cachedSelfDoc: string | undefined;
  let cachedSelfHeadingRev: number | undefined;
  let cachedSelfHeadings: readonly NoteHeading[] = [];
  let cachedSelfBlockRev: number | undefined;
  let cachedSelfBlocks: ExtractedBlocks | undefined;

  const getSelfHeadings = (currentDoc: LivePreviewDocInput): readonly NoteHeading[] => {
    if (typeof currentDoc !== 'string') {
      if (!overlaySelfDoc && currentDoc.getSelfHeadings) {
        return currentDoc.getSelfHeadings();
      }
      if (cachedSelfHeadingRev === currentDoc.revision) {
        return cachedSelfHeadings;
      }
      const full = fullSelfDoc(currentDoc.getText());
      cachedSelfHeadingRev = currentDoc.revision;
      cachedSelfDoc = full;
      cachedSelfHeadings = extractHeadings(full);
      return cachedSelfHeadings;
    }
    const full = fullSelfDoc(currentDoc);
    if (full !== cachedSelfDoc) {
      cachedSelfHeadingRev = undefined;
      cachedSelfDoc = full;
      cachedSelfHeadings = extractHeadings(full);
    }
    return cachedSelfHeadings;
  };

  const matchSelfBlock = (currentDoc: LivePreviewDocInput, blockId: string): BlockMatchResult => {
    if (typeof currentDoc !== 'string') {
      if (!overlaySelfDoc && currentDoc.findSelfBlock) {
        return currentDoc.findSelfBlock(blockId);
      }
      if (cachedSelfBlockRev !== currentDoc.revision || !cachedSelfBlocks) {
        const targetText = fullSelfDoc(currentDoc.getText());
        cachedSelfBlockRev = currentDoc.revision;
        cachedSelfBlocks = getCachedNoteBlocks(vaultRoot, path, targetText);
      }
      return findBlockMatch(cachedSelfBlocks, blockId);
    }
    const targetText = fullSelfDoc(currentDoc);
    const parsed = getCachedNoteBlocks(vaultRoot, path, targetText);
    return findBlockMatch(parsed, blockId);
  };

  const headingsFor = (noteQuery: string, currentDoc: LivePreviewDocInput): readonly NoteHeading[] => {
    if (!noteQuery) return getSelfHeadings(currentDoc);
    const target = resolveFile(noteQuery, path);
    if (!target || target.kind !== 'note') return [];
    if (target.path === path) return getSelfHeadings(currentDoc);
    return headings?.get(target.path) ?? [];
  };

  const resolvePreviewLink = (rawDestination: string, currentDoc: LivePreviewDocInput): PreviewLinkResolution => {
    const resolved = resolveHeadingWikilink(rawDestination, resolveFile, path);
    const noteExists = Boolean(resolved.file);
    let missingHeading = false;
    let missingBlock = false;
    let duplicateBlock = false;
    let blockExcerpt: string | undefined;

    if (resolved.file && resolved.file.kind === 'note') {
      if (resolved.fragmentKind === 'block' && resolved.blockId) {
        let match: BlockMatchResult | undefined;
        if (resolved.file.path === path) {
          match = matchSelfBlock(currentDoc, resolved.blockId);
        } else {
          const targetText = texts?.get(resolved.file.path);
          if (targetText !== undefined) {
            const parsed = getCachedNoteBlocks(vaultRoot, resolved.file.path, targetText);
            match = findBlockMatch(parsed, resolved.blockId);
          }
        }
        if (match) {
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
  const resolveFile = linkResolver([...files]);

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
