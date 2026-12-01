import { markdownLanguage } from '@codemirror/lang-markdown';
import type { Properties } from './frontmatter';

export interface GraphSearchData {
  text: string;
  markdown: string;
  tags: string[];
  properties: Properties;
}

interface SearchFile { id: string; title: string; path?: string; search?: GraphSearchData }
interface Context {
  file: SearchFile;
  value?: string;
  caseSensitive?: boolean;
  field?: 'tag' | 'property' | 'key';
  nullValue?: boolean;
}
type Predicate = (context: Context) => boolean;
type Token = { kind: 'word' | 'quote' | 'regex' | 'operator' | 'property' | 'not' | '(' | ')' | 'or' | 'and'; value: string };
const operators = /^(file|path|content|tag|line|block|section|task|task-done|task-todo|match-case|ignore-case):/i;
const fail = (): never => { throw new SyntaxError('Incomplete graph search'); };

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

function term(token: Token): Predicate {
  const regex = token.kind === 'regex' ? [new RegExp(token.value, 'i'), new RegExp(token.value)] : undefined;
  const folded = token.value.normalize('NFC').toLowerCase();
  const compare = token.kind === 'word' && /^(<=|>=|<|>|=)(.+)$/.exec(token.value);
  return (context) => {
    const test = (source: string) => {
      if (regex) return regex[context.caseSensitive ? 1 : 0]!.test(source);
      const haystack = context.caseSensitive ? source : source.normalize('NFC').toLowerCase();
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
      return haystack.includes(needle);
    };
    return context.value !== undefined ? test(context.value) :
      test(context.file.path ?? context.file.id) || test(context.file.title) || !!context.file.search && test(context.file.search.text);
  };
}

interface MarkdownParts { blocks: string[]; sections: string[]; tasks: { done: boolean; text: string }[] }
const parsedMarkdown = new WeakMap<GraphSearchData, MarkdownParts>();

/** Only structural searches pay for parsing blocks. Cache by the immutable note snapshot. */
function markdownParts(data: GraphSearchData): MarkdownParts {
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
      case 'file': return match(path.slice(path.lastIndexOf('/') + 1));
      case 'path': return match(path);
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

function property(source: string): Predicate {
  // A quoted key may itself contain a colon.
  let colon = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '"' || ch === '/') { const end = literalEnd(source, i, ch); if (end > i) { i = end; continue; } }
    if (ch === ':') { colon = i; break; }
  }
  const rawKey = (colon < 0 ? source : source.slice(0, colon)).trim();
  const key = /[()"/]|\s(?:AND|OR)\s|^-/.test(rawKey) ? expression(rawKey) : term({ kind: 'word', value: rawKey });
  const value = colon < 0 ? undefined : expression(source.slice(colon + 1));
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

/** Compile once per search/group. Nested scopes apply their whole expression to one line, task, etc. */
function expression(source: string): Predicate {
  const tokens = tokenize(source);
  let cursor = 0;
  function atom(): Predicate {
    const token = tokens[cursor++] ?? fail();
    switch (token.kind) {
      case '(': {
        const nested = either();
        if (tokens[cursor++]?.kind !== ')') fail();
        return nested;
      }
      case 'not': { const child = atom(); return (context) => !child(context); }
      case 'operator': return scope(token.value, atom());
      case 'property': return property(token.value);
      case 'word': case 'quote': case 'regex': return term(token);
      default: return fail();
    }
  }
  function all(): Predicate {
    const parts: Predicate[] = [atom()];
    while (cursor < tokens.length && tokens[cursor]?.kind !== ')' && tokens[cursor]?.kind !== 'or') {
      if (tokens[cursor]?.kind === 'and') cursor++;
      parts.push(atom());
    }
    return (context) => parts.every((part) => part(context));
  }
  function either(): Predicate {
    const parts = [all()];
    while (tokens[cursor]?.kind === 'or') { cursor++; parts.push(all()); }
    return (context) => parts.some((part) => part(context));
  }
  const predicate = either();
  if (cursor !== tokens.length) fail();
  return predicate;
}

export function compileGraphQuery(query: string): (file: SearchFile) => boolean {
  if (!query.trim()) return () => true;
  try {
    const predicate = expression(query);
    return (file) => predicate({ file });
  } catch {
    // A partial quote, operator or regex is normal while typing.
    return () => false;
  }
}
