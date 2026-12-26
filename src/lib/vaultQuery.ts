import type { Properties } from './frontmatter';

export interface SearchData {
  text: string;
  markdown: string;
  tags: string[];
  properties: Properties;
}

export interface SearchFile { id: string; title: string; path?: string; relativePath?: string; search?: SearchData }
interface Context {
  file: SearchFile;
  value?: string;
  caseSensitive?: boolean;
  field?: 'tag' | 'property' | 'key';
  nullValue?: boolean;
  filenameOnly?: boolean;
  target?: 'path' | 'file';
  base?: number;
  capture?: (source: string, offset: number, length: number, target?: 'path' | 'file', base?: number) => void;
}
type Predicate = (context: Context) => boolean;
type Token = { kind: 'word' | 'quote' | 'regex' | 'operator' | 'property' | 'not' | '(' | ')' | 'or' | 'and'; value: string };
const operators = /^(file|path|content|tag|line|block|section|task|task-done|task-todo|match-case|ignore-case):/i;
const fail = (): never => { throw new SyntaxError('Incomplete search expression'); };

/** Find the end of a literal, keeping escapes and regexp character classes together. */
function literalEnd(source: string, start: number, delimiter: string): number {
  let inClass = false;
  for (let i = start + 1; i < source.length; i++) {
    const char = source[i];
    if (char === '\\') { i++; continue; }
    if (delimiter === '/' && char === '[') inClass = true;
    if (delimiter === '/' && char === ']') inClass = false;
    if (!inClass && char === delimiter) return i;
  }
  return -1;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(' || ch === ')' || ch === '-') {
      tokens.push({ kind: ch === '-' ? 'not' : ch, value: ch }); i++; continue;
    }
    const operator = source.slice(i).match(operators);
    if (operator) { tokens.push({ kind: 'operator', value: operator[1]!.toLowerCase() }); i += operator[0].length; continue; }
    if (ch === '"' || ch === '/') {
      const end = literalEnd(source, i, ch);
      if (ch === '"' && end < 0) fail();
      if (end > i && (ch === '"' || !source[end + 1] || /[\s)]/.test(source[end + 1]!))) {
        const raw = source.slice(i + 1, end);
        tokens.push({ kind: ch === '/' ? 'regex' : 'quote', value: ch === '/' ? raw : raw.replace(/\\(["\\])/g, '$1') });
        i = end + 1; continue;
      }
    }
    if (ch === '[') {
      const start = ++i;
      while (i < source.length && source[i] !== ']') {
        const delimiter = source[i]!;
        if (delimiter === '"' || delimiter === '/' && (i === start || /[\s:(]/.test(source[i - 1]!))) {
          const end = literalEnd(source, i, delimiter);
          if (end >= 0) { i = end + 1; continue; }
        }
        i++;
      }
      if (i === source.length) fail();
      tokens.push({ kind: 'property', value: source.slice(start, i++) }); continue;
    }
    const start = i++;
    while (i < source.length && !/[\s()]/.test(source[i]!)) i++;
    const value = source.slice(start, i);
    tokens.push({ kind: value === 'OR' ? 'or' : value === 'AND' ? 'and' : 'word', value });
  }
  return tokens;
}

const foldedText = new WeakMap<SearchData, string>();

function foldSearchText(source: string): string {
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) >= 0x80) return source.normalize('NFC').toLowerCase();
  }
  return source.toLowerCase();
}

function term(token: Token): Predicate {
  const regex = token.kind === 'regex' ? [new RegExp(token.value, 'i'), new RegExp(token.value)] : undefined;
  const folded = foldSearchText(token.value);
  const compare = token.kind === 'word' && /^(<=|>=|<|>|=)(.+)$/.exec(token.value);
  return (context) => {
    const test = (source: string, capture = false) => {
      if (regex) {
        const match = regex[context.caseSensitive ? 1 : 0]!.exec(source);
        if (match && capture) context.capture?.(source, match.index, match[0].length, context.target, context.base);
        return !!match;
      }
      const data = context.file.search;
      let haystack = source;
      const exact = token.kind === 'quote' || context.caseSensitive;
      if (!exact) {
        if (data && source === data.text) {
          const cached = foldedText.get(data);
          haystack = cached ?? foldSearchText(source);
          if (cached === undefined) foldedText.set(data, haystack);
        } else haystack = foldSearchText(source);
      }
      const needle = exact ? token.value : folded;
      if (context.field === 'tag') {
        const tag = needle.startsWith('#') ? needle : '#' + needle;
        if (haystack !== tag && !haystack.startsWith(tag + '/')) return false;
        if (capture) context.capture?.(source.slice(1), 0, tag.length - 1);
        return true;
      }
      if (context.field === 'key') return haystack === needle;
      if (context.field === 'property') {
        if (token.kind === 'word' && token.value === 'null') return context.nullValue === true;
        if (compare) {
          const operand = compare[2]!, numeric = operand.trim() !== '' && Number.isFinite(Number(operand));
          if (numeric && (!source.trim() || !Number.isFinite(Number(source)))) return false;
          const a = numeric ? Number(source) : source, b = numeric ? Number(operand) : operand;
          switch (compare[1]) { case '>': return a > b; case '>=': return a >= b; case '<': return a < b; case '<=': return a <= b; default: return a === b; }
        }
      }
      const offset = haystack.indexOf(needle);
      if (offset >= 0 && capture && context.capture && needle) {
        let at = offset;
        for (let n = 0; at >= 0 && n < 32; n++) {
          context.capture(source, at, needle.length, context.target, context.base);
          at = haystack.indexOf(needle, at + needle.length);
        }
      }
      return offset >= 0;
    };
    if (context.value !== undefined) return test(context.value, true);
    if (context.filenameOnly) return test(context.file.title, true);
    return test(context.file.relativePath ?? context.file.path ?? context.file.id) || test(context.file.title) || !!context.file.search && test(context.file.search.text, true);
  };
}

interface Part { text: string; start: number }
interface MarkdownParts { blocks: Part[]; sections: Part[]; tasks: (Part & { done: boolean })[] }
const parsedMarkdown = new WeakMap<SearchData, MarkdownParts>();

const ATX_HEADING_RE = /^[ ]{0,3}#{1,6}(?:[ \t]+|$)/;
const SETEXT_UNDERLINE_RE = /^[ ]{0,3}(?:=+|-+)[ \t]*$/;
const TABLE_SEP_RE = /^[ ]{0,3}\|?[\t :]*-{1,}[\t :]*(?:\|[\t :]*-{1,}[\t :]*)*\|?[ \t]*$/;
const LIST_ITEM_RE = /^([ \t]*(?:>[ \t]*)*)(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const THEMATIC_BREAK_RE = /^[ ]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** Zero-dependency structural Markdown block/section/task scanner. Cached per immutable note snapshot. */
function markdownParts(data: SearchData): MarkdownParts {
  const cached = parsedMarkdown.get(data);
  if (cached) return cached;
  const parts: MarkdownParts = { blocks: [], sections: [], tasks: [] };
  const { markdown } = data;
  // Link indexing masks markup without changing its length, and trims frontmatter.
  const offset = data.text.length - markdown.length;
  const len = markdown.length;

  interface LineInfo { start: number; end: number; raw: string }
  const lines: LineInfo[] = [];
  let pos = 0;
  while (pos < len) {
    const nl = markdown.indexOf('\n', pos);
    const lineEnd = nl < 0 ? len : nl;
    const end = lineEnd > pos && markdown.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    lines.push({ start: pos, end, raw: markdown.slice(pos, end) });
    if (nl < 0) break;
    pos = nl + 1;
  }

  let sectionStart = 0;
  let fenceChar = '';
  let fenceLen = 0;
  let i = 0;

  const pushSectionBreak = (at: number) => {
    if (at > sectionStart) {
      parts.sections.push({ text: markdown.slice(sectionStart, at), start: offset + sectionStart });
      sectionStart = at;
    }
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const raw = line.raw;
    const trimmed = raw.trim();

    if (fenceChar) {
      const m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(raw);
      if (m && m[1]![0] === fenceChar && m[1]!.length >= fenceLen) {
        fenceChar = '';
        fenceLen = 0;
      }
      i += 1;
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fenceOpen = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fenceOpen && !(fenceOpen[1]![0] === '`' && fenceOpen[2]!.includes('`'))) {
      fenceChar = fenceOpen[1]![0]!;
      fenceLen = fenceOpen[1]!.length;
      i += 1;
      continue;
    }

    // ATX heading
    if (ATX_HEADING_RE.test(raw)) {
      pushSectionBreak(line.start);
      parts.blocks.push({ text: raw, start: offset + line.start });
      i += 1;
      continue;
    }

    // GFM table (header line containing `|` followed by separator row)
    if (raw.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]!.raw)) {
      parts.blocks.push({ text: raw, start: offset + line.start });
      i += 2;
      while (i < lines.length && lines[i]!.raw.trim() && lines[i]!.raw.includes('|')) {
        const row = lines[i]!;
        parts.blocks.push({ text: row.raw, start: offset + row.start });
        i += 1;
      }
      continue;
    }

    // List item (and GFM task item)
    const listMatch = LIST_ITEM_RE.exec(raw);
    if (listMatch) {
      const itemStart = line.start + listMatch[0].length;
      let itemEnd = line.end;
      const isTask = /^\[[ xX]\](?:[ \t]|$)/.test(raw.slice(listMatch[0].length));
      const done = isTask && (raw[listMatch[0].length + 1] === 'x' || raw[listMatch[0].length + 1] === 'X');
      i += 1;
      while (i < lines.length) {
        const nextRaw = lines[i]!.raw;
        if (!nextRaw.trim()) break;
        if (ATX_HEADING_RE.test(nextRaw) || LIST_ITEM_RE.test(nextRaw) || THEMATIC_BREAK_RE.test(nextRaw)) break;
        const f = /^[ ]{0,3}(`{3,}|~{3,})/.exec(nextRaw);
        if (f) break;
        itemEnd = lines[i]!.end;
        i += 1;
      }
      const blockText = markdown.slice(itemStart, itemEnd);
      parts.blocks.push({ text: blockText, start: offset + itemStart });
      if (isTask) {
        parts.tasks.push({ done, text: blockText.slice(3), start: offset + itemStart + 3 });
      }
      continue;
    }

    if (THEMATIC_BREAK_RE.test(raw)) {
      i += 1;
      continue;
    }

    // Paragraph (or Setext heading if followed by `===` / `---`)
    const paraStart = line.start;
    let paraEnd = line.end;
    let isSetext = false;
    i += 1;
    while (i < lines.length) {
      const nextRaw = lines[i]!.raw;
      if (!nextRaw.trim()) break;
      if (SETEXT_UNDERLINE_RE.test(nextRaw)) {
        paraEnd = lines[i]!.end;
        isSetext = true;
        i += 1;
        break;
      }
      if (ATX_HEADING_RE.test(nextRaw) || LIST_ITEM_RE.test(nextRaw) || THEMATIC_BREAK_RE.test(nextRaw)) break;
      const f = /^[ ]{0,3}(`{3,}|~{3,})/.exec(nextRaw);
      if (f) break;
      paraEnd = lines[i]!.end;
      i += 1;
    }
    if (isSetext) pushSectionBreak(paraStart);
    parts.blocks.push({ text: markdown.slice(paraStart, paraEnd), start: offset + paraStart });
  }

  parts.sections.push({ text: markdown.slice(sectionStart), start: offset + sectionStart });
  parsedMarkdown.set(data, parts);
  return parts;
}

function scope(name: string, child: Predicate): Predicate {
  return (context) => {
    const { file } = context, data = file.search;
    const match = (value: string, base?: number) => child({ ...context, value, field: undefined, target: undefined, base });
    const path = file.path ?? file.id;
    switch (name) {
      case 'match-case': case 'ignore-case': return child({ ...context, caseSensitive: name === 'match-case' });
      case 'file': return child({ ...context, target: 'file', value: path.slice(path.lastIndexOf('/') + 1) });
      case 'path': return child({ ...context, target: 'path', value: path });
      case 'content': return !!data && match(data.text, 0);
      case 'tag': return data?.tags.some((tag) => child({ ...context, value: '#' + tag, target: undefined, field: 'tag' })) ?? false;
      case 'line': {
        if (!data) return false;
        let start = 0, hits = 0;
        for (const line of data.text.split('\n')) {
          if (match(line.replace(/\r$/, ''), start) && (!context.capture || ++hits >= 32)) return true;
          start += line.length + 1;
        }
        return hits > 0;
      }
      case 'section': return !!data && markdownParts(data).sections.some((part) => match(part.text, part.start));
      case 'block': return !!data && markdownParts(data).blocks.some((part) => match(part.text, part.start));
      default: return !!data && markdownParts(data).tasks.some((task) =>
        (name === 'task' || task.done === (name === 'task-done')) && match(task.text, task.start));

    }
  };
}

function property(source: string, options: CompileOptions): Predicate {
  // A quoted key may itself contain a colon.
  let colon = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '"' || ch === '/') { const end = literalEnd(source, i, ch); if (end > i) { i = end; continue; } }
    if (ch === ':') { colon = i; break; }
  }
  const rawKey = (colon < 0 ? source : source.slice(0, colon)).trim();
  if (!rawKey) fail();
  const key = /[()"/]|\s(?:AND|OR)\s|^-/.test(rawKey) ? expression(rawKey, options).test : term({ kind: 'word', value: rawKey });
  const value = colon < 0 ? undefined : expression(source.slice(colon + 1), options).test;
  return (context) => Object.entries(context.file.search?.properties ?? {}).some(([name, raw]) => {
    if (!key({ ...context, value: name, target: undefined, field: 'key', capture: undefined })) return false;
    if (!value) return true;
    return (Array.isArray(raw) ? raw as unknown[] : [raw]).some((item) => {
      if (item === null) return value({ ...context, value: '', field: 'property', nullValue: true });
      if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') return false;
      return value({ ...context, value: String(item), target: undefined, field: 'property', nullValue: false });
    });
  });
}

interface Clause { test: Predicate; description: string; readsExtraText: boolean }
interface CompileOptions { regex: boolean }
const labels: Record<string, string> = {
  file: 'filename', path: 'vault path', content: 'file contents', tag: 'tag',
  line: 'one line', block: 'one block', section: 'one section', task: 'one task',
  'task-done': 'one completed task', 'task-todo': 'one incomplete task',
  'match-case': 'matching case', 'ignore-case': 'ignoring case',
};

function expression(source: string, options: CompileOptions): Clause {
  const tokens = tokenize(source);
  let cursor = 0;
  function atom(): Clause {
    const token = tokens[cursor++] ?? fail();
    switch (token.kind) {
      case '(': {
        const nested = either();
        if (tokens[cursor++]?.kind !== ')') fail();
        return { ...nested, description: '(' + nested.description + ')' };
      }
      case 'not': {
        const child = atom();
        return { test: (ctx) => !child.test({ ...ctx, capture: undefined }), readsExtraText: child.readsExtraText, description: 'exclude ' + child.description };
      }
      case 'operator': {
        const child = atom();
        return { test: scope(token.value, child.test), readsExtraText: ['match-case', 'ignore-case', 'line', 'content'].includes(token.value) && child.readsExtraText, description: labels[token.value] + ' · ' + child.description };
      }
      case 'property': return { test: property(token.value, options), readsExtraText: false, description: 'property [' + token.value + ']' };
      case 'regex': options.regex = true; return { test: term(token), readsExtraText: true, description: 'pattern /' + token.value + '/' };
      case 'word': case 'quote': return { test: term(token), readsExtraText: true, description: '“' + token.value + '”' };
      default: return fail();
    }
  }
  function all(): Clause {
    const parts = [atom()];
    while (cursor < tokens.length && tokens[cursor]?.kind !== ')' && tokens[cursor]?.kind !== 'or') {
      if (tokens[cursor]?.kind === 'and') cursor++;
      parts.push(atom());
    }
    if (parts.length === 1) return parts[0]!;
    return {
      test: (ctx) => {
        if (!ctx.capture) return parts.every((part) => part.test(ctx));
        // A failed line or OR branch must not supply the snippet for a later successful match.
        const hits: Parameters<NonNullable<Context['capture']>>[] = [];
        const candidate = { ...ctx, capture: (...hit: Parameters<NonNullable<Context['capture']>>) => { if (hits.length < 64) hits.push(hit); } };
        if (!parts.every((part) => part.test(candidate))) return false;
        for (const hit of hits) ctx.capture(...hit);
        return true;
      },
      readsExtraText: parts.some((p) => p.readsExtraText),
      description: parts.map((p) => p.description).join(' and '),
    };
  }
  function either(): Clause {
    const parts = [all()];
    while (tokens[cursor]?.kind === 'or') { cursor++; parts.push(all()); }
    if (parts.length === 1) return parts[0]!;
    return { test: (ctx) => parts.some((part) => part.test(ctx)), readsExtraText: parts.some((p) => p.readsExtraText), description: parts.map((p) => p.description).join(' or ') };
  }
  const clause = either();
  if (cursor !== tokens.length) fail();
  return clause;
}

export function compileVaultQuery(source: string, caseSensitive = false, filenameOnly = false) {
  const options = { regex: false };
  const clause = expression(source, options);
  return {
    regex: options.regex,
    readsExtraText: clause.readsExtraText && (!filenameOnly || /(?:content|line):/i.test(source)),
    description: filenameOnly && !/[:[]/.test(source) ? 'Filename · ' + clause.description : clause.description,
    matches: (file: SearchFile, capture?: Context['capture']) => clause.test({ file, caseSensitive, capture, filenameOnly, target: filenameOnly ? 'file' : undefined }),
  };
}
