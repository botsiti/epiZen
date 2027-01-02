import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { extractHeadings, type NoteHeading } from '../../lib/headingLinks';
import { NoteOutline } from './NoteOutline';
import type { OutlineSource } from './outlineSource';

interface Props {
  source: OutlineSource;
  text?: string;
  main: RefObject<HTMLElement | null>;
  onJump: (heading: NoteHeading) => void;
}

export function OutlinePanel({ source, text, main, onJump }: Props) {
  const draft = useSyncExternalStore(source.subscribe, source.document, source.document);
  const headings = useMemo(() => extractHeadings(draft?.toString() ?? text ?? ''), [draft, text]);
  const [active, setActive] = useState<number>();
  const clicked = useRef<number | undefined>(undefined);

  useEffect(() => {
    const pane = main.current;
    if (!pane || !headings.length) return;
    let frame = 0;
    const lines = new Set(headings.map(heading => heading.line));
    const measure = () => {
      frame = 0;
      const bounds = pane.getBoundingClientRect();
      const top = bounds.top + 64;
      const editor = source.editor();
      let line = headings[0]!.line;
      const selected = clicked.current;
      const visibleChoice = (y: number) => y >= bounds.top - 2 && y < bounds.bottom &&
        (y <= top || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 2);
      // Near the end of a note several headings may share the same scroll position.
      // Keep the user's choice while that heading is still in view.
      if (editor) {
        const doc = editor.state.doc;
        if (selected && selected <= doc.lines) {
          const y = editor.documentTop + editor.lineBlockAt(doc.line(selected).from).top;
          if (visibleChoice(y)) return;
        }
        const block = editor.lineBlockAtHeight(Math.max(0, top - editor.documentTop));
        const first = doc.lineAt(block.from).number;
        for (const h of headings) {
          if (h.line > first) break;
          line = h.line;
        }
      } else {
        const body = pane.querySelector('article.note .note-body');
        if (!body) return;
        if (selected) {
          const y = body.querySelector('[data-outline-line="' + selected + '"]')?.getBoundingClientRect().top;
          if (y !== undefined && visibleChoice(y)) return;
        }
        // Check only a handful of positions even in a long, progressively rendered article.
        const nodes = body.querySelectorAll<HTMLElement>('[data-outline-line]');
        let lo = 0, hi = nodes.length;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (nodes[mid]!.getBoundingClientRect().top > top) hi = mid;
          else lo = mid + 1;
        }
        while (lo > 0) {
          const at = Number(nodes[--lo]!.dataset.outlineLine);
          if (lines.has(at)) { line = at; break; }
        }
      }
      clicked.current = undefined;
      setActive(line);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    schedule();
    pane.addEventListener('scroll', schedule, { passive: true });
    return () => {
      pane.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, [headings, main, source]);

  return <NoteOutline headings={headings} activeLine={active} onJump={heading => {
    clicked.current = heading.line;
    setActive(heading.line);
    onJump(heading);
  }} />;
}
