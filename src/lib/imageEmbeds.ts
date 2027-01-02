import { linkSpans } from './linkSpans';

type Syntax = 'wiki' | 'markdown';
const SIZE = /(?:^|\\?\|)[ \t]*([1-9]\d*)(?:[xX]([1-9]\d*))?[ \t]*$/;

/** A bare number is a size in a wiki alias but may be real Markdown alt text. */
export function imageSize(label = '', syntax: Syntax = 'wiki'): { alt: string; width?: number; height?: number } {
  const size = SIZE.exec(label);
  if (!size || (syntax === 'markdown' && !size[0].includes('|'))) return { alt: label };
  return {
    alt: label.slice(0, size.index),
    width: Number(size[1]),
    height: size[2] ? Number(size[2]) : undefined,
  };
}

/** Patch only the size suffix of one exact source embed. A missing width restores natural size. */
export function resizeImageEmbed(source: string, width?: number): string {
  const embed = source.trim();
  if (!embed.startsWith('![') || (width !== undefined && (!Number.isSafeInteger(width) || width < 1))) return source;
  const wiki = /^!\[\[[^[\]\r\n]+\]\]$/.test(embed);
  let end = embed.length - 2;
  if (!wiki) {
    const { wikiBlocked, urls } = linkSpans(embed);
    const url = urls.at(-1);
    if (!url || !wikiBlocked.some(span => span.from === 0 && span.to === embed.length)) return source;
    end = embed.lastIndexOf('](', url.from - 1);
    if (end < 2) return source;
  }
  const label = embed.slice(wiki ? 3 : 2, end);
  const old = SIZE.exec(label);
  const suffix = old?.[0].includes('|') ? old[0] : '';
  const pipe = label.includes('\\|') ? '\\|' : '|';
  const next = width === undefined ? '' : suffix ? suffix.replace(/\d+(?:[xX]\d+)?/, String(width)) : pipe + width;
  const at = source.indexOf(embed) + end;
  return source.slice(0, at - suffix.length) + next + source.slice(at);
}
