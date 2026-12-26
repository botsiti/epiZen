export interface Span { from: number; to: number }

const HTML_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption',
  'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr', 'html', 'iframe',
  'legend', 'li', 'link', 'main', 'menu', 'menuitem', 'nav', 'noframes', 'ol',
  'optgroup', 'option', 'p', 'param', 'search', 'section', 'summary', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul',
]);

function isAsciiPunct(code: number): boolean {
  return (code >= 33 && code <= 47)
    || (code >= 58 && code <= 64)
    || (code >= 91 && code <= 96)
    || (code >= 123 && code <= 126);
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isSchemeChar(code: number): boolean {
  return isAsciiAlpha(code) || isAsciiDigit(code) || code === 43 || code === 45 || code === 46;
}

/** Finds end of YAML frontmatter (immediately after closing `---[ \t]*(\r?\n|$)`), or `bomLen` if none. */
export function frontmatterEnd(text: string): number {
  const len = text.length;
  const bomLen = len > 0 && text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  if (len - bomLen < 7) return bomLen;
  if (text.charCodeAt(bomLen) !== 45 || text.charCodeAt(bomLen + 1) !== 45 || text.charCodeAt(bomLen + 2) !== 45) {
    return bomLen;
  }
  let pos = bomLen + 3;
  if (text.charCodeAt(pos) === 13) pos += 1;
  if (pos >= len || text.charCodeAt(pos) !== 10) return bomLen;
  pos += 1;
  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl < 0 ? len : nl;
    const contentEnd = lineEnd > pos && text.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    if (
      contentEnd - pos >= 3
      && text.charCodeAt(pos) === 45
      && text.charCodeAt(pos + 1) === 45
      && text.charCodeAt(pos + 2) === 45
    ) {
      let rest = pos + 3;
      while (rest < contentEnd && (text.charCodeAt(rest) === 32 || text.charCodeAt(rest) === 9)) rest += 1;
      if (rest === contentEnd) return nl < 0 ? len : nl + 1;
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  return bomLen;
}

function pushYamlCommentSpans(text: string, start: number, end: number, out: Span[]): void {
  const firstHash = text.indexOf('#', start);
  if (firstHash < 0 || firstHash >= end) return;
  let cursor = start;
  while (cursor < end) {
    const nl = text.indexOf('\n', cursor);
    const lineEnd = nl < 0 || nl > end ? end : nl;
    let inSingle = false;
    let inDouble = false;
    for (let i = cursor; i < lineEnd; i += 1) {
      const ch = text.charCodeAt(i);
      if (inSingle) {
        if (ch === 39) {
          if (i + 1 < lineEnd && text.charCodeAt(i + 1) === 39) i += 1;
          else inSingle = false;
        }
      } else if (inDouble) {
        if (ch === 92) i += 1;
        else if (ch === 34) inDouble = false;
      } else if (ch === 39) {
        inSingle = true;
      } else if (ch === 34) {
        inDouble = true;
      } else if (ch === 35 && (i === cursor || text.charCodeAt(i - 1) === 32 || text.charCodeAt(i - 1) === 9)) {
        out.push({ from: i, to: lineEnd });
        break;
      }
    }
    cursor = lineEnd + 1;
  }
}

/** Skip spaces/tabs and at most one newline (no blank lines). Returns -1 if a blank line is hit. */
function skipLinkWs(text: string, from: number, len: number): { pos: number; sawWs: boolean } {
  let p = from;
  let sawWs = false;
  let sawNewline = false;
  while (p < len) {
    const c = text.charCodeAt(p);
    if (c === 32 || c === 9) {
      sawWs = true;
      p += 1;
    } else if (c === 13 || c === 10) {
      if (sawNewline) return { pos: -1, sawWs };
      sawNewline = true;
      sawWs = true;
      if (c === 13 && p + 1 < len && text.charCodeAt(p + 1) === 10) p += 2;
      else p += 1;
    } else {
      break;
    }
  }
  return { pos: p, sawWs };
}

/** Parses a CommonMark link destination at `from`. Returns `{ urlFrom, urlTo, next }` or `null`. */
function parseLinkDestination(text: string, from: number, len: number): { urlFrom: number; urlTo: number; next: number } | null {
  if (from >= len) return null;
  if (text.charCodeAt(from) === 60) { // '<'
    let p = from + 1;
    while (p < len) {
      const c = text.charCodeAt(p);
      if (c === 92 && p + 1 < len && isAsciiPunct(text.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
      if (c === 62) { // '>'
        return { urlFrom: from, urlTo: p + 1, next: p + 1 };
      }
      if (c === 10 || c === 13 || c === 60) return null;
      p += 1;
    }
    return null;
  }
  let p = from;
  let parenDepth = 0;
  while (p < len) {
    const c = text.charCodeAt(p);
    if (c === 92 && p + 1 < len && isAsciiPunct(text.charCodeAt(p + 1))) {
      p += 2;
      continue;
    }
    if (c <= 0x20 || c === 0x7F) break;
    if (c === 40) { // '('
      parenDepth += 1;
      if (parenDepth > 32) return null;
      p += 1;
      continue;
    }
    if (c === 41) { // ')'
      if (parenDepth === 0) break;
      parenDepth -= 1;
      p += 1;
      continue;
    }
    p += 1;
  }
  if (parenDepth !== 0 || p === from) return null;
  return { urlFrom: from, urlTo: p, next: p };
}

/** Parses a CommonMark link title (`"..."`, `'...'`, or `(...)`) at `from`, disallowing blank lines. */
function parseLinkTitle(text: string, from: number, len: number): number {
  if (from >= len) return -1;
  const open = text.charCodeAt(from);
  const close = open === 34 ? 34 : open === 39 ? 39 : open === 40 ? 41 : 0;
  if (!close) return -1;
  let p = from + 1;
  let blankLine = false;
  while (p < len) {
    const c = text.charCodeAt(p);
    if (c === 92 && p + 1 < len && isAsciiPunct(text.charCodeAt(p + 1))) {
      blankLine = false;
      p += 2;
      continue;
    }
    if (c === close) return p + 1;
    if (open === 40 && c === 40) return -1;
    if (c === 10) {
      if (blankLine) return -1;
      blankLine = true;
      p += 1;
      continue;
    }
    if (c !== 32 && c !== 9 && c !== 13) blankLine = false;
    p += 1;
  }
  return -1;
}

/** Parses inline link `(dest "title")` starting right at `(`. */
function parseInlineLinkTail(text: string, openParen: number, len: number): { urlFrom: number; urlTo: number; closeParen: number } | null {
  const ws1 = skipLinkWs(text, openParen + 1, len);
  if (ws1.pos < 0 || ws1.pos >= len) return null;
  if (text.charCodeAt(ws1.pos) === 41) return null; // empty `()` has no URL
  const dest = parseLinkDestination(text, ws1.pos, len);
  if (!dest) return null;
  const ws2 = skipLinkWs(text, dest.next, len);
  if (ws2.pos < 0 || ws2.pos >= len) return null;
  if (text.charCodeAt(ws2.pos) === 41) {
    return { urlFrom: dest.urlFrom, urlTo: dest.urlTo, closeParen: ws2.pos };
  }
  if (!ws2.sawWs) return null;
  const afterTitle = parseLinkTitle(text, ws2.pos, len);
  if (afterTitle < 0) return null;
  const ws3 = skipLinkWs(text, afterTitle, len);
  if (ws3.pos < 0 || ws3.pos >= len || text.charCodeAt(ws3.pos) !== 41) return null;
  return { urlFrom: dest.urlFrom, urlTo: dest.urlTo, closeParen: ws3.pos };
}

/** Parses CommonMark link reference definition `[label]: dest "title"` starting at `openBracket`. */
function parseLinkRefDef(text: string, openBracket: number, len: number): { urlFrom: number; urlTo: number; nextPos: number } | null {
  // Skip wikilinks `[[...]]` and GFM footnote definitions `[^id]:`
  if (openBracket + 1 >= len) return null;
  const second = text.charCodeAt(openBracket + 1);
  if (second === 91 || second === 94) return null;

  let p = openBracket + 1;
  let hasNonWs = false;
  let blankLine = false;
  const labelLimit = Math.min(len, openBracket + 1002);
  while (p < labelLimit) {
    const c = text.charCodeAt(p);
    if (c === 92 && p + 1 < len && isAsciiPunct(text.charCodeAt(p + 1))) {
      hasNonWs = true;
      blankLine = false;
      p += 2;
      continue;
    }
    if (c === 91) return null; // unescaped '[' disallowed in link label
    if (c === 93) break;
    if (c === 10) {
      if (blankLine) return null;
      blankLine = true;
    } else if (c !== 32 && c !== 9 && c !== 13) {
      hasNonWs = true;
      blankLine = false;
    }
    p += 1;
  }
  if (!hasNonWs || p >= labelLimit || text.charCodeAt(p) !== 93 || p + 1 >= len || text.charCodeAt(p + 1) !== 58) {
    return null;
  }
  const ws1 = skipLinkWs(text, p + 2, len);
  if (ws1.pos < 0 || ws1.pos >= len) return null;
  const dest = parseLinkDestination(text, ws1.pos, len);
  if (!dest) return null;

  // Check end-of-line after destination (and optional title).
  let afterDest = dest.next;
  while (afterDest < len && (text.charCodeAt(afterDest) === 32 || text.charCodeAt(afterDest) === 9)) afterDest += 1;
  const destEndsLine = afterDest >= len || text.charCodeAt(afterDest) === 10 || text.charCodeAt(afterDest) === 13;
  const destNextLine = afterDest >= len
    ? len
    : text.charCodeAt(afterDest) === 13 && afterDest + 1 < len && text.charCodeAt(afterDest + 1) === 10
      ? afterDest + 2
      : afterDest + 1;

  // Optional title on same line or next line.
  const ws2 = skipLinkWs(text, dest.next, len);
  if (ws2.sawWs && ws2.pos >= 0 && ws2.pos < len) {
    const tc = text.charCodeAt(ws2.pos);
    if (tc === 34 || tc === 39 || tc === 40) {
      const afterTitle = parseLinkTitle(text, ws2.pos, len);
      if (afterTitle >= 0) {
        let end = afterTitle;
        while (end < len && (text.charCodeAt(end) === 32 || text.charCodeAt(end) === 9)) end += 1;
        if (end >= len || text.charCodeAt(end) === 10 || text.charCodeAt(end) === 13) {
          const nextPos = end >= len
            ? len
            : text.charCodeAt(end) === 13 && end + 1 < len && text.charCodeAt(end + 1) === 10
              ? end + 2
              : end + 1;
          return { urlFrom: dest.urlFrom, urlTo: dest.urlTo, nextPos };
        }
      }
    }
  }
  if (!destEndsLine) return null;
  return { urlFrom: dest.urlFrom, urlTo: dest.urlTo, nextPos: destNextLine };
}

/** Detects CommonMark HTML block types 1, 3, 4, 5, 6 (type 2 `<!--` is handled as comment span). */
function detectHtmlBlockType(text: string, start: number, contentEnd: number): number {
  if (start + 1 >= contentEnd || text.charCodeAt(start) !== 60) return 0;
  const c1 = text.charCodeAt(start + 1);
  // Type 3: <?
  if (c1 === 63) return 3;
  if (c1 === 33) { // '!'
    if (start + 3 < contentEnd && text.charCodeAt(start + 2) === 45 && text.charCodeAt(start + 3) === 45) {
      return 0; // '<!--' handled by comment scanner so inline trailing text isn't swallowed unexpectedly
    }
    if (text.startsWith('<![CDATA[', start)) return 5;
    if (start + 2 < contentEnd && isAsciiAlpha(text.charCodeAt(start + 2))) return 4;
    return 0;
  }
  let p = start + 1;
  const isClose = c1 === 47;
  if (isClose) p += 1;
  const nameStart = p;
  while (p < contentEnd && (isAsciiAlpha(text.charCodeAt(p)) || isAsciiDigit(text.charCodeAt(p)))) p += 1;
  if (p === nameStart) return 0;
  const after = p < contentEnd ? text.charCodeAt(p) : 10;
  const tag = text.slice(nameStart, p).toLowerCase();
  if (!isClose && (tag === 'pre' || tag === 'script' || tag === 'style' || tag === 'textarea')) {
    if (after === 32 || after === 9 || after === 62 || after === 10) return 1;
  }
  if (HTML_BLOCK_TAGS.has(tag)) {
    if (after === 32 || after === 9 || after === 62 || after === 10 || (after === 47 && p + 1 < contentEnd && text.charCodeAt(p + 1) === 62)) {
      return 6;
    }
  }
  return 0;
}

function htmlBlockEndsOnLine(type: number, text: string, start: number, end: number): boolean {
  if (type === 1) {
    const lower = text.slice(start, end).toLowerCase();
    return lower.includes('</pre>') || lower.includes('</script>') || lower.includes('</style>') || lower.includes('</textarea>');
  }
  if (type === 3) {
    const idx = text.indexOf('?>', start);
    return idx >= 0 && idx + 2 <= end;
  }
  if (type === 4) {
    const idx = text.indexOf('>', start);
    return idx >= 0 && idx < end;
  }
  if (type === 5) {
    const idx = text.indexOf(']]>', start);
    return idx >= 0 && idx + 3 <= end;
  }
  return false;
}

/** Checks if line starting at `at` has a list item marker (`- `, `* `, `+ `, or `1. ` / `1) `). Returns content column or -1. */
function listMarkerContentIndent(text: string, at: number, contentEnd: number, baseIndent: number): number {
  if (at >= contentEnd) return -1;
  const c = text.charCodeAt(at);
  let afterMarker = -1;
  if (c === 45 || c === 42 || c === 43) { // -, *, +
    afterMarker = at + 1;
  } else if (isAsciiDigit(c)) {
    let p = at;
    while (p < contentEnd && p - at < 9 && isAsciiDigit(text.charCodeAt(p))) p += 1;
    if (p < contentEnd && (text.charCodeAt(p) === 46 || text.charCodeAt(p) === 41)) {
      afterMarker = p + 1;
    }
  }
  if (afterMarker < 0) return -1;
  if (afterMarker === contentEnd) return baseIndent + (afterMarker - at) + 1;
  const next = text.charCodeAt(afterMarker);
  if (next !== 32 && next !== 9) return -1;
  let col = baseIndent + (afterMarker - at);
  let p = afterMarker;
  while (p < contentEnd) {
    const ws = text.charCodeAt(p);
    if (ws === 32) col += 1;
    else if (ws === 9) col += 4 - (col & 3);
    else break;
    p += 1;
  }
  return p === contentEnd ? baseIndent + (afterMarker - at) + 1 : col;
}

/** Checks if `at` is an ATX heading (`#{1,6}` followed by space/tab/EOL) or thematic break. */
function isNonParagraphStarter(text: string, at: number, contentEnd: number): boolean {
  const c = text.charCodeAt(at);
  if (c === 35) { // '#'
    let p = at;
    while (p < contentEnd && p - at < 6 && text.charCodeAt(p) === 35) p += 1;
    if (p === contentEnd || text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9) return true;
  }
  if (c === 45 || c === 42 || c === 95) { // -, *, _
    let count = 0;
    for (let p = at; p < contentEnd; p += 1) {
      const ch = text.charCodeAt(p);
      if (ch === c) count += 1;
      else if (ch !== 32 && ch !== 9) return false;
    }
    if (count >= 3) return true;
  }
  return false;
}

/** Finds exact matching closing run of `tickCount` backticks without crossing a blank line. */
function findClosingBackticks(text: string, from: number, tickCount: number, len: number): number {
  let p = from;
  let blankLine = false;
  while (p < len) {
    const c = text.charCodeAt(p);
    if (c === 96) {
      let runEnd = p + 1;
      while (runEnd < len && text.charCodeAt(runEnd) === 96) runEnd += 1;
      if (runEnd - p === tickCount) return runEnd;
      blankLine = false;
      p = runEnd;
      continue;
    }
    if (c === 10) {
      if (blankLine) return -1;
      blankLine = true;
      p += 1;
      continue;
    }
    if (c !== 32 && c !== 9 && c !== 13) blankLine = false;
    p += 1;
  }
  return -1;
}

/** Tries to match a CommonMark URI autolink `<scheme:...>` at `from`. Returns index after `>` or -1. */
function matchAutolink(text: string, from: number, lineEnd: number): number {
  if (from + 4 >= lineEnd || text.charCodeAt(from) !== 60) return -1;
  if (!isAsciiAlpha(text.charCodeAt(from + 1))) return -1;
  let p = from + 2;
  const schemeLimit = Math.min(lineEnd, from + 33);
  while (p < schemeLimit && isSchemeChar(text.charCodeAt(p))) p += 1;
  if (p >= lineEnd || text.charCodeAt(p) !== 58) return -1; // ':'
  p += 1;
  while (p < lineEnd) {
    const c = text.charCodeAt(p);
    if (c === 62) return p + 1; // '>'
    if (c <= 0x20 || c === 60) return -1;
    p += 1;
  }
  return -1;
}

/** Zero-dependency single-pass linear scanner for code, comment, and Markdown link source offsets; never reserializes the note. */
export function linkSpans(text: string) {
  const blocked: Span[] = [];
  const wikiBlocked: Span[] = [];
  const urls: Span[] = [];
  const len = text.length;
  const bomLen = len > 0 && text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  const front = frontmatterEnd(text);
  if (front > bomLen) {
    pushYamlCommentSpans(text, bomLen, front, blocked);
  }
  if (front >= len) return { blocked, wikiBlocked, urls };

  // Pre-locate inline Markdown links & ref defs lazily for O(1) fast-skip when absent.
  let nextInlineLink = text.indexOf('](', front);
  let nextRefDef = text.indexOf(']:', front);

  let pos = front;
  let inParagraph = false;
  let listContentIndent = 0;

  let fenceChar = 0;
  let fenceLen = 0;
  let fenceStart = 0;
  let fenceBqDepth = 0;

  let htmlBlockType = 0;
  let htmlStart = 0;

  // Stack of open `[` offsets within the current paragraph (for strict O(N) nested-bracket inline links).
  const bracketStack: number[] = [];
  const bracketIsImage: boolean[] = [];

  while (pos < len) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl < 0 ? len : nl;
    const contentEnd = lineEnd > pos && text.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    const nextLinePos = nl < 0 ? len : nl + 1;

    // Measure leading indentation and optional blockquote prefixes.
    let indent = 0;
    let p = pos;
    while (p < contentEnd) {
      const c = text.charCodeAt(p);
      if (c === 32) indent += 1;
      else if (c === 9) indent += 4 - (indent & 3);
      else break;
      p += 1;
    }

    // Blank line handling.
    if (p >= contentEnd) {
      if (htmlBlockType === 6) {
        blocked.push({ from: htmlStart, to: pos });
        htmlBlockType = 0;
      }
      inParagraph = false;
      bracketStack.length = 0;
      bracketIsImage.length = 0;
      pos = nextLinePos;
      continue;
    }

    // Strip optional blockquote `>` markers to check fences inside blockquotes.
    let bqDepth = 0;
    let bqPos = p;
    let localIndent = indent;
    while (bqPos < contentEnd && localIndent <= 3 && text.charCodeAt(bqPos) === 62) {
      bqDepth += 1;
      bqPos += 1;
      if (bqPos < contentEnd && text.charCodeAt(bqPos) === 32) bqPos += 1;
      localIndent = 0;
      while (bqPos < contentEnd) {
        const c = text.charCodeAt(bqPos);
        if (c === 32) localIndent += 1;
        else if (c === 9) localIndent += 4 - (localIndent & 3);
        else break;
        bqPos += 1;
      }
    }

    // Active fenced code block.
    if (fenceChar !== 0) {
      if (bqDepth === fenceBqDepth && localIndent <= 3 && bqPos < contentEnd && text.charCodeAt(bqPos) === fenceChar) {
        let runEnd = bqPos;
        while (runEnd < contentEnd && text.charCodeAt(runEnd) === fenceChar) runEnd += 1;
        if (runEnd - bqPos >= fenceLen) {
          let rest = runEnd;
          while (rest < contentEnd && (text.charCodeAt(rest) === 32 || text.charCodeAt(rest) === 9)) rest += 1;
          if (rest === contentEnd) {
            blocked.push({ from: fenceStart, to: contentEnd });
            fenceChar = 0;
            inParagraph = false;
          }
        }
      }
      pos = nextLinePos;
      continue;
    }

    // Active HTML block.
    if (htmlBlockType !== 0) {
      if (htmlBlockType !== 6 && htmlBlockEndsOnLine(htmlBlockType, text, pos, contentEnd)) {
        blocked.push({ from: htmlStart, to: contentEnd });
        htmlBlockType = 0;
        inParagraph = false;
      }
      pos = nextLinePos;
      continue;
    }

    // Indented code block (only when not continuing a paragraph).
    const minCodeIndent = listContentIndent > 0 ? listContentIndent + 4 : 4;
    if (!inParagraph && bqDepth === 0 && indent >= minCodeIndent) {
      const codeStart = pos;
      let lastNonBlankEnd = contentEnd;
      let scan = nextLinePos;
      while (scan < len) {
        const snl = text.indexOf('\n', scan);
        const sLineEnd = snl < 0 ? len : snl;
        const sContentEnd = sLineEnd > scan && text.charCodeAt(sLineEnd - 1) === 13 ? sLineEnd - 1 : sLineEnd;
        let sIndent = 0;
        let sp = scan;
        while (sp < sContentEnd) {
          const c = text.charCodeAt(sp);
          if (c === 32) sIndent += 1;
          else if (c === 9) sIndent += 4 - (sIndent & 3);
          else break;
          sp += 1;
        }
        if (sp >= sContentEnd) {
          scan = snl < 0 ? len : snl + 1;
          continue;
        }
        if (sIndent >= minCodeIndent) {
          lastNonBlankEnd = sContentEnd;
          scan = snl < 0 ? len : snl + 1;
          continue;
        }
        break;
      }
      blocked.push({ from: codeStart, to: lastNonBlankEnd });
      bracketStack.length = 0;
      bracketIsImage.length = 0;
      pos = scan;
      continue;
    }

    // Reset list context when returning to lower indentation.
    if (bqDepth === 0 && listContentIndent > 0 && indent < listContentIndent) {
      listContentIndent = 0;
    }

    // Update list context if this line starts a list item.
    const inlineStart = bqPos;
    if (bqDepth === 0 && indent <= listContentIndent + 3) {
      const nextListIndent = listMarkerContentIndent(text, p, contentEnd, indent);
      if (nextListIndent > 0) {
        listContentIndent = nextListIndent;
        inParagraph = false;
        bracketStack.length = 0;
        bracketIsImage.length = 0;
      }
    }

    // Fenced code block opening (` ``` ` or `~~~`).
    const firstCh = bqPos < contentEnd ? text.charCodeAt(bqPos) : 0;
    if (localIndent <= 3 && (firstCh === 96 || firstCh === 126)) {
      let runEnd = bqPos;
      while (runEnd < contentEnd && text.charCodeAt(runEnd) === firstCh) runEnd += 1;
      if (runEnd - bqPos >= 3) {
        const infoValid = firstCh === 126 || text.indexOf('`', runEnd) < 0 || text.indexOf('`', runEnd) >= contentEnd;
        if (infoValid) {
          fenceChar = firstCh;
          fenceLen = runEnd - bqPos;
          fenceStart = pos;
          fenceBqDepth = bqDepth;
          inParagraph = false;
          bracketStack.length = 0;
          bracketIsImage.length = 0;
          pos = nextLinePos;
          continue;
        }
      }
    }

    // CommonMark HTML block opening (types 1, 3, 4, 5, 6).
    if (localIndent <= 3 && firstCh === 60) {
      const hType = detectHtmlBlockType(text, bqPos, contentEnd);
      if (hType !== 0) {
        bracketStack.length = 0;
        bracketIsImage.length = 0;
        inParagraph = false;
        if (hType !== 6 && htmlBlockEndsOnLine(hType, text, bqPos, contentEnd)) {
          blocked.push({ from: pos, to: contentEnd });
        } else {
          htmlBlockType = hType;
          htmlStart = pos;
        }
        pos = nextLinePos;
        continue;
      }
    }

    // Link reference definition (`[ref]: url "title"`) when not interrupting a paragraph.
    if (!inParagraph && localIndent <= 3 && firstCh === 91 && nextRefDef >= bqPos) {
      const ref = parseLinkRefDef(text, bqPos, len);
      if (ref) {
        urls.push({ from: ref.urlFrom, to: ref.urlTo });
        if (nextRefDef < ref.nextPos) nextRefDef = text.indexOf(']:', ref.nextPos);
        bracketStack.length = 0;
        bracketIsImage.length = 0;
        pos = ref.nextPos;
        continue;
      }
    }

    const nonPara = bqPos < contentEnd && localIndent <= 3 && isNonParagraphStarter(text, bqPos, contentEnd);
    if (nonPara) {
      bracketStack.length = 0;
      bracketIsImage.length = 0;
    }

    // Inline scan across `[inlineStart, contentEnd)` (may jump past `contentEnd` on multiline code/comment/link).
    let jumpedPos = -1;
    let i = inlineStart;
    while (i < contentEnd) {
      const ch = text.charCodeAt(i);
      if (ch === 92) { // '\'
        i += 2;
        continue;
      }
      if (ch === 96) { // '`' inline code span
        let runEnd = i + 1;
        while (runEnd < contentEnd && text.charCodeAt(runEnd) === 96) runEnd += 1;
        const closeEnd = findClosingBackticks(text, runEnd, runEnd - i, len);
        if (closeEnd > 0) {
          blocked.push({ from: i, to: closeEnd });
          i = closeEnd;
          if (i > contentEnd) {
            jumpedPos = i;
            break;
          }
        } else {
          i = runEnd;
        }
        continue;
      }
      if (ch === 37 && i + 1 < contentEnd && text.charCodeAt(i + 1) === 37) { // '%%' Obsidian comment
        let j = i + 2;
        let close = len;
        while (j < len - 1) {
          const c2 = text.charCodeAt(j);
          if (c2 === 92) {
            j += 2;
            continue;
          }
          if (c2 === 37 && text.charCodeAt(j + 1) === 37) {
            close = j + 2;
            break;
          }
          j += 1;
        }
        blocked.push({ from: i, to: close });
        i = close;
        if (i > contentEnd) {
          jumpedPos = i;
          break;
        }
        continue;
      }
      if (ch === 60) { // '<' HTML comment or autolink
        if (i + 3 < contentEnd && text.charCodeAt(i + 1) === 33 && text.charCodeAt(i + 2) === 45 && text.charCodeAt(i + 3) === 45) {
          const closeIdx = text.indexOf('-->', i + 4);
          const closeEnd = closeIdx < 0 ? len : closeIdx + 3;
          blocked.push({ from: i, to: closeEnd });
          i = closeEnd;
          if (i > contentEnd) {
            jumpedPos = i;
            break;
          }
          continue;
        }
        const autoEnd = matchAutolink(text, i, contentEnd);
        if (autoEnd > 0) {
          urls.push({ from: i + 1, to: autoEnd - 1 });
          i = autoEnd;
          continue;
        }
        i += 1;
        continue;
      }
      if (nextInlineLink >= 0) {
        if (ch === 91) { // '['
          if (nextInlineLink < i) nextInlineLink = text.indexOf('](', i);
          if (nextInlineLink >= i) {
            bracketStack.push(i);
            bracketIsImage.push(i > front && text.charCodeAt(i - 1) === 33 && !escaped(text, i - 1));
          }
          i += 1;
          continue;
        }
        if (ch === 93 && bracketStack.length > 0) { // ']'
          const openAt = bracketStack.pop()!;
          const isImg = bracketIsImage.pop()!;
          if (i + 1 < len && text.charCodeAt(i + 1) === 40) {
            const tail = parseInlineLinkTail(text, i + 1, len);
            if (tail) {
              wikiBlocked.push({ from: isImg ? openAt - 1 : openAt, to: tail.closeParen + 1 });
              urls.push({ from: tail.urlFrom, to: tail.urlTo });
              if (!isImg) {
                // CommonMark: links cannot nest inside links; clear non-image opens.
                let keep = 0;
                for (let k = 0; k < bracketStack.length; k += 1) {
                  if (bracketIsImage[k]) {
                    bracketStack[keep] = bracketStack[k]!;
                    bracketIsImage[keep] = true;
                    keep += 1;
                  }
                }
                bracketStack.length = keep;
                bracketIsImage.length = keep;
              }
              i = tail.closeParen + 1;
              if (nextInlineLink < i) nextInlineLink = text.indexOf('](', i);
              if (i > contentEnd) {
                jumpedPos = i;
                break;
              }
              continue;
            }
          }
          i += 1;
          continue;
        }
      }
      i += 1;
    }

    inParagraph = !nonPara;
    if (jumpedPos > contentEnd) {
      // Inline construct crossed one or more line breaks; continue scanning the remainder of the line it landed on.
      const landNl = text.indexOf('\n', jumpedPos);
      const landEnd = landNl < 0 ? len : landNl;
      const landContentEnd = landEnd > jumpedPos && text.charCodeAt(landEnd - 1) === 13 ? landEnd - 1 : landEnd;
      // Scan the tail of the landed line cleanly by advancing `pos` to `jumpedPos` only if mid-line, else next line.
      pos = jumpedPos < landContentEnd ? jumpedPos : (landNl < 0 ? len : landNl + 1);
      // Note: if mid-line, we stay in paragraph mode; wait: on the next iteration, `pos` is mid-line so
      // `inParagraph = true` prevents false block-start detections (indented code / ref def)!
      inParagraph = jumpedPos < landContentEnd;
    } else {
      pos = nextLinePos;
    }
  }

  if (fenceChar !== 0) {
    blocked.push({ from: fenceStart, to: len });
  } else if (htmlBlockType !== 0) {
    blocked.push({ from: htmlStart, to: len });
  }

  return { blocked, wikiBlocked, urls };
}

export function escaped(text: string, at: number) {
  let slashes = 0;
  while (at > 0 && text.charCodeAt(--at) === 92) slashes += 1;
  return (slashes & 1) === 1;
}
