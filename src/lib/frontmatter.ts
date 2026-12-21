import { parse } from 'yaml';

export type Properties = Record<string, unknown>;

export interface ParsedNote {
  properties: Properties;
  body: string;
  /** Set when the note has a frontmatter block that isn't valid YAML. */
  error?: string;
}

/** Splits an optional leading UTF-8 BOM (`\uFEFF`) so frontmatter parsers and mutators preserve it cleanly. */
export function splitBom(text: string): { bom: string; body: string } {
  return text.startsWith('\uFEFF') ? { bom: '\uFEFF', body: text.slice(1) } : { bom: '', body: text };
}

// Obsidian's frontmatter: a `---` line at the very top, YAML, then a closing `---` line.
const MAX_PARSED_CACHE = 8192;
const parsedCache = new Map<string, ParsedNote>();

/** Clears the shared parsed-note cache (called on vault switch or in tests). */
export function clearParsedNoteCache(): void {
  parsedCache.clear();
}

/**
 * Extracts raw YAML frontmatter header text and the body offset in O(header length)
 * without scanning the note body or invoking the YAML parser.
 */
export function frontmatterHeader(text: string): { header: string; bodyStart: number } | undefined {
  const bomOffset = text.startsWith('\uFEFF') ? 1 : 0;
  if (!text.startsWith('---\n', bomOffset) && !text.startsWith('---\r\n', bomOffset)) return undefined;
  const firstNewline = text.indexOf('\n', bomOffset);
  let pos = firstNewline + 1;
  while (pos <= text.length) {
    const lineEnd = text.indexOf('\n', pos);
    const end = lineEnd === -1 ? text.length : lineEnd;
    const lineEndNoCr = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    if (lineEndNoCr >= pos + 3 && text.startsWith('---', pos)) {
      let onlySpace = true;
      for (let i = pos + 3; i < lineEndNoCr; i += 1) {
        const c = text.charCodeAt(i);
        if (c !== 32 && c !== 9) { onlySpace = false; break; }
      }
      if (onlySpace) {
        const headerEnd = pos > firstNewline + 1
          ? (text.charCodeAt(pos - 2) === 13 ? pos - 2 : pos - 1)
          : firstNewline + 1;
        return {
          header: pos > firstNewline + 1 ? text.slice(firstNewline + 1, headerEnd) : '',
          bodyStart: lineEnd === -1 ? text.length : lineEnd + 1,
        };
      }
    }
    if (lineEnd === -1) break;
    pos = lineEnd + 1;
  }
  return undefined;
}

/**
 * Splits a note into its frontmatter properties and Markdown body.
 * When the frontmatter can't be parsed the body keeps the whole text, so nothing is hidden.
 * Results for notes with frontmatter are cached in a bounded LRU map so YAML is parsed at most
 * once per note version across periodic, media, activity, bases, and search readers.
 */
export function parseNote(text: string): ParsedNote {
  const fm = frontmatterHeader(text);
  if (!fm) return { properties: {}, body: text };

  const cached = parsedCache.get(text);
  if (cached) {
    if (parsedCache.size > MAX_PARSED_CACHE / 2) {
      parsedCache.delete(text);
      parsedCache.set(text, cached);
    }
    return cached;
  }

  let data: unknown;
  let result: ParsedNote;
  try {
    data = parse(fm.header);
    if (data === null || data === undefined) {
      result = { properties: {}, body: text.slice(fm.bodyStart) };
    } else if (typeof data !== 'object' || Array.isArray(data)) {
      result = { properties: {}, body: text, error: 'Frontmatter is not a set of properties' };
    } else {
      result = { properties: data as Properties, body: text.slice(fm.bodyStart) };
    }
  } catch (err) {
    result = { properties: {}, body: text, error: err instanceof Error ? err.message : String(err) };
  }

  if (parsedCache.size >= MAX_PARSED_CACHE) {
    const oldest = parsedCache.keys().next().value;
    if (oldest !== undefined) parsedCache.delete(oldest);
  }
  parsedCache.set(text, result);
  return result;
}

/** How a property value reads in the properties block. */
export function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.map(formatValue).join(', ') : '—';
  if (typeof value === 'string') return value || '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return '—';
  return JSON.stringify(value);
}
