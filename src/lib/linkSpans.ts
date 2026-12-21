import { markdownLanguage } from '@codemirror/lang-markdown';

export interface Span { from: number; to: number }

function pushYamlCommentSpans(text: string, start: number, end: number, out: Span[]): void {
  let cursor = start;
  while (cursor < end) {
    const nl = text.indexOf('\n', cursor);
    const lineEnd = nl < 0 || nl > end ? end : nl;
    let inSingle = false;
    let inDouble = false;
    for (let i = cursor; i < lineEnd; i += 1) {
      const ch = text[i];
      if (inSingle) {
        if (ch === "'") {
          if (text[i + 1] === "'") i += 1;
          else inSingle = false;
        }
      } else if (inDouble) {
        if (ch === '\\') i += 1;
        else if (ch === '"') inDouble = false;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === '#' && (i === cursor || text[i - 1] === ' ' || text[i - 1] === '\t')) {
        out.push({ from: i, to: lineEnd });
        break;
      }
    }
    cursor = lineEnd + 1;
  }
}

function pushObsidianCommentSpans(text: string, start: number, blocked: Span[]): void {
  const isBlocked = (at: number) => blocked.some(({ from, to }) => at >= from && at < to);
  let i = start;
  while (i < text.length - 1) {
    if (text[i] === '%' && text[i + 1] === '%' && !escaped(text, i) && !isBlocked(i)) {
      const open = i;
      let close = text.length;
      let j = i + 2;
      while (j < text.length - 1) {
        if (text[j] === '%' && text[j + 1] === '%' && !escaped(text, j)) {
          close = j + 2;
          break;
        }
        j += 1;
      }
      blocked.push({ from: open, to: close });
      i = close;
    } else {
      i += 1;
    }
  }
}

/** Source offsets from the existing Markdown parser; never reserialize the note. */
export function linkSpans(text: string) {
  const blocked: Span[] = [];
  const wikiBlocked: Span[] = [];
  const urls: Span[] = [];
  // Frontmatter can contain linked properties; it is not Markdown code.
  const bomLen = text.startsWith('\uFEFF') ? 1 : 0;
  const frontMatch = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text.slice(bomLen));
  const front = frontMatch ? bomLen + frontMatch[0].length : bomLen;
  if (frontMatch) {
    pushYamlCommentSpans(text, bomLen, front, blocked);
  }
  const body = text.slice(front);
  markdownLanguage.parser.parse(body).iterate({ enter(node) {
    const span = { from: front + node.from, to: front + node.to };
    if (['FencedCode', 'CodeBlock', 'InlineCode', 'Comment', 'CommentBlock', 'HTMLBlock'].includes(node.name)) { blocked.push(span); return false; }
    if ((node.name === 'Link' || node.name === 'Image') && node.node.getChild('URL')) wikiBlocked.push(span);
    if (node.name === 'URL') {
      urls.push(span);
      // Nested bracket labels can leave their URL directly under a paragraph in Lezer.
      const labelEnd = /\]\([ \t]*$/.exec(text.slice(0, span.from));
      if (labelEnd) {
        let depth = 0;
        for (let at = labelEnd.index; at >= front; at -= 1) {
          if (escaped(text, at)) continue;
          if (text[at] === ']') depth += 1;
          else if (text[at] === '[' && --depth === 0) { wikiBlocked.push({ from: at, to: span.from }); break; }
        }
      }
    }
  } });
  if (body.includes('%%')) {
    pushObsidianCommentSpans(text, front, blocked);
  }
  return { blocked, wikiBlocked, urls };
}

export function escaped(text: string, at: number) {
  let slashes = 0;
  while (at > 0 && text[--at] === '\\') slashes += 1;
  return slashes % 2 === 1;
}
