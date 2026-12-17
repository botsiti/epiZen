import { noteChange, safeNotePath } from '../assistant/changes';
import type { NoteChange } from '../assistant/types';
import { baseRows, parseBase, queryBase } from '../bases/bases';
import { setBaseProperty } from '../bases/propertyEdits';
import { appendCaptureToNote } from '../capture';
import { systemCalendarZone } from '../calendarZone';
import { parseIsoTimestamp, validateExternalUrl } from '../dailyActivity';
import { parseNote } from '../frontmatter';
import { builtInPeriodicText } from '../periodic';
import { periodDestination } from '../assistant/planning';
import { lineEnding, noteNameProblem, textIdentity } from '../text';
import { excludedFromVault } from '../vaultExclusions';
import { ConnectorError } from './errors';
import { noteRevision, parseNoteOutline, resolveHeading, type NoteOutline } from './notes';
import { int, iso, relative, string, type Fields, type Workspace } from './queries';

export interface WritePlan {
  change: NoteChange;
  rev: string;
  line?: number;
  changed?: number;
  visible?: boolean;
}

interface TextSpanEdit {
  start: number;
  end: number;
  replacement: string;
  line: number;
}

const normalizeEol = (text: string, eol: string) => text.replace(/\r\n|\r|\n/g, eol);

function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function sectionDirectEndOffset(outline: NoteOutline, headingIndex: number, includeChildren: boolean): number {
  const target = outline.headings[headingIndex]!;
  if (includeChildren) return target.endOffset;
  const next = outline.headings[headingIndex + 1];
  if (next && next.startOffset < target.endOffset) return next.startOffset;
  return target.endOffset;
}

function resolveSectionRange(
  outline: NoteOutline,
  section: string,
  path: string,
  includeChildren: boolean,
): { bodyStart: number; bodyEnd: number; headingLine: number } {
  const heading = resolveHeading(outline, section, path);
  const idx = outline.headings.indexOf(heading);
  const bodyEnd = sectionDirectEndOffset(outline, idx, includeChildren);
  return {
    bodyStart: heading.bodyStartOffset,
    bodyEnd,
    headingLine: heading.lines[0],
  };
}

function planSinglePatchOp(
  text: string,
  outline: NoteOutline,
  eol: string,
  path: string,
  rawOp: Record<string, unknown>,
): TextSpanEdit {
  const op = string(rawOp.op, 'op', 32);

  if (op === 'replace_text') {
    const before = string(rawOp.before, 'before', 8000);
    if (typeof rawOp.after !== 'string' || rawOp.after.length > 8000) {
      throw new ConnectorError('invalid', 'replace_text requires after (string up to 8000 chars).');
    }
    const after = normalizeEol(rawOp.after, eol);
    const needle = normalizeEol(before, eol);
    let scopeStart = 0;
    let scopeEnd = text.length;
    if (rawOp.section !== undefined) {
      const range = resolveSectionRange(outline, string(rawOp.section, 'section', 240), path, true);
      scopeStart = range.bodyStart;
      scopeEnd = range.bodyEnd;
    }
    const haystack = text.slice(scopeStart, scopeEnd);
    const first = haystack.indexOf(needle);
    if (first < 0) {
      throw new ConnectorError('not_found', 'Target text was not found in the specified scope.', {
        retry: 'read_section',
        path,
        rev: outline.rev,
      });
    }
    if (haystack.indexOf(needle, first + 1) >= 0) {
      throw new ConnectorError('ambiguous', 'Target text matched more than once. Narrow the section or include more context.', {
        retry: 'read_section',
        path,
        rev: outline.rev,
      });
    }
    const start = scopeStart + first;
    return { start, end: start + needle.length, replacement: after, line: lineAtOffset(text, start) };
  }

  if (op === 'edit_section') {
    const section = string(rawOp.section, 'section', 240);
    if (typeof rawOp.text !== 'string' || rawOp.text.length > 20_000) {
      throw new ConnectorError('invalid', 'edit_section requires text (string up to 20000 chars).');
    }
    const includeChildren = rawOp.include_children === true;
    if (rawOp.include_children !== undefined && typeof rawOp.include_children !== 'boolean') {
      throw new ConnectorError('invalid', 'include_children must be true or false.');
    }
    const range = resolveSectionRange(outline, section, path, includeChildren);
    const body = normalizeEol(rawOp.text, eol);
    const trimmedBody = body.replace(/(?:\r?\n)+$/, '');
    const needsTrailingBreak = range.bodyEnd < text.length;
    const replacement = trimmedBody
      ? trimmedBody + (needsTrailingBreak ? eol + eol : text.endsWith(eol) ? eol : '')
      : needsTrailingBreak
        ? eol
        : '';
    return {
      start: range.bodyStart,
      end: range.bodyEnd,
      replacement,
      line: range.headingLine + 1,
    };
  }

  if (op === 'append') {
    const insertion = normalizeEol(string(rawOp.text, 'text', 8000), eol);
    if (rawOp.section !== undefined) {
      const range = resolveSectionRange(outline, string(rawOp.section, 'section', 240), path, false);
      // Trim trailing blank lines at the end of the section so insertion stays inside it
      let insertAt = range.bodyEnd;
      while (insertAt > range.bodyStart && (text[insertAt - 1] === '\n' || text[insertAt - 1] === '\r')) {
        insertAt -= 1;
      }
      const needsLead = insertAt > range.bodyStart;
      const replacement = (needsLead ? eol : '') + insertion + (range.bodyEnd === text.length && !text.endsWith(eol) ? '' : insertAt === range.bodyEnd ? eol : '');
      return { start: insertAt, end: insertAt, replacement, line: lineAtOffset(text, insertAt) + (needsLead ? 1 : 0) };
    }
    const hasTrailing = text.endsWith(eol);
    const prefix = text.length === 0 || hasTrailing ? '' : eol;
    const suffix = hasTrailing || text.length === 0 ? eol : '';
    return {
      start: text.length,
      end: text.length,
      replacement: prefix + insertion + suffix,
      line: outline.lines + (text.length === 0 ? 0 : 1),
    };
  }

  if (op === 'prepend') {
    const insertion = normalizeEol(string(rawOp.text, 'text', 8000), eol);
    if (rawOp.section !== undefined) {
      const range = resolveSectionRange(outline, string(rawOp.section, 'section', 240), path, false);
      return {
        start: range.bodyStart,
        end: range.bodyStart,
        replacement: insertion + eol,
        line: range.headingLine + 1,
      };
    }
    const insertAt = outline.bodyStartOffset;
    const lead = insertAt > 0 && text.slice(insertAt, insertAt + eol.length) === eol ? '' : '';
    return {
      start: insertAt,
      end: insertAt,
      replacement: lead + insertion + eol,
      line: outline.bodyStartLine,
    };
  }

  if (op === 'toggle_task') {
    if (typeof rawOp.expected !== 'boolean' || typeof rawOp.done !== 'boolean') {
      throw new ConnectorError('invalid', 'toggle_task requires boolean expected and done.');
    }
    let minLine = 1;
    let maxLine = outline.lines;
    if (rawOp.section !== undefined) {
      const heading = resolveHeading(outline, string(rawOp.section, 'section', 240), path);
      minLine = heading.lines[0] + 1;
      maxLine = heading.lines[1];
    }
    const wantedLine = rawOp.line !== undefined ? int(rawOp.line, 1, outline.lines) : undefined;
    const wantedText = rawOp.text !== undefined ? string(rawOp.text, 'text', 300).trim() : undefined;
    if (wantedLine === undefined && wantedText === undefined) {
      throw new ConnectorError('invalid', 'toggle_task requires line or text.');
    }

    const candidates: Array<{ line: number; boxOffset: number; currentDone: boolean }> = [];
    for (let i = minLine - 1; i < maxLine; i++) {
      const lineNo = i + 1;
      if (wantedLine !== undefined && lineNo !== wantedLine) continue;
      const rawLine = outline.rawLines[i] ?? '';
      const match = /^([ \t]*(?:[-*+]|\d+\.)[ \t]+\[)([ xX])(\][ \t]+.*)$/.exec(rawLine);
      if (!match) continue;
      if (wantedText !== undefined && !rawLine.includes(wantedText)) continue;
      candidates.push({
        line: lineNo,
        boxOffset: outline.lineStarts[i]! + match[1]!.length,
        currentDone: match[2]!.toLowerCase() === 'x',
      });
    }

    if (candidates.length === 0) {
      throw new ConnectorError('not_found', 'Matching task checkbox was not found.', {
        retry: 'read_section',
        path,
        rev: outline.rev,
      });
    }
    if (candidates.length > 1) {
      throw new ConnectorError('ambiguous', 'Multiple task checkboxes matched. Specify an exact line number.', {
        retry: 'read_section',
        path,
        rev: outline.rev,
      });
    }
    const target = candidates[0]!;
    if (target.currentDone !== rawOp.expected) {
      throw new ConnectorError('stale_rev', 'Task checkbox state changed since it was read.', {
        retry: 'read_section',
        path,
        rev: outline.rev,
      });
    }
    return {
      start: target.boxOffset,
      end: target.boxOffset + 1,
      replacement: rawOp.done ? 'x' : ' ',
      line: target.line,
    };
  }

  throw new ConnectorError('invalid', `Unsupported patch op: ${op}.`);
}

function normalizePatchOps(args: Fields, isBatch: boolean): Record<string, unknown>[] {
  if (args.ops !== undefined) {
    if (!Array.isArray(args.ops) || args.ops.length === 0 || args.ops.length > 8) {
      throw new ConnectorError('invalid', 'ops must be a list of 1–8 same-note patch operations.');
    }
    return args.ops.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new ConnectorError('invalid', 'Each entry in ops must be an object.');
      }
      return item as Record<string, unknown>;
    });
  }
  if (isBatch) {
    throw new ConnectorError('invalid', 'batch requires ops (1–8 same-note patch operations).');
  }
  // Shorthand single-op form on patch
  if (args.replace_text !== undefined) {
    if (!Array.isArray(args.replace_text) || args.replace_text.length !== 2) {
      throw new ConnectorError('invalid', 'replace_text shorthand expects [before, after].');
    }
    return [{ op: 'replace_text', before: args.replace_text[0], after: args.replace_text[1], ...(args.section !== undefined ? { section: args.section } : {}) }];
  }
  if (args.edit_section !== undefined) {
    return [{ op: 'edit_section', section: args.section, text: args.edit_section, ...(args.include_children !== undefined ? { include_children: args.include_children } : {}) }];
  }
  if (args.append !== undefined) {
    return [{ op: 'append', text: args.append, ...(args.section !== undefined ? { section: args.section } : {}) }];
  }
  if (args.prepend !== undefined) {
    return [{ op: 'prepend', text: args.prepend, ...(args.section !== undefined ? { section: args.section } : {}) }];
  }
  if (args.toggle_task !== undefined && typeof args.toggle_task === 'object' && args.toggle_task !== null && !Array.isArray(args.toggle_task)) {
    return [{ op: 'toggle_task', ...(args.section !== undefined ? { section: args.section } : {}), ...(args.toggle_task as Record<string, unknown>) }];
  }
  throw new ConnectorError('invalid', 'Provide ops or one shorthand patch (replace_text, edit_section, append, prepend, toggle_task).');
}

/**
 * Validates and plans 1..8 non-overlapping same-note surgical patch operations
 * against one revision, applying them atomically from end to start in one save.
 */
export function planNotePatch(work: Workspace, before: string, args: Fields, isBatch = false): WritePlan {
  const path = safeNotePath(string(args.path, 'path', 1024));
  const expectedRev = string(args.rev, 'rev', 64);
  const currentRev = noteRevision(before);
  if (currentRev !== expectedRev) {
    throw new ConnectorError('stale_rev', 'Note changed since the supplied revision. Re-read before patching.', {
      retry: 'read_section',
      path,
      rev: currentRev,
    });
  }
  const eol = lineEnding(before);
  if (!eol) throw new ConnectorError('invalid', 'This note mixes line endings. Normalize it in the editor first.', { path });

  const ops = normalizePatchOps(args, isBatch);
  const outline = parseNoteOutline(before);
  const edits = ops.map((op) => planSinglePatchOp(before, outline, eol, path, op));

  // Verify no overlapping spans on the original revision
  const sortedAsc = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sortedAsc.length; i++) {
    const prev = sortedAsc[i - 1]!;
    const curr = sortedAsc[i]!;
    if (curr.start < prev.end || (curr.start === prev.start && curr.end === prev.end && prev.start === prev.end)) {
      throw new ConnectorError('ambiguous', 'Patch operations overlap on the same span. Split or adjust them.', { path, rev: currentRev });
    }
  }

  // Apply from end to start so offsets stay exact
  const sortedDesc = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let after = before;
  for (const edit of sortedDesc) {
    after = after.slice(0, edit.start) + edit.replacement + after.slice(edit.end);
  }

  const firstLine = sortedAsc[0]?.line;
  const label = edits.length === 1 ? `Patch ${path}` : `Apply ${edits.length} patches to ${path}`;
  return {
    change: noteChange(work.context, path, before, after, label),
    rev: noteRevision(after),
    ...(firstLine !== undefined ? { line: firstLine } : {}),
    changed: edits.length,
  };
}

export function captureTiming({ context }: Workspace, args: Fields) {
  const timeZone = context.calendarTimeZone ?? systemCalendarZone();

  let capturedAt = context.now.getTime();
  let targetDate = relative(args.date, context.now, context.calendarTimeZone);

  if (args.at !== undefined) {
    const rawAt = string(args.at, 'at', 64);
    const parsed = parseIsoTimestamp(rawAt, timeZone);
    if (!parsed) throw new ConnectorError('invalid', 'at must be an ISO-8601 timestamp with offset or Z.');
    capturedAt = parsed.epochMs;
    if (args.date === undefined) {
      targetDate = relative(parsed.day, context.now);
    }
  }

  return { timeZone, capturedAt, targetDate };
}

/**
 * Plans a timestamped Daily Capture reusing Part 1's pure `src/lib/capture.ts`.
 * Freezes timestamp and destination at proposal time; accepts text and validated HTTP(S) URLs only.
 */
export function planCaptureToDaily(
  work: Workspace,
  args: Fields,
  requestId: string,
  seed?: string,
): WritePlan {
  const allowed = new Set(['text', 'title', 'url', 'at', 'date', 'tags']);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new ConnectorError('invalid', `Unexpected field for capture_to_daily: ${key}.`);
  }
  if (!work.plugins.periodic) throw new ConnectorError('disabled', 'Enable Periodic notes first.');

  const { context } = work;
  const { timeZone, capturedAt, targetDate } = captureTiming(work, args);

  const text = args.text !== undefined ? string(args.text, 'text', 4000) : undefined;
  const urlTitle = args.title !== undefined ? string(args.title, 'title', 200) : undefined;
  let url: string | undefined;
  if (args.url !== undefined) {
    const validated = validateExternalUrl(string(args.url, 'url', 2000));
    if (!validated) throw new ConnectorError('invalid', 'Only ordinary http or https links without credentials can be captured.');
    url = validated;
  }
  if (!text && !url) {
    throw new ConnectorError('invalid', 'Provide text, url, or both for capture_to_daily.');
  }

  let tags: string[] | undefined;
  if (args.tags !== undefined) {
    if (!Array.isArray(args.tags) || args.tags.length > 12) {
      throw new ConnectorError('invalid', 'tags must be a list of up to 12 short strings.');
    }
    tags = args.tags.map((t) => string(t, 'tag', 60));
  }

  const todayIso = iso(relative('today', context.now, context.calendarTimeZone));
  const targetIso = iso(targetDate);
  if (targetIso === todayIso && context.dailyAmbiguous) {
    throw new ConnectorError('ambiguous', 'More than one daily note matches today. Resolve the duplicate in Epizen first.');
  }

  const path = periodDestination(context, 'day', targetDate);
  const exclude = excludedFromVault(work.exclusions ?? []);
  if (exclude(path)) throw new ConnectorError('denied', 'This daily note is excluded from agent access.', { path });

  const before = context.texts.get(path) ?? null;
  const source = before ?? seed ?? builtInPeriodicText('day', targetDate);
  // Deterministic block ID bound to requestId so retries never duplicate bullets
  const blockHash = noteRevision(`capture:${requestId}`).replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 12);
  const blockId = `cap-${blockHash}`;

  const result = appendCaptureToNote(
    source,
    { text, url, urlTitle, tags, capturedAt, timeZone, blockId },
    { fromPath: path },
  );

  const lines = result.text.replace(/\r\n/g, '\n').split('\n');
  const markerLine = lines.findIndex((l) => l.includes(`^${blockId}`));
  const line = markerLine >= 0 ? markerLine + 1 : undefined;

  return {
    change: noteChange(context, path, before, result.text, `Capture to ${path} (${result.clock})`),
    rev: noteRevision(result.text),
    ...(line !== undefined ? { line } : {}),
    changed: 1,
  };
}

const isValidPropertyValue = (value: unknown): boolean => {
  const scalar = (v: unknown) =>
    v === null ||
    typeof v === 'boolean' ||
    (typeof v === 'number' && Number.isFinite(v)) ||
    (typeof v === 'string' && v.length < 4000);
  if (scalar(value)) return true;
  return Array.isArray(value) && value.length <= 100 && value.every(scalar);
};

function assertWritablePropertyKey(rawKey: string): string {
  const key = rawKey.trim();
  if (!key || key.length > 80 || /[\r\n\0]/.test(key)) {
    throw new ConnectorError('invalid', 'Choose a valid property name.');
  }
  const lower = key.toLowerCase();
  if (
    lower === '__proto__' ||
    lower === 'constructor' ||
    lower === 'prototype' ||
    lower === 'path' ||
    lower === 'rev' ||
    lower.startsWith('file.') ||
    lower.startsWith('formula.')
  ) {
    throw new ConnectorError('invalid', `Property "${key}" is read-only or derived.`);
  }
  return key.startsWith('note.') ? key.slice(5) : key;
}

function previewBaseVisibility(
  work: Workspace,
  basePath: string,
  baseSource: string,
  viewName: string | undefined,
  candidatePath: string,
  candidateText: string,
): boolean | undefined {
  const exclude = excludedFromVault(work.exclusions ?? []);
  if (!work.plugins.bases || exclude(basePath)) return undefined;
  const nextTexts = new Map(work.context.texts);
  nextTexts.set(candidatePath, candidateText);
  const hasFile = work.context.files.some((f) => f.path === candidatePath);
  const nextFiles = hasFile
    ? work.context.files.filter((f) => !exclude(f.path))
    : [...work.context.files.filter((f) => !exclude(f.path)), { kind: 'note' as const, path: candidatePath }];
  const rows = baseRows(nextFiles, nextTexts);
  const base = parseBase(baseSource, { path: basePath, rows });
  const view = viewName ? base.views.find((v) => v.name === viewName) : base.views[0];
  if (!view || view.unavailable) return undefined;
  return queryBase(rows, view).some((r) => r.path === candidatePath);
}

/**
 * Updates one or more writable frontmatter properties on an underlying note
 * against a single revision using `setBaseProperty`, preserving untouched bytes.
 */
export function planSetRow(
  work: Workspace,
  before: string,
  args: Fields,
  basePreview?: { path: string; source: string; view?: string },
): WritePlan {
  const allowed = new Set(['path', 'rev', 'set', 'base', 'view']);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new ConnectorError('invalid', `Unexpected field for set_row: ${key}.`);
  }
  const path = safeNotePath(string(args.path, 'path', 1024));
  const expectedRev = string(args.rev, 'rev', 64);
  const currentRev = noteRevision(before);
  if (currentRev !== expectedRev) {
    throw new ConnectorError('stale_rev', 'Row note changed since the supplied revision. Re-query before editing.', {
      retry: 'requery',
      path,
      rev: currentRev,
    });
  }
  if (!args.set || typeof args.set !== 'object' || Array.isArray(args.set)) {
    throw new ConnectorError('invalid', 'set_row requires set (an object of property updates).');
  }
  const entries = Object.entries(args.set as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 16) {
    throw new ConnectorError('invalid', 'set must contain 1–16 property updates.');
  }

  let after = before;
  let changed = 0;
  for (const [rawKey, nextValue] of entries) {
    const key = assertWritablePropertyKey(rawKey);
    if (!isValidPropertyValue(nextValue)) {
      throw new ConnectorError('invalid', `Unsupported property value for ${key}.`);
    }
    const parsed = parseNote(after);
    if (parsed.error) throw new ConnectorError('invalid', 'Fix this note’s frontmatter in the editor first.', { path });
    const exactKey = Object.hasOwn(parsed.properties, key)
      ? key
      : Object.keys(parsed.properties).find((k) => k.toLowerCase() === key.toLowerCase()) ?? key;
    const prevValue = Object.hasOwn(parsed.properties, exactKey) ? parsed.properties[exactKey] : null;
    const updated = setBaseProperty(after, exactKey, prevValue, nextValue);
    if (updated !== after) {
      after = updated;
      changed += 1;
    }
  }

  const visible = basePreview
    ? previewBaseVisibility(work, basePreview.path, basePreview.source, basePreview.view, path, after)
    : undefined;

  return {
    change: noteChange(work.context, path, before, after, `Update ${entries.length} ${entries.length === 1 ? 'property' : 'properties'} on ${path}`),
    rev: noteRevision(after),
    changed,
    ...(visible === false ? { visible: false } : {}),
  };
}

/**
 * Creates one non-overwriting Markdown note in an explicit folder with validated
 * typed frontmatter properties, optionally previewing Base view membership.
 */
export function planAddRow(
  work: Workspace,
  args: Fields,
  basePreview?: { path: string; source: string; view?: string },
): WritePlan {
  const allowed = new Set(['title', 'folder', 'set', 'body', 'base', 'view']);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new ConnectorError('invalid', `Unexpected field for add_row: ${key}.`);
  }
  if (!work.plugins.bases) throw new ConnectorError('disabled', 'Enable epiBase first.');

  const title = string(args.title, 'title', 200).trim().replace(/\.md$/i, '').trim();
  const issue = noteNameProblem(title);
  if (issue) throw new ConnectorError('invalid', issue);

  const rawFolder = typeof args.folder === 'string' ? args.folder.trim().replace(/^\/+|\/+$/g, '') : '';
  if (args.folder !== undefined && typeof args.folder !== 'string') {
    throw new ConnectorError('invalid', 'folder must be a string.');
  }
  const path = safeNotePath(rawFolder ? `${rawFolder}/${title}.md` : `${title}.md`);
  const exclude = excludedFromVault(work.exclusions ?? []);
  if (exclude(path)) throw new ConnectorError('denied', 'Target folder is excluded from agent access.', { path });
  if (work.context.files.some((f) => textIdentity(f.path) === textIdentity(path))) {
    throw new ConnectorError('ambiguous', 'A note already exists at this destination.', { path });
  }

  let bodyText = args.body !== undefined ? string(args.body, 'body', 12_000) : `# ${title}\n`;
  if (!bodyText.endsWith('\n')) bodyText += '\n';

  let text = bodyText;
  let propCount = 0;
  if (args.set !== undefined) {
    if (!args.set || typeof args.set !== 'object' || Array.isArray(args.set)) {
      throw new ConnectorError('invalid', 'set must be an object of property values.');
    }
    const entries = Object.entries(args.set as Record<string, unknown>);
    if (entries.length > 16) throw new ConnectorError('invalid', 'set accepts at most 16 properties.');
    for (const [rawKey, value] of entries) {
      const key = assertWritablePropertyKey(rawKey);
      if (!isValidPropertyValue(value)) {
        throw new ConnectorError('invalid', `Unsupported property value for ${key}.`);
      }
      text = setBaseProperty(text, key, null, value);
      propCount += 1;
    }
  }

  const visible = basePreview
    ? previewBaseVisibility(work, basePreview.path, basePreview.source, basePreview.view, path, text)
    : undefined;

  return {
    change: noteChange(work.context, path, null, text, `Create ${path}`),
    rev: noteRevision(text),
    changed: Math.max(1, propCount),
    ...(visible === false ? { visible: false } : {}),
  };
}
