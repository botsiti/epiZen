import type { VaultFile } from './api';
import { calendarMoment, systemCalendarZone } from './calendarZone';
import { validateExternalUrl, vaultImagePath } from './dailyActivity';
import { dailySections } from './dailySections';
import type { FilePreferences } from './filePreferences';
import { stripInlineFormatting } from './inlineFormatting';
import { encodeLinkPath, noteFolder, noteTitle, relativeLinkPath } from './links';

export interface CaptureAttachmentInput {
  /** Vault-relative path to the copied attachment. */
  vaultPath: string;
  /** Human-readable display label (original filename). */
  label: string;
  /** Embed images only when explicitly requested (default false for compact lists). */
  embed?: boolean;
}

export interface CaptureMention {
  /** Display handle without leading `@`, e.g. `Alex`. */
  handle: string;
  /** Vault-relative note path, e.g. `People/Alex.md`. */
  path: string;
}

export interface CaptureDraft {
  text?: string;
  url?: string;
  urlTitle?: string;
  /** Vault-relative cached thumbnail path, e.g. `_attachments/thumbs/yt-dQw4w9WgXcQ.jpg`. */
  thumb?: string;
  /** Video channel / author name, e.g. `Studio Talks`. */
  channel?: string;
  tags?: readonly string[];
  mentions?: readonly CaptureMention[];
  attachments?: readonly CaptureAttachmentInput[];
  /** Epoch milliseconds frozen at user submission time. */
  capturedAt: number;
  /** IANA time zone frozen at submission time. Defaults to system zone. */
  timeZone?: string;
  /** Optional deterministic or retry block ID (e.g. `cap-43c5a921abcd`). */
  blockId?: string;
}

export interface AppendCaptureOptions {
  fromPath?: string;
  fileDefaults?: Pick<FilePreferences, 'linkFormat' | 'wikilinks'>;
}

export interface AppendCaptureResult {
  text: string;
  entry: string;
  blockId: string;
  capturedIso: string;
  clock: string;
  dayIso: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Formats an instant as an offset-aware ISO-8601 timestamp in `zone`, e.g. `2026-12-17T17:25:08-05:00`. */
export function formatOffsetIso(epochMs: number, zone = systemCalendarZone()): {
  iso: string;
  dayIso: string;
  clock: string;
} {
  if (!Number.isFinite(epochMs)) throw new Error('Capture timestamp must be a valid instant.');
  const zdt = calendarMoment(epochMs, zone);
  const year = String(zdt.year).padStart(4, '0');
  const month = pad2(zdt.month);
  const day = pad2(zdt.day);
  const hour = pad2(zdt.hour);
  const minute = pad2(zdt.minute);
  const second = pad2(zdt.second);
  const dayIso = `${year}-${month}-${day}`;
  const clock = `${hour}:${minute}`;
  const iso = `${dayIso}T${hour}:${minute}:${second}${zdt.offset}`;
  return { iso, dayIso, clock };
}

/** Generates a portable Obsidian block ID for a capture bullet (`cap-<12 hex>`). */
export function captureBlockId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `cap-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `cap-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function sanitizeTag(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/^#+/, '');
  if (!cleaned || !/^[\p{L}_][\p{L}\p{N}_/-]*$/u.test(cleaned)) return undefined;
  return cleaned;
}

function sanitizeInlineLabel(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[[\]|\\`<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Neutralizes Markdown constructs in captured prose so arbitrary user/external text
 * cannot inject tasks, callouts, headings, code fences, HTML tags, inline fields, or unrequested links.
 */
function sanitizeProseLine(raw: string, isContinuation: boolean): string {
  let line = raw.replace(/\r/g, '').trimEnd();
  if (!line.trim()) return '';
  // Escape HTML angle brackets and neutralize raw fences/comments
  line = line
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/```/g, '\\`\\`\\`')
    .replace(/~~~/g, '\\~\\~\\~')
    .replace(/\[captured::/gi, '\\[captured::')
    .replace(/\[minutes::/gi, '\\[minutes::')
    .replace(/\[at::/gi, '\\[at::')
    .replace(/\[thumb::/gi, '\\[thumb::')
    .replace(/\[channel::/gi, '\\[channel::');
  // Prevent unrequested wikilinks, embeds, or markdown links in free prose
  line = line
    .replace(/!\[\[/g, '\\!\\[\\[')
    .replace(/\[\[/g, '\\[\\[')
    .replace(/\]\]/g, '\\]\\]');
  // Neutralize trailing block IDs so only our capture block ID owns the bullet
  line = line.replace(/(^|\s)\^([A-Za-z0-9-]+)$/, '$1\\^$2');
  // Neutralize leading list/task/heading/blockquote syntax on continuation or first line
  const trimmedStart = line.trimStart();
  if (/^(?:[-*+]\s+\[[ xX]\]|[-*+]\s+|#{1,6}\s+|\d+\.\s+)/.test(trimmedStart)) {
    line = `\\${trimmedStart}`;
  } else if (!isContinuation) {
    line = trimmedStart;
  } else {
    line = trimmedStart;
  }
  return line;
}

/** Formats a vault attachment link respecting link preferences where unambiguous. */
export function formatAttachmentLink(
  attachment: CaptureAttachmentInput,
  fromPath = '',
  fileDefaults: Pick<FilePreferences, 'linkFormat' | 'wikilinks'> = { linkFormat: 'shortest', wikilinks: true },
): string {
  const safeLabel = sanitizeInlineLabel(attachment.label) || attachment.vaultPath.split('/').at(-1) || 'attachment';
  const vaultPath = attachment.vaultPath.replace(/^\/+/, '');
  const prefix = attachment.embed ? '!' : '';
  if (fileDefaults.wikilinks) {
    const target =
      fileDefaults.linkFormat === 'relative' && fromPath
        ? relativeLinkPath(fromPath, vaultPath)
        : vaultPath;
    return `${prefix}[[${target}|${safeLabel}]]`;
  }
  const dest =
    fileDefaults.linkFormat === 'vault' || !fromPath
      ? `/${vaultPath}`
      : relativeLinkPath(fromPath, vaultPath);
  return `${prefix}[${safeLabel}](${encodeLinkPath(dest)})`;
}

function applyMentions(text: string, mentions: readonly CaptureMention[] | undefined): string {
  if (!mentions?.length) return text;
  let result = text;
  // Sort longest handle first so `@Alex Smith` replaces before `@Alex`
  const ordered = [...mentions].sort((a, b) => b.handle.length - a.handle.length);
  for (const mention of ordered) {
    const handle = mention.handle.trim().replace(/^@+/, '');
    if (!handle) continue;
    const target = mention.path.replace(/\.md$/i, '');
    const safeTarget = target.replace(/[[\]|]/g, '');
    const safeHandle = sanitizeInlineLabel(handle);
    if (!safeTarget || !safeHandle) continue;
    const escapedHandle = handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|\\s)@${escapedHandle}(?=$|[\\s.,;:!?])`, 'g');
    result = result.replace(pattern, `$1[[${safeTarget}|@${safeHandle}]]`);
  }
  return result;
}

/** Formats one capture entry (bullet + optional indented continuation lines) as portable Obsidian Markdown. */
export function formatCaptureEntry(
  draft: CaptureDraft,
  options: AppendCaptureOptions = {},
): { entry: string; blockId: string; capturedIso: string; clock: string; dayIso: string } {
  const zone = draft.timeZone ?? systemCalendarZone();
  const { iso, dayIso, clock } = formatOffsetIso(draft.capturedAt, zone);
  const blockId = draft.blockId?.trim() || captureBlockId();
  if (!/^[A-Za-z0-9-]+$/.test(blockId)) {
    throw new Error('Capture block ID contains invalid characters.');
  }

  let validatedUrl: string | undefined;
  if (draft.url?.trim()) {
    validatedUrl = validateExternalUrl(draft.url);
    if (!validatedUrl) {
      throw new Error('Only ordinary http or https links without credentials can be captured.');
    }
  }

  const attachments = draft.attachments ?? [];
  const rawLines = (draft.text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd());
  // Trim leading/trailing empty lines
  while (rawLines.length && !rawLines[0]!.trim()) rawLines.shift();
  while (rawLines.length && !rawLines[rawLines.length - 1]!.trim()) rawLines.pop();

  const hasContent = Boolean(rawLines.length || validatedUrl || attachments.length);
  if (!hasContent) {
    throw new Error('Add a thought, a link, or a file before saving.');
  }

  const sanitizedLines = rawLines.map((line, index) => {
    const clean = sanitizeProseLine(line, index > 0);
    return clean ? applyMentions(clean, draft.mentions) : '';
  });

  const parts: string[] = [clock];

  if (attachments.length > 0) {
    const links = attachments.map((att) => formatAttachmentLink(att, options.fromPath, options.fileDefaults));
    parts.push(links.join(' · '));
  }

  if (validatedUrl) {
    const host = (() => {
      try { return new URL(validatedUrl).hostname.replace(/^www\./i, ''); }
      catch { return validatedUrl; }
    })();
    const title = sanitizeInlineLabel(draft.urlTitle ?? '') || host;
    parts.push(`[${title}](${validatedUrl})`);
  }

  const firstProse = sanitizedLines[0];
  const continuationLines: string[] = [];

  if (firstProse) {
    if (attachments.length === 0 && !validatedUrl) {
      parts.push(firstProse);
      for (let i = 1; i < sanitizedLines.length; i++) {
        if (sanitizedLines[i]) continuationLines.push(sanitizedLines[i]!);
      }
    } else {
      // Caption accompanies link or attachment(s)
      for (const line of sanitizedLines) {
        if (line) continuationLines.push(line);
      }
    }
  }

  // Append explicit tags (deduplicated against tags already typed inline in firstProse)
  const existingInlineTags = new Set(
    [...(firstProse ?? '').matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]!.toLowerCase()),
  );
  const extraTags = (draft.tags ?? [])
    .map(sanitizeTag)
    .filter((tag): tag is string => Boolean(tag && !existingInlineTags.has(tag.toLowerCase())));
  const uniqueTags = [...new Set(extraTags)];
  if (uniqueTags.length) {
    parts.push(uniqueTags.map((tag) => `#${tag}`).join(' '));
  }

  parts.push(`[captured:: ${iso}]`);
  parts.push(`^${blockId}`);

  const safeChannel = sanitizeInlineLabel(draft.channel ?? '').slice(0, 120);
  const safeThumb = draft.thumb ? vaultImagePath(draft.thumb) : undefined;
  const metaFields: string[] = [];
  if (safeChannel) metaFields.push(`[channel:: ${safeChannel}]`);
  if (safeThumb) metaFields.push(`[thumb:: ${safeThumb}]`);
  if (metaFields.length) {
    continuationLines.push(metaFields.join(' '));
  }

  const bullet = `- ${parts.join(' ')}`;
  const entry = continuationLines.length
    ? `${bullet}\n${continuationLines.map((line) => `  ${line}`).join('\n')}`
    : bullet;

  return { entry, blockId, capturedIso: iso, clock, dayIso };
}

function detectEol(text: string): { eol: '\n' | '\r\n'; mixed: boolean } {
  const hasCrlf = text.includes('\r\n');
  const withoutCrlf = text.replace(/\r\n/g, '');
  const hasLf = withoutCrlf.includes('\n');
  const hasCr = withoutCrlf.includes('\r');
  return { eol: hasCrlf ? '\r\n' : '\n', mixed: (hasCrlf && hasLf) || hasCr };
}

/**
 * Appends a formatted capture bullet into a note under `### Captures`, creating the heading lazily
 * before `### stream of consc` (or at a safe end) while preserving BOM, EOL, spacing, and unrelated bytes.
 */
export function appendCaptureToNote(
  noteText: string,
  draft: CaptureDraft,
  options: AppendCaptureOptions = {},
): AppendCaptureResult {
  const { eol, mixed } = detectEol(noteText);
  if (mixed) {
    throw new Error('This note has mixed line endings. Review it in source view before automatic capture.');
  }

  const bom = noteText.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = bom ? noteText.slice(1) : noteText;
  const trailingNewline = body.endsWith(eol);
  const lines = body ? body.split(eol) : [];
  if (trailingNewline && lines.length && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const sections = dailySections(lines);
  if (sections.frontmatter) {
    throw new Error('This note has an unfinished frontmatter block. Fix it in source view before saving a capture.');
  }
  if (sections.unfinished) {
    throw new Error('This note has an unclosed code fence or comment. Fix it in source view before saving a capture.');
  }
  if (sections.captures.length > 1) {
    throw new Error('This note has more than one Captures heading. Merge them in source view before saving a capture.');
  }

  const formatted = formatCaptureEntry(draft, options);
  if (new RegExp(`(^|\\s)\\^${formatted.blockId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`, 'm').test(body)) {
    throw new Error(`Capture ${formatted.blockId} already exists in this note.`);
  }

  const entryLines = formatted.entry.split('\n');
  const out = [...lines];

  if (sections.captures.length === 1) {
    const span = sections.captures[0]!;
    // Find last non-blank line within the existing Captures section
    let insertAt = span.end;
    while (insertAt > span.start && !(out[insertAt - 1] ?? '').trim()) {
      insertAt -= 1;
    }
    const prefix: string[] = [];
    if (insertAt === span.start && span.start < out.length && (out[span.start] ?? '').trim()) {
      // Heading immediately followed by content
      prefix.push('');
    } else if (insertAt === span.start) {
      // Heading with empty section: keep one blank line after heading
      prefix.push('');
    }
    out.splice(insertAt, 0, ...prefix, ...entryLines);
  } else if (sections.stream >= 0) {
    // Insert `### Captures` lazily right before `### stream of consc`, preserving blank lines around it.
    let insertAt = sections.stream;
    while (insertAt > 0 && !(out[insertAt - 1] ?? '').trim()) {
      insertAt -= 1;
    }
    const block: string[] = [];
    if (insertAt > 0) block.push('');
    block.push('### Captures', '', ...entryLines, '');
    // Replace any intervening blank lines with our single clean separator
    out.splice(insertAt, sections.stream - insertAt, ...block);
  } else {
    // Append at the safe end of the note
    let insertAt = out.length;
    while (insertAt > 0 && !(out[insertAt - 1] ?? '').trim()) {
      insertAt -= 1;
    }
    const block: string[] = [];
    if (insertAt > 0) block.push('');
    block.push('### Captures', '', ...entryLines);
    out.splice(insertAt, out.length - insertAt, ...block);
  }

  const joined = bom + out.join(eol) + (trailingNewline || body === '' ? eol : '');
  return { ...formatted, text: joined };
}

/** Collects distinct vault tags sorted by frequency for Quick Entry `#tag` suggestions. */
export function collectVaultTags(texts: ReadonlyMap<string, string>, isExcluded?: (path: string) => boolean): string[] {
  const counts = new Map<string, number>();
  for (const [path, text] of texts) {
    if (isExcluded?.(path) || !text.includes('#')) continue;
    const clean = stripInlineFormatting(text)
      .replace(/^\uFEFF?---[\s\S]*?\n---\s*\n?/, '')
      .replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '')
      .replace(/`[^`\n]+`/g, '');
    for (const match of clean.matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)) {
      const tag = match[1]!;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}

export interface MentionCandidate {
  path: string;
  title: string;
  folder?: string;
}

/** Finds non-excluded note targets matching an `@mention` query. */
export function findMentionTargets(
  files: readonly VaultFile[],
  query: string,
  isExcluded?: (path: string) => boolean,
  limit = 8,
): MentionCandidate[] {
  const needle = query.trim().toLowerCase();
  const results: MentionCandidate[] = [];
  for (const file of files) {
    if (file.kind !== 'note' || isExcluded?.(file.path)) continue;
    const title = noteTitle(file.path);
    const folder = noteFolder(file.path) || undefined;
    if (!needle || title.toLowerCase().includes(needle) || file.path.toLowerCase().includes(needle)) {
      results.push({ path: file.path, title, folder });
    }
  }
  results.sort((a, b) => {
    const aStarts = needle && a.title.toLowerCase().startsWith(needle) ? 0 : 1;
    const bStarts = needle && b.title.toLowerCase().startsWith(needle) ? 0 : 1;
    return aStarts - bStarts || a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
  });
  return results.slice(0, limit);
}
