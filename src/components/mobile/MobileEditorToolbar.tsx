import { redo, undo } from '@codemirror/commands';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { useEffect, useState } from 'react';

export interface MobileEditorToolbarProps {
  view: EditorView | null;
  visible: boolean;
  onDone?: () => void;
}

function toggleLinePrefix(view: EditorView, prefix: string) {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.from);
  const hasPrefix = line.text.startsWith(prefix);
  view.dispatch({
    changes: hasPrefix
      ? { from: line.from, to: line.from + prefix.length, insert: '' }
      : { from: line.from, to: line.from, insert: prefix },
    userEvent: 'input.format',
  });
  view.focus();
}

function wrapSelection(view: EditorView, before: string, after: string) {
  const { state } = view;
  view.dispatch(
    state.changeByRange(({ from, to }) => {
      const selected = state.sliceDoc(from, to);
      return {
        changes: { from, to, insert: `${before}${selected}${after}` },
        range: EditorSelection.range(from + before.length, to + before.length),
      };
    }),
    { userEvent: 'input.format' },
  );
  view.focus();
}

/**
 * Sticky keyboard-aware Markdown formatting bar (`visualViewport` aware).
 * Uses GPU-composited `transform: translate3d(...)` and sits above `MobileTabBar`
 * whenever no software keyboard is visible (`keyboardOffset === 0`).
 */
export function MobileEditorToolbar({ view, visible, onDone }: MobileEditorToolbarProps) {
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  useEffect(() => {
    if (!visible || typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => {
      const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardOffset(offset);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [visible]);

  if (!visible || !view) return null;

  const preventFocusLoss = (event: React.MouseEvent | React.PointerEvent) => {
    event.preventDefault();
  };

  return (
    <div
      className={`mobile-editor-toolbar ${keyboardOffset === 0 ? 'is-above-tabbar' : ''}`}
      role="toolbar"
      aria-label="Markdown Formatting"
      data-testid="mobile-editor-toolbar"
      style={{ transform: `translate3d(0, -${keyboardOffset}px, 0)` }}
    >
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Heading 1"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => toggleLinePrefix(view, '# ')}
        data-testid="mobile-fmt-h1"
      >
        H1
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Heading 2"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => toggleLinePrefix(view, '## ')}
        data-testid="mobile-fmt-h2"
      >
        H2
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Bold"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => wrapSelection(view, '**', '**')}
        data-testid="mobile-fmt-bold"
      >
        B
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Checklist"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => toggleLinePrefix(view, '- [ ] ')}
        data-testid="mobile-fmt-checklist"
      >
        ☑
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Wikilink"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => wrapSelection(view, '[[', ']]')}
        data-testid="mobile-fmt-wikilink"
      >
        [[ ]]
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Undo"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => {
          undo(view);
          view.focus();
        }}
        data-testid="mobile-fmt-undo"
      >
        ↶
      </button>
      <button
        type="button"
        className="mobile-format-btn"
        aria-label="Redo"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => {
          redo(view);
          view.focus();
        }}
        data-testid="mobile-fmt-redo"
      >
        ↷
      </button>
      <button
        type="button"
        className="mobile-format-btn is-done"
        aria-label="Done editing"
        onMouseDown={preventFocusLoss}
        onPointerDown={preventFocusLoss}
        onClick={() => {
          view.contentDOM.blur();
          onDone?.();
        }}
        data-testid="mobile-fmt-done"
      >
        Done
      </button>
    </div>
  );
}
