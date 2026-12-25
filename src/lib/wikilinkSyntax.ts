import type { VaultFile } from './api';

export type FragmentKind = 'none' | 'heading' | 'block';
export type FragmentDelimiter = '#' | '#^' | '^';

export interface SplitAliasResult {
  /** Exact untrimmed destination slice `[destFrom, destTo)` inside `inner`. */
  destFrom: number;
  destTo: number;
  /** Trimmed destination before any alias separator. */
  rawDestination: string;
  /** Index of the alias separator (`|` or `\|`) inside `inner`, or -1 if absent. */
  sepFrom: number;
  /** End index of the alias separator (`sepFrom + 1` for `|`, `sepFrom + 2` for `\|`), or -1 if absent. */
  sepTo: number;
  /** True when the alias separator was GFM table-escaped as `\|`. */
  escapedPipe: boolean;
  /** True when an alias separator (`|` or `\|`) is present, even if the label after it is empty. */
  hasAliasSeparator: boolean;
  /** Exact untrimmed label slice `[aliasFrom, aliasTo)` inside `inner` (or -1 if absent). */
  aliasFrom: number;
  aliasTo: number;
  /** Trimmed non-empty alias label, or undefined if no separator or blank alias. */
  alias?: string;
}

/**
 * Counts consecutive backslashes immediately preceding `index` in `text`.
 */
export function leadingBackslashCount(text: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) count += 1;
  return count;
}

/**
 * Splits a wikilink's inner content (`[[inner]]`) into destination and optional alias,
 * honoring GFM table-escaped `\|` using backslash parity:
 * - `Note|Label` -> `sepFrom = 4, sepTo = 5, escapedPipe = false`
 * - `Note\|Label` -> `sepFrom = 4, sepTo = 6, escapedPipe = true` (no stray `\` in destination!)
 * - `Note\\|Label` (even backslashes) -> `sepFrom = 6, sepTo = 7, escapedPipe = false`
 */
export function splitWikilinkAlias(inner: string): SplitAliasResult {
  const pipe = inner.indexOf('|');
  if (pipe < 0) {
    return {
      destFrom: 0,
      destTo: inner.length,
      rawDestination: inner.trim(),
      sepFrom: -1,
      sepTo: -1,
      escapedPipe: false,
      hasAliasSeparator: false,
      aliasFrom: -1,
      aliasTo: -1,
      alias: undefined,
    };
  }
  const backslashes = leadingBackslashCount(inner, pipe);
  const escapedPipe = backslashes % 2 === 1;
  const sepFrom = escapedPipe ? pipe - 1 : pipe;
  const sepTo = pipe + 1;
  const destSlice = inner.slice(0, sepFrom);
  const aliasSlice = inner.slice(sepTo);
  return {
    destFrom: 0,
    destTo: sepFrom,
    rawDestination: destSlice.trim(),
    sepFrom,
    sepTo,
    escapedPipe,
    hasAliasSeparator: true,
    aliasFrom: sepTo,
    aliasTo: inner.length,
    alias: aliasSlice.trim() || undefined,
  };
}

/**
 * Best-effort check whether `offset` in `text` lies inside a GFM pipe table row (outside code).
 * Used to choose `\|` vs `|` when emitting aliased wikilinks in tables.
 */
export function isInsideTableRow(text: string, offset: number): boolean {
  const lineStart = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const nextNl = text.indexOf('\n', offset);
  const lineEnd = nextNl < 0 ? text.length : nextNl;
  const line = text.slice(lineStart, lineEnd).replace(/\r$/, '');
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  // Standard GFM table rows either start/end with `|` or have an unescaped `|` separating cells.
  if (trimmed.startsWith('|')) return true;
  // Check for an unescaped `|` outside wikilinks `[[...]]` and inline code `` `...` ``.
  let inCode = false;
  let inWiki = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '`') {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (!inWiki && ch === '[' && line[i + 1] === '[' && leadingBackslashCount(line, i) % 2 === 0) {
      inWiki = true;
      i += 1;
      continue;
    }
    if (inWiki && ch === ']' && line[i + 1] === ']') {
      inWiki = false;
      i += 1;
      continue;
    }
    if (!inWiki && ch === '|' && leadingBackslashCount(line, i) % 2 === 0) return true;
  }
  return false;
}

export const BLOCK_ID_RE = /^[A-Za-z0-9-]+$/;

export interface ParsedDestination {
  /** Resolved target file when a `resolve` callback was provided and matched. */
  file: VaultFile | undefined;
  /** Note target path/title before any fragment delimiter (`''` for same-note `#`/`#^`/`^`). */
  target: string;
  /** Kind of fragment, if any. */
  fragmentKind: FragmentKind;
  /** Exact delimiter spelling in source (`'#'`, `'#^'`, or `'^'`), if any. */
  fragmentDelimiter?: FragmentDelimiter;
  /** Heading text (when `fragmentKind === 'heading'`). */
  heading?: string;
  /** Block ID without leading `^` (when `fragmentKind === 'block'`). */
  blockId?: string;
  /** True for same-note fragment links (`[[#Heading]]`, `[[#^id]]`, `[[#]]`, `[[^id]]`). */
  isSameNote: boolean;
  /** Exact trimmed destination before any alias separator. */
  rawDestination: string;
  /** Offsets relative to the untrimmed `destSlice` passed in (or `rawDestination`). */
  targetFrom: number;
  targetTo: number;
  delimiterFrom: number;
  delimiterTo: number;
  fragmentFrom: number;
  fragmentTo: number;
}

function trimmedRange(slice: string, base: number): { from: number; to: number; text: string } {
  const leading = slice.length - slice.trimStart().length;
  const trimmed = slice.trim();
  return {
    from: base + leading,
    to: base + leading + trimmed.length,
    text: trimmed,
  };
}

/**
 * Shared wikilink destination parser supporting:
 * - `[[Note]]`
 * - `[[Note#Heading]]`, `[[#Heading]]`
 * - `[[Note#^id]]`, `[[Note^id]]`, `[[#^id]]`
 * - Whole-title precedence (`[[C# Notes]]` resolves to `C# Notes.md`)
 * - `.base#view` preservation (`fragmentKind: 'heading'`, `heading: view`)
 * - Exact raw ranges within the untrimmed destination slice so rewriters edit only the target
 *   or fragment bytes while preserving whitespace, delimiters, and `|Display` / `\|Display`.
 */
export function parseWikilinkDestination(
  rawInput: string,
  resolve?: (target: string, fromPath: string) => VaultFile | undefined,
  fromPath = '',
): ParsedDestination {
  const aliasSplit = splitWikilinkAlias(rawInput);
  const destSlice = rawInput.slice(aliasSplit.destFrom, aliasSplit.destTo);
  const full = trimmedRange(destSlice, 0);
  const destination = full.text;

  // 1. Same-note fragment links: `[[#^id]]`, `[[^id]]`, `[[#Heading]]`
  if (destination.startsWith('#^')) {
    const delimOffset = destSlice.indexOf('#^');
    const frag = trimmedRange(destSlice.slice(delimOffset + 2), delimOffset + 2);
    return {
      file: fromPath && resolve ? resolve('', fromPath) : undefined,
      target: '',
      fragmentKind: 'block',
      fragmentDelimiter: '#^',
      blockId: frag.text || undefined,
      isSameNote: true,
      rawDestination: destination,
      targetFrom: delimOffset,
      targetTo: delimOffset,
      delimiterFrom: delimOffset,
      delimiterTo: delimOffset + 2,
      fragmentFrom: frag.from,
      fragmentTo: frag.to,
    };
  }
  if (destination.startsWith('^')) {
    const delimOffset = destSlice.indexOf('^');
    const frag = trimmedRange(destSlice.slice(delimOffset + 1), delimOffset + 1);
    return {
      file: fromPath && resolve ? resolve('', fromPath) : undefined,
      target: '',
      fragmentKind: 'block',
      fragmentDelimiter: '^',
      blockId: frag.text || undefined,
      isSameNote: true,
      rawDestination: destination,
      targetFrom: delimOffset,
      targetTo: delimOffset,
      delimiterFrom: delimOffset,
      delimiterTo: delimOffset + 1,
      fragmentFrom: frag.from,
      fragmentTo: frag.to,
    };
  }
  if (destination.startsWith('#')) {
    const delimOffset = destSlice.indexOf('#');
    const frag = trimmedRange(destSlice.slice(delimOffset + 1), delimOffset + 1);
    return {
      file: fromPath && resolve ? resolve('', fromPath) : undefined,
      target: '',
      fragmentKind: 'heading',
      fragmentDelimiter: '#',
      heading: frag.text || undefined,
      isSameNote: true,
      rawDestination: destination,
      targetFrom: delimOffset,
      targetTo: delimOffset,
      delimiterFrom: delimOffset,
      delimiterTo: delimOffset + 1,
      fragmentFrom: frag.from,
      fragmentTo: frag.to,
    };
  }

  if (!destination) {
    return {
      file: undefined,
      target: '',
      fragmentKind: 'none',
      isSameNote: false,
      rawDestination: '',
      targetFrom: 0,
      targetTo: 0,
      delimiterFrom: -1,
      delimiterTo: -1,
      fragmentFrom: -1,
      fragmentTo: -1,
    };
  }

  // 2. Whole-title precedence: if a literal file matches the entire destination (e.g. `C# Notes.md`),
  //    never split on `#` or `^`.
  if (resolve) {
    const whole = resolve(destination, fromPath);
    if (whole) {
      return {
        file: whole,
        target: destination,
        fragmentKind: 'none',
        isSameNote: false,
        rawDestination: destination,
        targetFrom: full.from,
        targetTo: full.to,
        delimiterFrom: -1,
        delimiterTo: -1,
        fragmentFrom: -1,
        fragmentTo: -1,
      };
    }
  }

  // 3. Explicit `#^` block fragment (`[[Note#^id]]`): search right-to-left.
  let hashCaret = destSlice.lastIndexOf('#^');
  while (hashCaret > 0) {
    const left = trimmedRange(destSlice.slice(0, hashCaret), 0);
    const right = trimmedRange(destSlice.slice(hashCaret + 2), hashCaret + 2);
    if (left.text) {
      const found = resolve ? resolve(left.text, fromPath) : undefined;
      if (found || !resolve) {
        return {
          file: found,
          target: left.text,
          fragmentKind: 'block',
          fragmentDelimiter: '#^',
          blockId: right.text || undefined,
          isSameNote: false,
          rawDestination: destination,
          targetFrom: left.from,
          targetTo: left.to,
          delimiterFrom: hashCaret,
          delimiterTo: hashCaret + 2,
          fragmentFrom: right.from,
          fragmentTo: right.to,
        };
      }
    }
    hashCaret = destSlice.lastIndexOf('#^', hashCaret - 1);
  }
  // Unresolved `[[Missing#^id]]` is still unambiguously a block link, never a heading.
  const fallbackHashCaret = destSlice.lastIndexOf('#^');
  if (fallbackHashCaret > 0) {
    const left = trimmedRange(destSlice.slice(0, fallbackHashCaret), 0);
    const right = trimmedRange(destSlice.slice(fallbackHashCaret + 2), fallbackHashCaret + 2);
    if (left.text) {
      return {
        file: undefined,
        target: left.text,
        fragmentKind: 'block',
        fragmentDelimiter: '#^',
        blockId: right.text || undefined,
        isSameNote: false,
        rawDestination: destination,
        targetFrom: left.from,
        targetTo: left.to,
        delimiterFrom: fallbackHashCaret,
        delimiterTo: fallbackHashCaret + 2,
        fragmentFrom: right.from,
        fragmentTo: right.to,
      };
    }
  }

  // 4. Bare `^` block fragment (`[[Note^id]]`): right-to-left; matches when target resolves
  //    or when right side is a valid block ID token (or empty while typing `[[Note^`).
  let caret = destSlice.lastIndexOf('^');
  while (caret > 0) {
    if (destSlice[caret - 1] !== '#') {
      const left = trimmedRange(destSlice.slice(0, caret), 0);
      const right = trimmedRange(destSlice.slice(caret + 1), caret + 1);
      if (left.text) {
        const found = resolve ? resolve(left.text, fromPath) : undefined;
        if (found) {
          return {
            file: found,
            target: left.text,
            fragmentKind: 'block',
            fragmentDelimiter: '^',
            blockId: right.text || undefined,
            isSameNote: false,
            rawDestination: destination,
            targetFrom: left.from,
            targetTo: left.to,
            delimiterFrom: caret,
            delimiterTo: caret + 1,
            fragmentFrom: right.from,
            fragmentTo: right.to,
          };
        }
      }
    }
    caret = destSlice.lastIndexOf('^', caret - 1);
  }
  const lastCaret = destSlice.lastIndexOf('^');
  if (lastCaret > 0 && destSlice[lastCaret - 1] !== '#') {
    const left = trimmedRange(destSlice.slice(0, lastCaret), 0);
    const right = trimmedRange(destSlice.slice(lastCaret + 1), lastCaret + 1);
    if (left.text && right.text && BLOCK_ID_RE.test(right.text)) {
      return {
        file: undefined,
        target: left.text,
        fragmentKind: 'block',
        fragmentDelimiter: '^',
        blockId: right.text,
        isSameNote: false,
        rawDestination: destination,
        targetFrom: left.from,
        targetTo: left.to,
        delimiterFrom: lastCaret,
        delimiterTo: lastCaret + 1,
        fragmentFrom: right.from,
        fragmentTo: right.to,
      };
    }
  }

  // 5. Heading (or `.base#view`) fragment (`[[Note#Heading]]`): search right-to-left.
  let hash = destSlice.lastIndexOf('#');
  while (hash > 0) {
    const left = trimmedRange(destSlice.slice(0, hash), 0);
    const right = trimmedRange(destSlice.slice(hash + 1), hash + 1);
    if (left.text) {
      const found = resolve ? resolve(left.text, fromPath) : undefined;
      if (found || !resolve) {
        return {
          file: found,
          target: left.text,
          fragmentKind: 'heading',
          fragmentDelimiter: '#',
          heading: right.text || undefined,
          isSameNote: false,
          rawDestination: destination,
          targetFrom: left.from,
          targetTo: left.to,
          delimiterFrom: hash,
          delimiterTo: hash + 1,
          fragmentFrom: right.from,
          fragmentTo: right.to,
        };
      }
    }
    hash = destSlice.lastIndexOf('#', hash - 1);
  }

  return {
    file: undefined,
    target: destination,
    fragmentKind: 'none',
    isSameNote: false,
    rawDestination: destination,
    targetFrom: full.from,
    targetTo: full.to,
    delimiterFrom: -1,
    delimiterTo: -1,
    fragmentFrom: -1,
    fragmentTo: -1,
  };
}

/** Rejects unsafe generated wikilink alias labels containing newlines, brackets, or bare pipes. */
export function isSafeWikilinkLabel(label: string): boolean {
  return !/[\r\n[\]|]/.test(label);
}

/** Formats a wikilink, escaping the alias pipe as `\|` when emitting inside a GFM table cell. */
export function formatWikilink(options: {
  embed?: boolean;
  target: string;
  fragmentDelimiter?: FragmentDelimiter;
  fragment?: string;
  alias?: string;
  inTable?: boolean;
}): string {
  const prefix = options.embed ? '![[' : '[[';
  const frag = options.fragmentDelimiter && options.fragment !== undefined
    ? `${options.fragmentDelimiter}${options.fragment}`
    : '';
  const alias = options.alias?.trim();
  if (alias) {
    if (!isSafeWikilinkLabel(alias)) {
      throw new Error('Wikilink label cannot contain newlines, brackets, or pipes.');
    }
    const sep = options.inTable ? '\\|' : '|';
    return `${prefix}${options.target}${frag}${sep}${alias}]]`;
  }
  return `${prefix}${options.target}${frag}]]`;
}
