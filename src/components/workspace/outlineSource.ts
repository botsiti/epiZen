import type { EditorView } from '@codemirror/view';
import { useMemo } from 'react';

/** The open outline subscribes to the active editor only. Keep the document
 * immutable and defer reading its text until typing has paused briefly. */
function createOutlineSource(path: string, tab: number) {
  let view: EditorView | null = null;
  let timer: ReturnType<typeof setTimeout>;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(fn => fn());
  return {
    path, tab,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    document: () => view?.state.doc,
    editor: () => view,
    attach(editor: EditorView) {
      view = editor;
      notify();
      return () => {
        clearTimeout(timer);
        view = null;
        notify();
      };
    },
    changed() {
      clearTimeout(timer);
      timer = setTimeout(notify, 120);
    },
  };
}

export type OutlineSource = ReturnType<typeof createOutlineSource>;

export function useOutlineSource(path: string | undefined, tab: number) {
  return useMemo(() => path ? createOutlineSource(path, tab) : undefined, [path, tab]);
}
