import type { VaultFile } from './api';
import { findBlockMatch, getCachedNoteBlocks } from './blockLinks';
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

export interface NoteLinkAdapters {
  headingsFor: (noteQuery: string, currentDoc: string) => readonly NoteHeading[];
  resolvePreviewLink: (rawDestination: string, currentDoc: string) => PreviewLinkResolution;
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

  const headingsFor = (noteQuery: string, currentDoc: string): readonly NoteHeading[] => {
    if (!noteQuery) return extractHeadings(fullSelfDoc(currentDoc));
    const target = resolveFile(noteQuery, path);
    if (!target || target.kind !== 'note') return [];
    if (target.path === path) return extractHeadings(fullSelfDoc(currentDoc));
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
            ? extractHeadings(fullSelfDoc(currentDoc))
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

  return { headingsFor, resolvePreviewLink };
}
