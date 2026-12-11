import { markdownLanguage } from '@codemirror/lang-markdown';
import type { Properties } from './frontmatter';

export interface SearchData {
  text: string;
  markdown: string;
  tags: string[];
  properties: Properties;
}

export interface SearchFile { id: string; title: string; path?: string; search?: SearchData }
interface Context {
  file: SearchFile;
  value?: string;
  caseSensitive?: boolean;
  field?: 'tag' | 'property' | 'key';
  nullValue?: boolean;
  capture?: (source: string, offset: number) => void;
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

function term(token: Token): Predicate {
  const regex = token.kind === 'regex' ? [new RegExp(token.value, 'i'), new RegExp(token.value)] : undefined;
  const folded = token.value.normalize('NFC').toLowerCase();
  const compare = token.kind === 'word' && /^(<=|>=|<|>|=)(.+)$/.exec(token.value);
  return (context) => {
    const test = (source: string, capture = false) => {
      if (regex) {
        const match = regex[context.caseSensitive ? 1 : 0]!.exec(source);
        if (match && capture) context.capture?.(source, match.index);
        return !!match;
      }
      const data = context.file.search;
      let haystack = source;
      if (!context.caseSensitive) {
        if (data && source === data.text) {
          const cached = foldedText.get(data);
          haystack = cached ?? source.normalize('NFC').toLowerCase();
          if (cached === undefined) foldedText.set(data, haystack);
        } else haystack = source.normalize('NFC').toLowerCase();
      }
      const needle = context.caseSensitive ? token.value : folded;
      if (context.field === 'tag') {
        const tag = needle.startsWith('#') ? needle : '#' + needle;
        return haystack === tag || haystack.startsWith(tag + '/');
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
      if (offset >= 0 && capture) context.capture?.(source, offset);
      return offset >= 0;
    };
    return context.value !== undefined ? test(context.value, true) :
      test(context.file.path ?? context.file.id) || test(context.file.title) || !!context.file.search && test(context.file.search.text, true);
  };
}

interface MarkdownParts { blocks: string[]; sections: string[]; tasks: { done: boolean; text: string }[] }
const parsedMarkdown = new WeakMap<SearchData, MarkdownParts>();

/** Only structural searches pay for parsing blocks. Cache by the immutable note snapshot. */
function markdownParts(data: SearchData): MarkdownParts {
  const cached = parsedMarkdown.get(data);
  if (cached) return cached;
  const parts: MarkdownParts = { blocks: [], sections: [], tasks: [] };
  const { markdown } = data;
  let sectionStart = 0;
  markdownLanguage.parser.parse(markdown).iterate({ enter(node) {
    const heading = /^(?:ATX|Setext)Heading/.test(node.name);
    if (heading && node.from > sectionStart) {
      parts.sections.push(markdown.slice(sectionStart, node.from));
      sectionStart = node.from;
    }
    if (heading || ['Paragraph', 'Task', 'TableRow', 'TableHeader'].includes(node.name)) {
      const block = markdown.slice(node.from, node.to);
      parts.blocks.push(block);
      if (node.name === 'Task') parts.tasks.push({ done: /^\[x\]/i.test(block), text: block.slice(3) });
    }
  } });
  parts.sections.push(markdown.slice(sectionStart));
  parsedMarkdown.set(data, parts);
  return parts;
}

function scope(name: string, child: Predicate): Predicate {
  return (context) => {
    const { file } = context, data = file.search;
    const match = (value: string) => child({ ...context, value, field: undefined });
    const path = file.path ?? file.id;
    switch (name) {
      case 'match-case': case 'ignore-case': return child({ ...context, caseSensitive: name === 'match-case' });
      case 'file': return child({ ...context, capture: undefined, value: path.slice(path.lastIndexOf('/') + 1) });
      case 'path': return child({ ...context, capture: undefined, value: path });
      case 'content': return !!data && match(data.text);
      case 'tag': return data?.tags.some((tag) => child({ ...context, value: '#' + tag, field: 'tag' })) ?? false;
      case 'line': return data?.text.split(/\r?\n/).some(match) ?? false;
      case 'section': return !!data && markdownParts(data).sections.some(match);
      case 'block': return !!data && markdownParts(data).blocks.some(match);
      default: return !!data && markdownParts(data).tasks.some((task) =>
        (name === 'task' || task.done === (name === 'task-done')) && match(task.text));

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
    if (!key({ ...context, value: name, field: 'key' })) return false;
    if (!value) return true;
    return (Array.isArray(raw) ? raw as unknown[] : [raw]).some((item) => {
      if (item === null) return value({ ...context, value: '', field: 'property', nullValue: true });
      if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') return false;
      return value({ ...context, value: String(item), field: 'property', nullValue: false });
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
        let first: [string, number] | undefined;
        const candidate = { ...ctx, capture: (text: string, offset: number) => { first ??= [text, offset]; } };
        if (!parts.every((part) => part.test(candidate))) return false;
        if (first) ctx.capture(...first);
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

export function compileVaultQuery(source: string, caseSensitive = false) {
  const options = { regex: false };
  const clause = expression(source, options);
  return {
    regex: options.regex,
    readsExtraText: clause.readsExtraText,
    description: clause.description,
    matches: (file: SearchFile, capture?: Context['capture']) => clause.test({ file, caseSensitive, capture }),
  };
}
