import type { VaultFile } from './api';
import {
  extractHeadings,
  findHeadingMatch,
  resolveHeadingWikilink,
  type HeadingIndex,
  type NoteHeading,
} from './headingLinks';
import { linkResolver } from './links';

export interface PreviewLinkResolution {
  noteExists: boolean;
  heading?: string;
  missingHeading: boolean;
  target: string;
  isSameNote: boolean;
}

export interface NoteLinkAdapters {
  headingsFor: (noteQuery: string, currentDoc: string) => readonly NoteHeading[];
  resolvePreviewLink: (rawDestination: string, currentDoc: string) => PreviewLinkResolution;
}

/**
 * Shared wikilink heading lookup & live-preview status adapters for both full-note `NoteEditor`
 * and inline Library `ThoughtsEditor`. When editing a slice of a note (like Thoughts),
 * `overlaySelfDoc` overlays the live slice onto the full note so self-links see every heading.
 */
export function createNoteLinkAdapters(options: {
  path: string;
  files: readonly VaultFile[];
  headings?: HeadingIndex;
  overlaySelfDoc?: (currentDoc: string) => string;
}): NoteLinkAdapters {
  const { path, files, headings, overlaySelfDoc } = options;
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
    if (resolved.file && resolved.file.kind === 'note' && resolved.heading) {
      const targetHeadings =
        resolved.file.path === path
          ? extractHeadings(fullSelfDoc(currentDoc))
          : headings?.get(resolved.file.path);
      if (resolved.file.path === path || headings) {
        missingHeading = !findHeadingMatch(targetHeadings, resolved.heading);
      }
    }
    return {
      noteExists,
      heading: resolved.heading,
      missingHeading,
      target: resolved.target,
      isSameNote: resolved.isSameNote,
    };
  };

  return { headingsFor, resolvePreviewLink };
}
