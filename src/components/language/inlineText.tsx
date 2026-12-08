import { Fragment, type JSX } from 'react';

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;

/**
 * Safely renders lightweight inline Markdown emphasis (`**bold**`, `*italic*`, `` `code` ``)
 * as React elements — zero HTML injection, crisp readability for ADHD-friendly rule cards.
 */
export function InlineEmphasis({ text }: { text: string }): JSX.Element {
  if (!text) return <></>;
  const parts = text.split(INLINE_TOKEN_RE);
  return (
    <>
      {parts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return <strong key={idx}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return <em key={idx}>{part.slice(1, -1)}</em>;
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          return <code key={idx}>{part.slice(1, -1)}</code>;
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </>
  );
}
