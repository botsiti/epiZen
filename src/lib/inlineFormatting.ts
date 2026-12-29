// Strip only presentation markup from derived text. A hex-looking word can be
// a real tag (#cafe), so never infer colors from the spelling of a tag.
const inlineMarkup = /<\/?(?:span|mark|font|strong|em|b|i|u|s|del|sub|sup|small|br)(?=[\s/>])(?:[^<>"']|"[^"\n]*"|'[^'\n]*')*>/gi;

export function stripInlineFormatting(text: string): string {
  return text.includes('<') ? text.replace(inlineMarkup, (tag) => /^<br\b/i.test(tag) ? ' ' : '') : text;
}
