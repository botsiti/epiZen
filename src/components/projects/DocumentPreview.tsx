import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search, Tool } from './ProjectUI';
import { Symbol } from './Symbol';

/** Render only the active hit as a node, even when a short search matches
 * thousands of times. Project Markdown and HTML always remain literal text. */
export function DocumentPreview({ text, onTask }: { text: string; onTask?: (title: string) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const documentText = useRef<HTMLPreElement>(null);
  const [query, search] = useState('');
  const [cursor, setCursor] = useState(0);
  const [selected, select] = useState('');
  const hits = useMemo(() => {
    if (!query) return [];
    const pattern = new RegExp(query.replace(/[.*+?^$|(){}[\]\\]/g, '\\$&'), 'giu');
    return Array.from(text.matchAll(pattern), match => match.index);
  }, [text, query]);
  const start = hits[cursor];
  useLayoutEffect(() => {
    const preview = documentText.current;
    const match = preview?.querySelector('mark');
    if (preview && match) {
      preview.scrollTop += match.getBoundingClientRect().top - preview.getBoundingClientRect().top - (preview.clientHeight - match.offsetHeight) / 2;
    }
  }, [start, query]);

  useEffect(() => {
    if (!onTask) return;
    const readSelection = () => {
      const area = documentText.current;
      const selection = document.getSelection();
      if (!area || !selection || selection.isCollapsed || !area.contains(selection.anchorNode) || !area.contains(selection.focusNode)) {
        select('');
        return;
      }
      select(selection.toString().trim().replace(/\s+/g, ' '));
    };
    document.addEventListener('selectionchange', readSelection);
    return () => document.removeEventListener('selectionchange', readSelection);
  }, [onTask]);

  const step = (direction: number) => {
    if (hits.length) setCursor(i => (i + direction + hits.length) % hits.length);
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'f' && key !== 'g') return;
      e.preventDefault();
      e.stopPropagation();
      if (key === 'g') step(e.shiftKey ? -1 : 1);
      else {
        const input = panel.current?.querySelector('input');
        input?.focus(); input?.select();
      }
    };
    document.addEventListener('keydown', keys, true);
    return () => document.removeEventListener('keydown', keys, true);
  });
  const tooLong = selected.length > 500;
  return <div ref={panel} className="biz-reader">
    <div className="biz-reader-tools" onKeyDown={event => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
        event.preventDefault(); step(event.shiftKey ? -1 : 1);
      }
    }}>
      <Search label="Find in document" value={query} onChange={value => { search(value); setCursor(0); }}/>
      {query && <span className="biz-match" role="status">{hits.length ? (cursor + 1) + ' of ' + hits.length : 'No matches'}</span>}
      <Tool name="up" label="Previous match" disabled={hits.length < 2} onClick={() => step(-1)}/>
      <Tool name="down" label="Next match" disabled={hits.length < 2} onClick={() => step(1)}/>
      {onTask && <button className="biz-btn" type="button" disabled={tooLong} onMouseDown={event => event.preventDefault()}
        onClick={() => onTask(selected)} title="Select a passage to use it as the task name">
        <Symbol name="plus" size={15}/>{selected ? 'Task from selection' : 'Add task'}
      </button>}
    </div>
    {tooLong && <p className="biz-caption" role="status">Select up to 500 characters for a task.</p>}
    <pre className="biz-preview" ref={documentText} tabIndex={0}>{start === undefined ? text || 'Empty document' :
      <>{text.slice(0, start)}<mark>{text.slice(start, start + query.length)}</mark>{text.slice(start + query.length)}</>}</pre>
  </div>;
}
