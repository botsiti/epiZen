import { dailySections } from '../dailySections';
import { findWikilinks, noteTitle } from '../links';
import { lineEnding } from '../text';

function stripMdExtension(path: string): string {
  return path.replace(/\.md$/i, '').trim();
}

function textIdentity(value: string): string {
  return value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatWikilink(targetPath: string, alias?: string): string {
  const cleanTarget = stripMdExtension(targetPath);
  const cleanAlias = alias?.trim();
  if (cleanAlias && cleanAlias.toLowerCase() !== noteTitle(cleanTarget).toLowerCase()) {
    return `[[${cleanTarget}|${cleanAlias}]]`;
  }
  return `[[${cleanTarget}]]`;
}

function findFrontmatterClose(lines: string[]): number {
  if ((lines[0] ?? '').replace(/^\uFEFF/, '').trim() !== '---') return -1;
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim();
    if (trimmed === '---' || trimmed === '...') return i;
  }
  return -1;
}

/**
 * Inserts or updates `**Language:** [[lessonPath|label]]` inside a Daily Note without altering
 * any other line, frontmatter property, or line ending (`\n` vs `\r\n`).
 * Exact byte-for-byte no-op if `lessonPath` is already linked on the `**Language:**` line.
 */
export function upsertDailyNoteLanguageLink(
  dailyNoteText: string,
  lessonPath: string,
  label?: string,
): string {
  const eol = lineEnding(dailyNoteText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");

  const targetNoExt = stripMdExtension(lessonPath);
  if (!targetNoExt) return dailyNoteText;

  const targetIdentity = textIdentity(targetNoExt);
  const wikilink = formatWikilink(targetNoExt, label);

  const lines = dailyNoteText.split(eol);
  const fmClose = findFrontmatterClose(lines);
  const bodyStart = fmClose >= 0 ? fmClose + 1 : 0;

  // 1. Existing `**Language:**` line in body.
  const existingIdx = lines.findIndex(
    (line, i) => i >= bodyStart && /^\*\*Language:\*\*/i.test(line.trim()),
  );
  if (existingIdx >= 0) {
    const currentLine = lines[existingIdx] ?? '';
    const existingLinks = findWikilinks(currentLine);
    const alreadyPresent = existingLinks.some(
      (link) =>
        textIdentity(stripMdExtension(link.target)) === targetIdentity ||
        textIdentity(noteTitle(link.target)) === targetIdentity,
    );
    if (alreadyPresent) return dailyNoteText;

    const leading = /^[ \t]*/.exec(currentLine)?.[0] ?? '';
    const afterPrefix = currentLine.trim().replace(/^\*\*Language:\*\*[ \t]*/i, '');
    lines[existingIdx] = afterPrefix
      ? `${currentLine.trimEnd()}, ${wikilink}`
      : `${leading}**Language:** ${wikilink}`;
    return lines.join(eol);
  }

  const newLine = `**Language:** ${wikilink}`;

  // 2. Alongside existing `**Listened:**` or `**Watched:**` lines.
  let lastMediaIdx = -1;
  for (let i = bodyStart; i < lines.length; i += 1) {
    if (/^\*\*(Listened|Watched):\*\*/i.test((lines[i] ?? '').trim())) {
      lastMediaIdx = i;
    }
  }
  if (lastMediaIdx >= 0) {
    lines.splice(lastMediaIdx + 1, 0, newLine);
    return lines.join(eol);
  }

  // 3. Immediately before `**Gratitude practice:**`.
  const gratitudeIdx = lines.findIndex(
    (line, i) => i >= bodyStart && /^\*\*Gratitude practice:\*\*/i.test(line.trim()),
  );
  if (gratitudeIdx >= 0) {
    lines.splice(gratitudeIdx, 0, newLine);
    return lines.join(eol);
  }

  // 4. Before `### stream of consc...` (preserving the blank line above the heading).
  const plainLines = lines.map((l) => l.replace(/\r$/, ''));
  const sections = dailySections(plainLines);
  const streamIdx =
    sections.stream >= bodyStart
      ? sections.stream
      : lines.findIndex((line, i) => i >= bodyStart && /^#{1,6}[ \t]+stream of consc/i.test(line.trim()));

  if (streamIdx >= 0) {
    if (streamIdx > bodyStart && (lines[streamIdx - 1] ?? '').trim() === '') {
      lines.splice(streamIdx - 1, 0, '', newLine);
    } else {
      lines.splice(streamIdx, 0, newLine, '');
    }
    return lines.join(eol);
  }

  // 5. Fallback: append cleanly at the end of the Daily Note.
  const hadTrailingNewline = dailyNoteText.endsWith(eol);
  if (hadTrailingNewline && lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length > bodyStart && (lines.at(-1) ?? '').trim() !== '') {
    lines.push('');
  }
  lines.push(newLine);
  if (hadTrailingNewline) {
    lines.push('');
  }
  return lines.join(eol);
}
