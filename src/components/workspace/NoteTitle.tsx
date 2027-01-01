import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { InlineRename } from './useInlineRename';
import './noteTitle.css';

/** A real text caret keeps the click position, selection and native undo within the filename. */
export function EditableName({ title, rename, inTree = false }: { title: string; rename: InlineRename; inTree?: boolean }) {
  const field = useRef<HTMLSpanElement>(null);
  const errorId = useId();
  const [edited, setEdited] = useState(false);
  const pending = useRef(false);
  const skipBlur = useRef(false);
  const { failure } = rename;
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    const name = failure?.name ?? title;
    if (node.textContent !== name) node.textContent = name;
    if (inTree || failure) {
      node.focus({ preventScroll: true });
      window.getSelection()?.selectAllChildren(node);
      if (inTree) node.scrollIntoView?.({ block: 'nearest' });
    }
  }, [failure, inTree, title]);

  const commit = (node: HTMLElement, explicit: boolean) => {
    if (pending.current) return;
    const value = (node.textContent ?? '').replace(/[\r\n]+/g, ' ');
    if (failure && !edited && !explicit) return;
    setEdited(false);
    if (value === title || value.trim().replace(/\.md$/i, '').trim() === title) {
      node.textContent = title;
      if (inTree || failure) rename.cancel();
      return;
    }
    pending.current = true;
    void rename.submit(value).finally(() => { pending.current = false; });
  };

  return <>
    <span ref={field} role="textbox" tabIndex={0} aria-label={`Rename ${title}`} data-testid={inTree ? 'tree-rename' : 'note-title-input'}
      className="editable-note-name" contentEditable="plaintext-only" suppressContentEditableWarning spellCheck={false}
      aria-invalid={!!failure && !edited} aria-describedby={failure && !edited ? errorId : undefined}
      onInput={() => setEdited(true)}
      onBlur={event => { if (!skipBlur.current) commit(event.currentTarget, false); }}
      onKeyDown={event => {
        if (inTree) event.stopPropagation();
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        const node = event.currentTarget;
        skipBlur.current = true;
        node.blur();
        skipBlur.current = false;
        if (event.key === 'Escape') {
          node.textContent = title;
          setEdited(false);
          rename.cancel();
        } else commit(node, true);
      }}>{title}</span>
    {failure && !edited && <span className="inline-rename-error" role="alert" id={errorId}>{failure.message}</span>}
  </>;
}

export function NoteTitle({ title, rename, onRename, className }: { title: string; rename?: InlineRename; onRename?: () => void; className?: string }) {
  return <h1 className={className} data-testid="note-title">{rename ? <EditableName title={title} rename={rename} />
    : onRename ? <button type="button" className="note-title-button" onClick={onRename} aria-label={`Rename ${title}`} title="Rename note">{title}</button> : title}</h1>;
}
