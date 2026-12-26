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

interface CachedHeader {
  properties: Properties;
  error?: string;
}

// Obsidian's frontmatter: a `---` line at the very top, YAML, then a closing `---` line.
// Keyed strictly by `fm.header` (never retaining full note bodies) with capacity above 10k vaults
// so sequential full-vault passes never thrash the LRU cache.
const MAX_PARSED_CACHE = 32_768;
const parsedCache = new Map<string, CachedHeader>();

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

const BAIL = Symbol('yaml-fast-bail');
const SIMPLE_INT = /^-?[1-9]\d{0,14}$/;
const SIMPLE_FLOAT = /^-?(?:0|[1-9]\d{0,14})\.\d{1,10}$/;
const MAYBE_COMPLEX_NUM = /^-?(?:\d+(?:\.\d*)?(?:[eE][+-]?\d+|\.)|0[xXoObB][0-9a-fA-F_]+|0\d+|0)$/;

function isSimpleKeyChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) // A-Z
    || (code >= 97 && code <= 122) // a-z
    || (code >= 48 && code <= 57) // 0-9
    || code === 95 // _
    || code === 45 // -
    || code === 32 // space
  );
}

function isSimpleKeyStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function parseSimpleScalar(src: string, start: number, end: number, allowFlowList: boolean): unknown {
  if (start >= end) return null;
  const first = src.charCodeAt(start);
  const last = src.charCodeAt(end - 1);

  // Single-quoted scalar without internal quotes or escapes.
  if (first === 39) {
    if (end - start < 2 || last !== 39) return BAIL;
    for (let i = start + 1; i < end - 1; i += 1) {
      if (src.charCodeAt(i) === 39) return BAIL;
    }
    return src.slice(start + 1, end - 1);
  }

  // Double-quoted scalar without internal quotes or backslash escapes.
  if (first === 34) {
    if (end - start < 2 || last !== 34) return BAIL;
    for (let i = start + 1; i < end - 1; i += 1) {
      const c = src.charCodeAt(i);
      if (c === 34 || c === 92) return BAIL;
    }
    return src.slice(start + 1, end - 1);
  }

  // Simple flat flow list `[a, b, c]` or `[]`.
  if (first === 91) {
    if (!allowFlowList || last !== 93) return BAIL;
    let i = start + 1;
    let j = end - 1;
    while (i < j && src.charCodeAt(i) === 32) i += 1;
    while (j > i && src.charCodeAt(j - 1) === 32) j -= 1;
    if (i === j) return [];
    const items: unknown[] = [];
    while (i < j) {
      while (i < j && src.charCodeAt(i) === 32) i += 1;
      if (i >= j) return BAIL; // trailing comma
      const c = src.charCodeAt(i);
      if (c === 44 || c === 91 || c === 93 || c === 123 || c === 125) return BAIL;
      let itemEnd: number;
      if (c === 34 || c === 39) {
        let cursor = i + 1;
        while (cursor < j) {
          const ch = src.charCodeAt(cursor);
          if (c === 34 && ch === 92) return BAIL;
          if (ch === c) break;
          cursor += 1;
        }
        if (cursor >= j) return BAIL;
        itemEnd = cursor + 1;
        const parsed = parseSimpleScalar(src, i, itemEnd, false);
        if (parsed === BAIL) return BAIL;
        items.push(parsed);
        i = itemEnd;
        while (i < j && src.charCodeAt(i) === 32) i += 1;
        if (i < j) {
          if (src.charCodeAt(i) !== 44) return BAIL;
          i += 1;
          while (i < j && src.charCodeAt(i) === 32) i += 1;
          if (i >= j) return BAIL; // trailing comma
        }
      } else {
        let cursor = i;
        while (cursor < j) {
          const ch = src.charCodeAt(cursor);
          if (ch === 44) break;
          if (ch === 91 || ch === 93 || ch === 123 || ch === 125 || ch === 9 || ch === 34 || ch === 39) return BAIL;
          cursor += 1;
        }
        itemEnd = cursor;
        while (itemEnd > i && src.charCodeAt(itemEnd - 1) === 32) itemEnd -= 1;
        if (itemEnd <= i) return BAIL;
        const parsed = parseSimpleScalar(src, i, itemEnd, false);
        if (parsed === BAIL) return BAIL;
        items.push(parsed);
        i = cursor;
        if (i < j) {
          i += 1; // skip ','
          while (i < j && src.charCodeAt(i) === 32) i += 1;
          if (i >= j) return BAIL; // trailing comma
        }
      }
    }
    return items;
  }

  // Plain unquoted scalar: bail on leading YAML indicators.
  if (
    first === 35 || first === 38 || first === 42 || first === 33 || first === 124 || first === 62
    || first === 37 || first === 64 || first === 96 || first === 123 || first === 125
    || first === 93 || first === 44 || first === 63 || first === 58 || first === 43 || first === 46
  ) {
    return BAIL;
  }
  if (first === 45 && (end - start === 1 || src.charCodeAt(start + 1) === 32 || src.charCodeAt(start + 1) === 46)) {
    return BAIL;
  }

  // Bail on tabs, inline `#` comments (` #`), or mapping-like `: ` / trailing `:`.
  for (let i = start; i < end; i += 1) {
    const c = src.charCodeAt(i);
    if (c === 9) return BAIL;
    if (c === 35 && i > start && src.charCodeAt(i - 1) === 32) return BAIL;
    if (c === 58 && (i + 1 === end || src.charCodeAt(i + 1) === 32)) return BAIL;
  }

  const raw = src.slice(start, end);
  if (raw === 'null' || raw === 'Null' || raw === 'NULL' || raw === '~') return null;
  if (raw === 'true' || raw === 'True' || raw === 'TRUE') return true;
  if (raw === 'false' || raw === 'False' || raw === 'FALSE') return false;

  if (first === 45 || (first >= 48 && first <= 57)) {
    if (raw === '0') return 0;
    if (SIMPLE_INT.test(raw)) return Number(raw);
    if (SIMPLE_FLOAT.test(raw)) return Number(raw);
    if (MAYBE_COMPLEX_NUM.test(raw)) return BAIL;
  }

  return raw;
}

/**
 * Fast linear parser for common flat Obsidian frontmatter (`key: scalar`, `key: [a, b]`,
 * and simple block lists `key:\n  - item`). Returns `undefined` on any complex YAML syntax
 * (nested maps, multiline scalars, anchors, escapes, tabs, comments after values, duplicate keys)
 * so the caller falls back cleanly to `yaml.parse` with 100% parity.
 */
export function tryParseSimpleYaml(header: string): Properties | undefined {
  const len = header.length;
  if (len === 0) return {};

  // Pre-scan significant lines (bounds without CR, leading space indent).
  // Avoiding substring allocations until a key/value is actually parsed keeps this allocation-light.
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  const lineIndents: number[] = [];
  let pos = 0;
  while (pos <= len) {
    const nl = header.indexOf('\n', pos);
    const rawEnd = nl === -1 ? len : nl;
    const end = rawEnd > pos && header.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    let indent = 0;
    while (pos + indent < end && header.charCodeAt(pos + indent) === 32) indent += 1;
    if (pos + indent < end) {
      const firstNonSpace = header.charCodeAt(pos + indent);
      if (firstNonSpace === 9) return undefined; // tab indentation -> yaml.parse
      if (firstNonSpace !== 35) {
        lineStarts.push(pos);
        lineEnds.push(end);
        lineIndents.push(indent);
      }
    }
    if (nl === -1) break;
    pos = nl + 1;
  }

  const count = lineStarts.length;
  if (count === 0) return {};

  const out: Properties = {};
  let idx = 0;
  while (idx < count) {
    const start = lineStarts[idx]!;
    const end = lineEnds[idx]!;
    const indent = lineIndents[idx]!;
    if (indent !== 0) return undefined;

    // Document markers (`---` / `...`) -> yaml.parse
    if (
      end - start >= 3
      && ((header.charCodeAt(start) === 45 && header.charCodeAt(start + 1) === 45 && header.charCodeAt(start + 2) === 45)
        || (header.charCodeAt(start) === 46 && header.charCodeAt(start + 1) === 46 && header.charCodeAt(start + 2) === 46))
    ) {
      return undefined;
    }

    if (!isSimpleKeyStart(header.charCodeAt(start))) return undefined;

    let colon = -1;
    for (let i = start; i < end; i += 1) {
      const c = header.charCodeAt(i);
      if (c === 58) {
        if (i + 1 === end || header.charCodeAt(i + 1) === 32) {
          colon = i;
          break;
        }
        return undefined;
      }
      if (!isSimpleKeyChar(c)) return undefined;
    }
    if (colon === -1) return undefined;

    let keyEnd = colon;
    while (keyEnd > start && header.charCodeAt(keyEnd - 1) === 32) keyEnd -= 1;
    if (keyEnd <= start) return undefined;
    const key = header.slice(start, keyEnd);
    if (
      key === 'null' || key === 'Null' || key === 'NULL'
      || key === '__proto__' || key === 'constructor' || key === 'prototype'
      || Object.hasOwn(out, key)
    ) {
      return undefined;
    }

    let valStart = colon + 1;
    while (valStart < end && header.charCodeAt(valStart) === 32) valStart += 1;
    let valEnd = end;
    while (valEnd > valStart && header.charCodeAt(valEnd - 1) === 32) valEnd -= 1;

    idx += 1;

    if (valStart >= valEnd) {
      // Empty value after `key:` -> null OR simple block sequence (`- item`).
      if (idx < count) {
        const nextStart = lineStarts[idx]!;
        const nextEnd = lineEnds[idx]!;
        const nextIndent = lineIndents[idx]!;
        const nextContent = nextStart + nextIndent;
        const isDashItem =
          nextContent + 1 < nextEnd
          && header.charCodeAt(nextContent) === 45
          && header.charCodeAt(nextContent + 1) === 32;
        if (isDashItem) {
          const listIndent = nextIndent;
          const items: unknown[] = [];
          while (idx < count) {
            const ls = lineStarts[idx]!;
            const le = lineEnds[idx]!;
            const li = lineIndents[idx]!;
            if (li !== listIndent) break;
            const lc = ls + li;
            if (lc + 1 >= le || header.charCodeAt(lc) !== 45 || header.charCodeAt(lc + 1) !== 32) break;
            let itemStart = lc + 2;
            while (itemStart < le && header.charCodeAt(itemStart) === 32) itemStart += 1;
            let itemEnd = le;
            while (itemEnd > itemStart && header.charCodeAt(itemEnd - 1) === 32) itemEnd -= 1;
            if (itemStart >= itemEnd) return undefined;
            // Bail if next line is more indented (nested map or multiline list item).
            if (idx + 1 < count && lineIndents[idx + 1]! > listIndent) return undefined;
            const parsedItem = parseSimpleScalar(header, itemStart, itemEnd, false);
            if (parsedItem === BAIL) return undefined;
            items.push(parsedItem);
            idx += 1;
          }
          if (idx < count && lineIndents[idx]! > 0) return undefined;
          out[key] = items;
          continue;
        }
        if (nextIndent > 0 || (nextContent < nextEnd && header.charCodeAt(nextContent) === 45)) {
          return undefined;
        }
      }
      out[key] = null;
      continue;
    }

    // Inline value: bail if next significant line is indented (multiline plain scalar).
    if (idx < count && lineIndents[idx]! > 0) return undefined;

    const parsedVal = parseSimpleScalar(header, valStart, valEnd, true);
    if (parsedVal === BAIL) return undefined;
    out[key] = parsedVal;
  }

  return out;
}

/**
 * Splits a note into its frontmatter properties and Markdown body.
 * When the frontmatter can't be parsed the body keeps the whole text, so nothing is hidden.
 * Results are cached by raw frontmatter header in a 32k-entry LRU map (never retaining note bodies)
 * so YAML is parsed at most once per unique header across periodic, media, triage, bases, and search readers.
 */
export function parseNote(text: string): ParsedNote {
  const fm = frontmatterHeader(text);
  if (!fm) return { properties: {}, body: text };
  if (fm.header.length === 0) return { properties: {}, body: text.slice(fm.bodyStart) };

  const cached = parsedCache.get(fm.header);
  if (cached) {
    if (parsedCache.size > MAX_PARSED_CACHE / 2) {
      parsedCache.delete(fm.header);
      parsedCache.set(fm.header, cached);
    }
    return cached.error !== undefined
      ? { properties: {}, body: text, error: cached.error }
      : { properties: cached.properties, body: text.slice(fm.bodyStart) };
  }

  let entry: CachedHeader;
  const fast = tryParseSimpleYaml(fm.header);
  if (fast !== undefined) {
    entry = { properties: fast };
  } else {
    try {
      const data: unknown = parse(fm.header);
      if (data === null || data === undefined) {
        entry = { properties: {} };
      } else if (typeof data !== 'object' || Array.isArray(data)) {
        entry = { properties: {}, error: 'Frontmatter is not a set of properties' };
      } else {
        entry = { properties: data as Properties };
      }
    } catch (err) {
      entry = { properties: {}, error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (parsedCache.size >= MAX_PARSED_CACHE) {
    const oldest = parsedCache.keys().next().value;
    if (oldest !== undefined) parsedCache.delete(oldest);
  }
  parsedCache.set(fm.header, entry);
  return entry.error !== undefined
    ? { properties: {}, body: text, error: entry.error }
    : { properties: entry.properties, body: text.slice(fm.bodyStart) };
}

/** How a property value reads in the properties block. */
export function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.map(formatValue).join(', ') : '—';
  if (typeof value === 'string') return value || '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return '—';
  return JSON.stringify(value);
}
