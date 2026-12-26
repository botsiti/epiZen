import type { NoteNavMeta, VaultFile } from '../api';

const MAX_TITLE_CHARS = 160;
const MAX_EXCERPT_CHARS = 220;
const EXCERPT_ACCUM_LIMIT = 260;
const MAX_PROPS = 24;
const MAX_PROP_VALUE_CHARS = 120;
const MAX_PROP_LIST_ITEMS = 8;

const IMAGE_EXTENSIONS = new Set([
  'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp',
]);

const PERIODIC_MARKERS = new Set(['daily', 'weekly', 'monthly', 'quarterly', 'yearly']);

type FmValue = { kind: 'scalar'; value: string } | { kind: 'list'; items: string[] };

const TAG_CHAR_RE = /^[\p{L}\p{N}_/-]$/u;
const TAG_SEGMENT_CHAR_RE = /^[\p{L}\p{N}_-]$/u;
const WHITESPACE_CHAR_RE = /\s/;
const ASCII_DIGITS_RE = /^\d+$/;

function isTagChar(ch: string): boolean {
  return TAG_CHAR_RE.test(ch);
}

export function isValidNavTag(tag: string): boolean {
  if (!tag || ASCII_DIGITS_RE.test(tag)) return false;
  const segments = tag.split('/');
  for (const segment of segments) {
    if (!segment) return false;
    for (const ch of segment) {
      if (!TAG_SEGMENT_CHAR_RE.test(ch)) return false;
    }
  }
  return true;
}

function takeChars(value: string, maxChars: number): string {
  const chars = Array.from(value);
  return chars.length <= maxChars ? value : chars.slice(0, maxChars).join('');
}

function splitFrontmatter(source: string): { header: string; body: string } | undefined {
  const firstNl = source.startsWith('---\n') ? 3 : source.startsWith('---\r\n') ? 4 : -1;
  if (firstNl < 0) return undefined;

  let pos = firstNl + 1;
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos);
    const lineEnd = nl === -1 ? source.length : nl;
    const lineEndNoCr = lineEnd > pos && source.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    const line = source.slice(pos, lineEndNoCr);
    if (line.startsWith('---')) {
      let onlySpace = true;
      for (let i = 3; i < line.length; i += 1) {
        const c = line.charCodeAt(i);
        if (c !== 32 && c !== 9) { onlySpace = false; break; }
      }
      if (onlySpace) {
        const header = pos > firstNl + 1
          ? source.slice(firstNl + 1, source.charCodeAt(pos - 1) === 10 && pos >= 2 && source.charCodeAt(pos - 2) === 13 ? pos - 2 : pos - 1)
          : '';
        const bodyStart = lineEnd === source.length ? source.length : lineEnd + 1;
        return { header, body: source.slice(bodyStart) };
      }
    }
    if (nl === -1) break;
    pos = lineEnd + 1;
  }
  return undefined;
}

function parseYamlScalar(raw: string): { ok: true; value?: string } | { ok: false } {
  const s = raw.trim();
  if (!s) return { ok: true, value: undefined };
  if (s.startsWith('"')) {
    let out = '';
    let escaped = false;
    let closed = false;
    let i = 1;
    while (i < s.length) {
      const ch = s[i]!;
      i += 1;
      if (escaped) {
        out += ch === 'n' ? '\n' : ch === 't' ? '\t' : ch === 'r' ? '\r' : ch;
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        closed = true;
        const tail = s.slice(i).trim();
        if (tail && !tail.startsWith('#')) return { ok: false };
        break;
      } else {
        out += ch;
      }
    }
    if (!closed) return { ok: false };
    return { ok: true, value: out };
  }
  if (s.startsWith('\'')) {
    let out = '';
    let closed = false;
    let i = 1;
    while (i < s.length) {
      const ch = s[i]!;
      i += 1;
      if (ch === '\'') {
        if (s[i] === '\'') {
          out += '\'';
          i += 1;
        } else {
          closed = true;
          const tail = s.slice(i).trim();
          if (tail && !tail.startsWith('#')) return { ok: false };
          break;
        }
      } else {
        out += ch;
      }
    }
    if (!closed) return { ok: false };
    return { ok: true, value: out };
  }

  let cut = s.length;
  for (let i = 1; i < s.length; i += 1) {
    if (s.charCodeAt(i) === 35 && (s.charCodeAt(i - 1) === 32 || s.charCodeAt(i - 1) === 9)) {
      cut = i;
      break;
    }
  }
  const val = s.slice(0, cut).trim();
  if (!val || val.toLowerCase() === 'null' || val === '~') return { ok: true, value: undefined };
  return { ok: true, value: val };
}

function isValidFlowMap(trimmed: string): boolean {
  let quote: string | undefined;
  let escaped = false;
  let depth = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (quote === '"' && escaped) escaped = false;
      else if (quote === '"' && ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === '\'') {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        const tail = trimmed.slice(i + 1).trim();
        return !tail || tail.startsWith('#');
      }
    }
  }
  return false;
}

function findFlowListEnd(trimmed: string): number {
  let quote: string | undefined;
  let escaped = false;
  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (quote === '"' && escaped) escaped = false;
      else if (quote === '"' && ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === '\'') {
      quote = ch;
    } else if (ch === ']') {
      const tail = trimmed.slice(i + 1).trim();
      return !tail || tail.startsWith('#') ? i : -1;
    }
  }
  return -1;
}

function parseYamlFlowList(raw: string): string[] | undefined {
  const trimmed = raw.trim();
  const endIdx = findFlowListEnd(trimmed);
  if (endIdx < 0) return undefined;
  const inner = trimmed.slice(1, endIdx);
  const items: string[] = [];
  let cur = '';
  let quote: string | undefined;
  let escaped = false;

  for (const ch of inner) {
    if (quote) {
      if (quote === '"' && escaped) {
        cur += '\\' + ch;
        escaped = false;
        continue;
      }
      if (quote === '"' && ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === quote) quote = undefined;
      cur += ch;
    } else if (ch === '"' || ch === '\'') {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      const parsed = parseYamlScalar(cur.trim());
      if (!parsed.ok) return undefined;
      if (parsed.value !== undefined) items.push(parsed.value);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (quote) return undefined;
  if (cur.trim()) {
    const parsed = parseYamlScalar(cur.trim());
    if (!parsed.ok) return undefined;
    if (parsed.value !== undefined) items.push(parsed.value);
  }
  return items;
}

function parseFrontmatterEntries(header: string): [string, FmValue][] | undefined {
  const entries: [string, FmValue][] = [];
  const lines = header.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }
    if (line.startsWith(' ') || line.startsWith('\t')) {
      const last = entries.at(-1);
      if (last && trimmed.startsWith('-')) {
        const afterDash = trimmed.slice(1);
        if (!afterDash || afterDash.startsWith(' ') || afterDash.startsWith('\t')) {
          const parsed = parseYamlScalar(afterDash.trim());
          if (!parsed.ok) return undefined;
          if (last[1].kind === 'list') {
            if (parsed.value !== undefined) last[1].items.push(parsed.value);
          } else if (last[1].value === '') {
            last[1] = { kind: 'list', items: parsed.value !== undefined ? [parsed.value] : [] };
          }
        }
      }
      i += 1;
      continue;
    }

    if (trimmed.startsWith('-') || trimmed.startsWith('[') || trimmed.startsWith('{')) return undefined;
    const colon = line.indexOf(':');
    if (colon < 0) return undefined;
    const afterColon = line.slice(colon + 1);
    if (afterColon && !afterColon.startsWith(' ') && !afterColon.startsWith('\t')) return undefined;
    const key = line.slice(0, colon).trim();
    if (!key || /[[{}\]]/.test(key)) return undefined;
    const rest = afterColon.trim();

    if (!rest) {
      entries.push([key, { kind: 'scalar', value: '' }]);
      i += 1;
      continue;
    }
    if (rest === '|' || rest === '|-' || rest === '|+' || rest === '>' || rest === '>-' || rest === '>+') {
      const parts: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i]!;
        if (!nextLine.trim()) { i += 1; continue; }
        if (!nextLine.startsWith(' ') && !nextLine.startsWith('\t')) break;
        parts.push(nextLine.trim());
        i += 1;
      }
      entries.push([key, { kind: 'scalar', value: parts.join(' ') }]);
      continue;
    }
    if (rest.startsWith('[')) {
      const items = parseYamlFlowList(rest);
      if (!items) return undefined;
      entries.push([key, { kind: 'list', items }]);
      i += 1;
      continue;
    }
    if (rest.startsWith('{')) {
      if (!isValidFlowMap(rest)) return undefined;
      i += 1;
      continue;
    }
    const parsed = parseYamlScalar(rest);
    if (!parsed.ok) return undefined;
    entries.push([key, { kind: 'scalar', value: parsed.value ?? '' }]);
    i += 1;
  }

  return entries;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 1: case 3: case 5: case 7: case 8: case 10: case 12: return 31;
    case 4: case 6: case 9: case 11: return 30;
    case 2: return isLeapYear(year) ? 29 : 28;
    default: return 0;
  }
}

function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.trunc((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.trunc((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.trunc(yoe / 4) - Math.trunc(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

function parseFmDate(raw: string): { ms?: number; day: string } | undefined {
  const s = raw.trim();
  if (s.length < 10 || !/^\d{4}-\d{2}-\d{2}/.test(s)) return undefined;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(5, 7));
  const day = Number(s.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined;
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return undefined;
  }
  const dayStr = s.slice(0, 10);
  if (s.length === 10) return { day: dayStr };
  const sep = s[10];
  if (sep !== 'T' && sep !== 't' && sep !== ' ') return undefined;
  const rest = s.slice(11);
  if (rest.length < 5 || rest[2] !== ':') return undefined;
  if (!/^\d{2}:\d{2}/.test(rest)) return undefined;
  const hour = Number(rest.slice(0, 2));
  const minute = Number(rest.slice(3, 5));
  if (hour > 23 || minute > 59) return undefined;
  let cursor = 5;
  let second = 0;
  let millis = 0;
  if (rest[cursor] === ':') {
    const secStr = rest.slice(cursor + 1, cursor + 3);
    if (!/^\d{2}$/.test(secStr)) return undefined;
    second = Number(secStr);
    if (second > 59) return undefined;
    cursor += 3;
    if (rest[cursor] === '.') {
      cursor += 1;
      const fracStart = cursor;
      while (cursor < rest.length && rest.charCodeAt(cursor) >= 48 && rest.charCodeAt(cursor) <= 57) {
        cursor += 1;
      }
      if (cursor === fracStart) return undefined;
      const frac = rest.slice(fracStart, cursor);
      let m = 0;
      for (let idx = 0; idx < 3; idx += 1) {
        m *= 10;
        if (idx < frac.length) m += frac.charCodeAt(idx) - 48;
      }
      millis = m;
    }
  }
  const tz = rest.slice(cursor);
  if (!tz) return { day: dayStr };
  let offsetMinutes = 0;
  if (tz !== 'Z' && tz !== 'z') {
    const sign = tz[0] === '+' ? 1 : tz[0] === '-' ? -1 : 0;
    if (!sign) return undefined;
    const digits = tz.slice(1);
    let oh: number;
    let om: number;
    if (/^\d{2}:\d{2}$/.test(digits)) {
      oh = Number(digits.slice(0, 2));
      om = Number(digits.slice(3, 5));
    } else if (/^\d{4}$/.test(digits)) {
      oh = Number(digits.slice(0, 2));
      om = Number(digits.slice(2, 4));
    } else {
      return undefined;
    }
    if (oh > 23 || om > 59) return undefined;
    offsetMinutes = sign * (oh * 60 + om);
  }

  const days = daysFromCivil(year, month, day);
  const secs = days * 86_400 + hour * 3_600 + minute * 60 + second - offsetMinutes * 60;
  return { ms: secs * 1_000 + millis, day: dayStr };
}

function isExternalUrl(value: string): boolean {
  const lower = value.trimStart().toLowerCase();
  return lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('data:');
}

function hasImageExtension(target: string): boolean {
  const clean = target.split(/[?#]/)[0]!.trim();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(clean.slice(dot + 1).toLowerCase());
}

function normalizeCoverTarget(raw: string, requireImageExt: boolean): string | undefined {
  let s = raw.trim();
  if (s.startsWith('![[') && s.endsWith(']]')) s = s.slice(3, -2);
  else if (s.startsWith('[[') && s.endsWith(']]')) s = s.slice(2, -2);
  const pipe = s.indexOf('|');
  if (pipe >= 0) s = s.slice(0, pipe);
  const hash = s.indexOf('#');
  if (hash >= 0) s = s.slice(0, hash);
  const clean = s.trim();
  if (!clean || isExternalUrl(clean)) return undefined;
  if (requireImageExt && !hasImageExtension(clean)) return undefined;
  return clean;
}

function openFence(line: string): { char: string; len: number } | undefined {
  const trimmed = line.replace(/^[ \t]+/, '');
  const first = trimmed[0];
  if (first !== '`' && first !== '~') return undefined;
  let count = 0;
  while (count < trimmed.length && trimmed[count] === first) count += 1;
  if (count < 3) return undefined;
  if (first === '`' && trimmed.slice(count).includes('`')) return undefined;
  return { char: first, len: count };
}

function isClosingFence(line: string, fChar: string, fLen: number): boolean {
  const trimmed = line.replace(/^[ \t]+/, '');
  let count = 0;
  while (count < trimmed.length && trimmed[count] === fChar) count += 1;
  if (count < fLen) return false;
  for (let i = count; i < trimmed.length; i += 1) {
    const c = trimmed.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

function hasClosingBackticks(line: string, start: number, ticks: number): boolean {
  let j = start;
  while (j < line.length) {
    if (line[j] === '`') {
      let run = 0;
      while (j + run < line.length && line[j + run] === '`') run += 1;
      if (run === ticks) return true;
      j += run;
    } else {
      j += 1;
    }
  }
  return false;
}

function stripCommentsLine(
  line: string,
  state: { inHtml: boolean; inObs: boolean },
): string {
  if (!state.inHtml && !state.inObs && !line.includes('<!--') && !line.includes('%%')) {
    return line;
  }
  let out = '';
  let i = 0;
  let inCode = 0;
  while (i < line.length) {
    if (state.inHtml) {
      if (line.startsWith('-->', i)) {
        state.inHtml = false;
        i += 3;
      } else {
        i += 1;
      }
      continue;
    }
    if (state.inObs) {
      if (line.startsWith('%%', i)) {
        state.inObs = false;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      if (inCode === 0) {
        if (hasClosingBackticks(line, i + ticks, ticks)) inCode = ticks;
      } else if (inCode === ticks) {
        inCode = 0;
      }
      out += line.slice(i, i + ticks);
      i += ticks;
      continue;
    }
    if (inCode > 0) {
      out += line[i]!;
      i += 1;
      continue;
    }
    if (line.startsWith('<!--', i)) {
      state.inHtml = true;
      out += ' ';
      i += 4;
      continue;
    }
    if (line.startsWith('%%', i)) {
      state.inObs = true;
      out += ' ';
      i += 2;
      continue;
    }
    out += line[i]!;
    i += 1;
  }
  return out;
}

function parseTaskLine(line: string): boolean | undefined {
  const rest = line.replace(/^[ \t]+/, '');
  let afterMarker: string | undefined;
  if (rest.startsWith('-') || rest.startsWith('*') || rest.startsWith('+')) {
    afterMarker = rest.slice(1);
  } else {
    let digits = 0;
    while (digits < rest.length && rest.charCodeAt(digits) >= 48 && rest.charCodeAt(digits) <= 57) {
      digits += 1;
    }
    if (digits === 0) return undefined;
    const sep = rest[digits];
    if (sep !== '.' && sep !== ')') return undefined;
    afterMarker = rest.slice(digits + 1);
  }
  if (!afterMarker.startsWith(' ') && !afterMarker.startsWith('\t')) return undefined;
  const afterSpace = afterMarker.replace(/^[ \t]+/, '');
  if (afterSpace.length < 3 || afterSpace[0] !== '[' || afterSpace[2] !== ']') return undefined;
  const mid = afterSpace[1];
  let open: boolean;
  if (mid === ' ') open = true;
  else if (mid === 'x' || mid === 'X') open = false;
  else return undefined;
  if (afterSpace.length > 3 && afterSpace[3] !== ' ' && afterSpace[3] !== '\t') return undefined;
  return open;
}

function findFirstImageEmbed(line: string): string | undefined {
  let i = 0;
  let inCode = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      if (inCode === 0) inCode = ticks;
      else if (inCode === ticks) inCode = 0;
      i += ticks;
      continue;
    }
    if (inCode > 0) { i += 1; continue; }
    if (line.startsWith('![[', i)) {
      const end = line.indexOf(']]', i + 3);
      if (end >= 0) {
        const cover = normalizeCoverTarget(line.slice(i + 3, end), true);
        if (cover) return cover;
        i = end + 2;
        continue;
      }
    }
    if (line.startsWith('![', i) && !line.startsWith('![[', i)) {
      const altEnd = line.indexOf('](', i + 2);
      if (altEnd >= 0) {
        const destStart = altEnd + 2;
        const parenEnd = line.indexOf(')', destStart);
        if (parenEnd >= 0) {
          const rawDest = line.slice(destStart, parenEnd).trim();
          const unwrapped = rawDest.startsWith('<') && rawDest.endsWith('>')
            ? rawDest.slice(1, -1)
            : rawDest.split(/\s+/)[0] ?? '';
          const target = unwrapped.split(/[?#]/)[0]!.trim();
          if (target && !isExternalUrl(target) && hasImageExtension(target)) {
            return target;
          }
          i = parenEnd + 1;
          continue;
        }
      }
    }
    i += 1;
  }
  return undefined;
}

function isTagBoundary(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return WHITESPACE_CHAR_RE.test(ch) || '([>{,;:'.includes(ch);
}

function matchUrlLength(line: string, start: number): number {
  let j = start;
  while (j < line.length) {
    const c = line.charCodeAt(j);
    const ok = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46;
    if (!ok) break;
    j += 1;
  }
  if (j === start || !line.startsWith('://', j)) return 0;
  let end = j + 3;
  while (end < line.length) {
    const ch = line[end]!;
    if (WHITESPACE_CHAR_RE.test(ch) || ')]>"\''.includes(ch)) break;
    end += 1;
  }
  return end - start;
}

function extractInlineTags(line: string, tags: string[], seen: Set<string>): void {
  let i = 0;
  let inCode = 0;
  let prev: string | undefined;

  while (i < line.length) {
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      if (inCode === 0) inCode = ticks;
      else if (inCode === ticks) inCode = 0;
      i += ticks;
      prev = '`';
      continue;
    }
    if (inCode > 0) {
      const cp = line.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      i += ch.length;
      prev = ch;
      continue;
    }
    if (line.startsWith('[[', i) && prev !== '\\') {
      const end = line.indexOf(']]', i + 2);
      if (end >= 0) {
        i = end + 2;
        prev = ']';
        continue;
      }
    }
    if (line.startsWith('](', i)) {
      const end = line.indexOf(')', i + 2);
      if (end >= 0) {
        i = end + 1;
        prev = ')';
        continue;
      }
    }
    const c0 = line.charCodeAt(i);
    if ((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122)) {
      const urlLen = matchUrlLength(line, i);
      if (urlLen > 0) {
        i += urlLen;
        prev = line[i - 1];
        continue;
      }
    }
    if (line[i] === '#' && prev !== '\\' && isTagBoundary(prev)) {
      const start = i + 1;
      let end = start;
      while (end < line.length) {
        const cp = line.codePointAt(end)!;
        const ch = String.fromCodePoint(cp);
        if (isTagChar(ch)) end += ch.length;
        else break;
      }
      if (end > start) {
        const candidate = line.slice(start, end);
        if (isValidNavTag(candidate) && !seen.has(candidate)) {
          seen.add(candidate);
          tags.push(candidate);
        }
        prev = candidate.at(-1);
        i = end;
        continue;
      }
    }
    const cp = line.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    i += ch.length;
    prev = ch;
  }
}

function isHorizontalRule(line: string): boolean {
  const t = line.trim();
  if (t.length < 3) return false;
  let marker: string | undefined;
  let count = 0;
  for (const ch of t) {
    if (ch === ' ' || ch === '\t') continue;
    if (ch === '-' || ch === '*' || ch === '_') {
      if (marker && marker !== ch) return false;
      marker = ch;
      count += 1;
    } else {
      return false;
    }
  }
  return count >= 3;
}

function targetStem(target: string): string {
  const noHash = target.split('#')[0]!.trim();
  const slash = noHash.lastIndexOf('/');
  const base = (slash >= 0 ? noHash.slice(slash + 1) : noHash).trim();
  return base.length >= 3 && base.slice(-3).toLowerCase() === '.md' ? base.slice(0, -3) : base;
}

function wikilinkLabel(inner: string): string {
  const pipe = inner.indexOf('|');
  if (pipe >= 0) {
    const alias = inner.slice(pipe + 1).trim();
    if (alias) return alias;
    return targetStem(inner.slice(0, pipe));
  }
  return targetStem(inner);
}

function collapseWs(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function stripLineForExcerpt(line: string): string {
  let s = line.trim();
  while (s.startsWith('>')) {
    s = s.slice(1).replace(/^[ \t]+/, '');
    if (s.startsWith('[!')) {
      const end = s.indexOf(']');
      if (end >= 0) {
        let rest = s.slice(end + 1);
        if (rest.startsWith('+') || rest.startsWith('-')) rest = rest.slice(1);
        s = rest.replace(/^[ \t]+/, '');
      }
    }
  }
  let hashes = 0;
  while (hashes < s.length && s[hashes] === '#') hashes += 1;
  if (hashes >= 1 && hashes <= 6 && (s[hashes] === ' ' || s[hashes] === '\t')) {
    s = s.slice(hashes).replace(/^[ \t]+/, '');
  }
  if ((s.startsWith('-') || s.startsWith('*') || s.startsWith('+')) && (s[1] === ' ' || s[1] === '\t')) {
    s = s.slice(1).replace(/^[ \t]+/, '');
  } else {
    let digits = 0;
    while (digits < s.length && s.charCodeAt(digits) >= 48 && s.charCodeAt(digits) <= 57) digits += 1;
    if (digits > 0 && (s[digits] === '.' || s[digits] === ')') && (s[digits + 1] === ' ' || s[digits + 1] === '\t')) {
      s = s.slice(digits + 1).replace(/^[ \t]+/, '');
    }
  }
  if (s.length >= 3 && s[0] === '[' && (s[1] === ' ' || s[1] === 'x' || s[1] === 'X') && s[2] === ']') {
    const afterBox = s.slice(3);
    if (!afterBox || afterBox[0] === ' ' || afterBox[0] === '\t') {
      s = afterBox.replace(/^[ \t]+/, '');
    }
  }

  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('![[', i)) {
      const end = s.indexOf(']]', i + 3);
      if (end >= 0) { out += ' '; i = end + 2; continue; }
    }
    if (s.startsWith('![', i)) {
      const altEnd = s.indexOf('](', i + 2);
      if (altEnd >= 0) {
        const destEnd = s.indexOf(')', altEnd + 2);
        if (destEnd >= 0) { out += ' '; i = destEnd + 1; continue; }
      }
    }
    if (s.startsWith('[[', i)) {
      const end = s.indexOf(']]', i + 2);
      if (end >= 0) { out += wikilinkLabel(s.slice(i + 2, end)); i = end + 2; continue; }
    }
    if (s[i] === '[') {
      const close = s.indexOf(']', i + 1);
      if (close >= 0) {
        const inner = s.slice(i + 1, close);
        const dc = inner.indexOf('::');
        if (dc > 0 && /^[A-Za-z0-9_-]+$/.test(inner.slice(0, dc))) {
          out += ' ';
          i = close + 1;
          continue;
        }
      }
      const labelEnd = s.indexOf('](', i + 1);
      if (labelEnd >= 0) {
        const label = s.slice(i + 1, labelEnd);
        if (!label.includes('[')) {
          const urlEnd = s.indexOf(')', labelEnd + 2);
          if (urlEnd >= 0) {
            out += label;
            i = urlEnd + 1;
            continue;
          }
        }
      }
    }
    if (s.startsWith('__', i) || s.startsWith('==', i)) {
      i += 2;
      continue;
    }
    const ch = s[i]!;
    if (ch === '*' || ch === '~' || ch === '`') {
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return collapseWs(out);
}

function truncateExcerpt(raw: string): string {
  const clean = collapseWs(raw);
  const chars = Array.from(clean);
  if (chars.length <= MAX_EXCERPT_CHARS) return clean;
  const limit = MAX_EXCERPT_CHARS - 1;
  let cutChars = chars.slice(0, limit);
  const lastSpace = cutChars.lastIndexOf(' ');
  if (lastSpace > 132) cutChars = cutChars.slice(0, lastSpace);
  while (cutChars.length > 0) {
    const last = cutChars.at(-1)!;
    if (WHITESPACE_CHAR_RE.test(last) || ',;:.—-'.includes(last)) cutChars.pop();
    else break;
  }
  return `${cutChars.join('')}…`;
}

/**
 * Pure TypeScript mirror of Rust `vault_index::extract_note_nav_meta` for O(Δ) live updates
 * on `noteSaved` / `create` / `rename` / `delete` and fallback when bootstrap has no Rust index.
 */
export function extractNoteNavMeta(
  path: string,
  text: string,
  file?: Pick<VaultFile, 'modified' | 'size'>,
): NoteNavMeta {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const split = splitFrontmatter(source);
  let fmEntries: [string, FmValue][] = [];
  let body = source;
  if (split) {
    const parsed = parseFrontmatterEntries(split.header);
    if (parsed) {
      fmEntries = parsed;
      body = split.body;
    }
  }

  let title: string | undefined;
  let isPeriodic = false;
  const tags: string[] = [];
  const seenTags = new Set<string>();
  const props: [string, string][] = [];
  let rawCover: string | undefined;

  const pushTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '');
    if (isValidNavTag(clean) && !seenTags.has(clean)) {
      seenTags.add(clean);
      tags.push(clean);
    }
  };

  for (const [key, value] of fmEntries) {
    const lower = key.toLowerCase();
    if (lower === 'title' && title === undefined && value.kind === 'scalar') {
      const trimmed = value.value.trim();
      if (trimmed) title = takeChars(trimmed, MAX_TITLE_CHARS);
    }
    if (lower === 'period') {
      const nonEmpty = value.kind === 'scalar' ? Boolean(value.value.trim()) : value.items.some((s) => s.trim());
      if (nonEmpty) isPeriodic = true;
    }
    if (lower === 'tags' || lower === 'tag' || lower === 'cssclasses' || lower === 'cssclass') {
      const tokens = value.kind === 'scalar'
        ? value.value.split(/[\s,]+/).filter(Boolean)
        : value.items;
      for (const tok of tokens) {
        const norm = tok.trim().replace(/^#+/, '').toLowerCase();
        if (PERIODIC_MARKERS.has(norm)) isPeriodic = true;
      }
    }
    if (lower === 'tags' || lower === 'tag') {
      if (value.kind === 'scalar') {
        for (const part of value.value.split(/[\s,]+/)) {
          if (part) pushTag(part);
        }
      } else {
        for (const item of value.items) pushTag(item);
      }
    }
    if (props.length < MAX_PROPS && lower !== 'tags' && lower !== 'tag') {
      let formatted: string | undefined;
      if (value.kind === 'scalar') {
        const trimmed = value.value.trim();
        if (trimmed) formatted = takeChars(trimmed, MAX_PROP_VALUE_CHARS);
      } else {
        const clean = value.items.map((s) => s.trim()).filter(Boolean).slice(0, MAX_PROP_LIST_ITEMS);
        if (clean.length) formatted = takeChars(clean.join(', '), MAX_PROP_VALUE_CHARS);
      }
      if (formatted !== undefined) props.push([key, formatted]);
    }
  }

  const fmTagCount = Math.min(tags.length, 0xffff);

  for (const coverKey of ['cover', 'image', 'thumbnail', 'thumb', 'banner']) {
    const found = fmEntries.find(([k]) => k.toLowerCase() === coverKey);
    if (found && found[1].kind === 'scalar') {
      const clean = normalizeCoverTarget(found[1].value, false);
      if (clean) { rawCover = clean; break; }
    }
  }

  let fmCreatedMs: number | undefined;
  let fmCreatedDay: string | undefined;
  const dateKeys = isPeriodic
    ? ['createdat', 'created_at', 'created', 'addedat']
    : ['createdat', 'created_at', 'created', 'addedat', 'date'];
  for (const candidateKey of dateKeys) {
    const found = fmEntries.find(([k]) => k.toLowerCase() === candidateKey);
    if (found && found[1].kind === 'scalar') {
      const parsed = parseFmDate(found[1].value);
      if (parsed) {
        fmCreatedMs = parsed.ms;
        fmCreatedDay = parsed.day;
        break;
      }
    }
  }

  let fence: { char: string; len: number } | undefined;
  let inMath = false;
  const commentState = { inHtml: false, inObs: false };
  let tasksTotal = 0;
  let tasksOpen = 0;
  let excerptBuf = '';
  let excerptChars = 0;

  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (fence) {
      if (isClosingFence(line, fence.char, fence.len)) fence = undefined;
      continue;
    }
    if (inMath) {
      if (line.trim().endsWith('$$')) inMath = false;
      continue;
    }
    const opened = openFence(line);
    if (opened) { fence = opened; continue; }

    const trimmedRaw = line.trim();
    if (trimmedRaw.startsWith('$$')) {
      if (!trimmedRaw.slice(2).includes('$$')) inMath = true;
      continue;
    }

    const cleanLine = stripCommentsLine(line, commentState);
    if (!cleanLine.trim()) continue;

    const taskState = parseTaskLine(cleanLine);
    if (taskState !== undefined) {
      tasksTotal = Math.min(0xffff, tasksTotal + 1);
      if (taskState) tasksOpen = Math.min(0xffff, tasksOpen + 1);
    }

    if (rawCover === undefined) {
      rawCover = findFirstImageEmbed(cleanLine);
    }

    if (cleanLine.includes('#')) {
      extractInlineTags(cleanLine, tags, seenTags);
    }

    if (excerptChars < EXCERPT_ACCUM_LIMIT && !isHorizontalRule(cleanLine)) {
      const piece = stripLineForExcerpt(cleanLine);
      if (piece) {
        if (excerptBuf) {
          excerptBuf += ' ';
          excerptChars += 1;
        }
        excerptChars += Array.from(piece).length;
        excerptBuf += piece;
      }
    }
  }

  const excerpt = truncateExcerpt(excerptBuf);
  const modified = file?.modified ?? 0;
  const size = file?.size ?? new TextEncoder().encode(text).length;

  return {
    path,
    modified,
    size,
    ...(title !== undefined ? { title } : {}),
    ...(fmCreatedMs !== undefined ? { fmCreatedMs } : {}),
    ...(fmCreatedDay !== undefined ? { fmCreatedDay } : {}),
    excerpt,
    ...(rawCover !== undefined ? { rawCover } : {}),
    tags,
    fmTagCount,
    props,
    tasksTotal,
    tasksOpen,
  };
}

/** Normalizes a deserialized IPC `NoteNavMeta` payload so defaulted fields are always populated. */
export function normalizeNavMeta(raw: Partial<NoteNavMeta> & { path: string }): NoteNavMeta {
  return {
    path: raw.path,
    modified: raw.modified ?? 0,
    size: raw.size ?? 0,
    ...(raw.title !== undefined ? { title: raw.title } : {}),
    ...(raw.fmCreatedMs !== undefined ? { fmCreatedMs: raw.fmCreatedMs } : {}),
    ...(raw.fmCreatedDay !== undefined ? { fmCreatedDay: raw.fmCreatedDay } : {}),
    excerpt: raw.excerpt ?? '',
    ...(raw.rawCover !== undefined ? { rawCover: raw.rawCover } : {}),
    tags: raw.tags ?? [],
    fmTagCount: raw.fmTagCount ?? 0,
    props: raw.props ?? [],
    tasksTotal: raw.tasksTotal ?? 0,
    tasksOpen: raw.tasksOpen ?? 0,
  };
}

/**
 * Incremental O(Δ) `NoteNavMeta` index factory.
 * Preserves existing Rust-bootstrapped or previously extracted entries when their text/file stamps
 * have not changed, recomputing only added or edited notes on `noteSaved` / `create` / `rename` / `delete`.
 */
export function createNavMetaIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevSeed: ReadonlyMap<string, NoteNavMeta> | undefined;
  const textCache = new Map<string, { text: string; modified: number; size: number; meta: NoteNavMeta }>();
  let result = new Map<string, NoteNavMeta>();

  return function read(
    files: readonly VaultFile[],
    texts: ReadonlyMap<string, string>,
    seed?: ReadonlyMap<string, NoteNavMeta>,
  ): ReadonlyMap<string, NoteNavMeta> {
    if (files === prevFiles && texts === prevTexts && seed === prevSeed) return result;
    const next = new Map<string, NoteNavMeta>();
    const activePaths = new Set<string>();
    let changed = false;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i]!;
      if (file.kind !== 'note') continue;
      activePaths.add(file.path);
      const text = texts.get(file.path);
      const modified = file.modified ?? 0;
      const size = file.size ?? 0;

      if (text !== undefined) {
        const cached = textCache.get(file.path);
        if (cached && cached.text === text && cached.modified === modified && cached.size === size) {
          next.set(file.path, cached.meta);
          if (result.get(file.path) !== cached.meta) changed = true;
          continue;
        }
        // If Rust already extracted exact (modified, size) for this untouched note, reuse it without parsing in JS!
        const seeded = seed?.get(file.path);
        if (
          !cached
          && seeded
          && modified > 0
          && seeded.modified === modified
          && seeded.size === size
        ) {
          textCache.set(file.path, { text, modified, size, meta: seeded });
          next.set(file.path, seeded);
          if (result.get(file.path) !== seeded) changed = true;
          continue;
        }
        const computed = extractNoteNavMeta(file.path, text, file);
        textCache.set(file.path, { text, modified, size, meta: computed });
        next.set(file.path, computed);
        changed = true;
      } else {
        const seeded = seed?.get(file.path) ?? result.get(file.path);
        if (seeded) {
          next.set(file.path, seeded);
          if (result.get(file.path) !== seeded) changed = true;
        } else {
          const stub: NoteNavMeta = {
            path: file.path,
            modified,
            size,
            excerpt: '',
            tags: [],
            fmTagCount: 0,
            props: [],
            tasksTotal: 0,
            tasksOpen: 0,
          };
          next.set(file.path, stub);
          changed = true;
        }
      }
    }

    for (const cachedPath of textCache.keys()) {
      if (!activePaths.has(cachedPath)) {
        textCache.delete(cachedPath);
        changed = true;
      }
    }
    if (next.size !== result.size) changed = true;

    prevFiles = files;
    prevTexts = texts;
    prevSeed = seed;
    if (changed) result = next;
    return result;
  };
}
