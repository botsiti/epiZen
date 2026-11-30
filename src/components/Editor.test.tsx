import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Editor } from './Editor';

/** Inserts text at the end, as a paste does. */
function paste(text: string) {
  const host = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = host && EditorView.findFromDOM(host);
  if (!view) throw new Error('no editor');
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.paste' });
}

describe('Editor', () => {
  it('renders highlights inline, reveals markup at the caret, and keeps a single undo history across modes', () => {
    const onChange = vi.fn();
    const initial = 'Intro\n\nSelect these words';
    const props = { initial, lineSeparator: '\n' as const, onChange, toolbar: true };
    const page = render(<Editor {...props} live />);
    const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
    act(() => view.dispatch({ selection: { anchor: 7, head: initial.length } }));
    fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
    expect(onChange).toHaveBeenLastCalledWith('Intro\n\n==Select these words==');
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    expect(view.contentDOM.querySelector('.cm-note-highlight')).toHaveTextContent('Select these words');
    expect(view.contentDOM.textContent).not.toContain('==');
    act(() => view.dispatch({ selection: { anchor: 12 } }));
    expect(view.contentDOM.textContent).toContain('==');
    page.rerender(<Editor {...props} live={false} />);
    expect(view.state.doc.toString()).toBe('Intro\n\n==Select these words==');
    act(() => { undo(view); });
    expect(view.state.doc.toString()).toBe(initial);
  });

  it('keeps a CRLF note CRLF when LF text is pasted into it', () => {
    const onChange = vi.fn();
    render(<Editor initial={'---\r\nmood: 7\r\n---\r\nДень\r\n'} lineSeparator={'\r\n'} onChange={onChange} />);
    paste('one\ntwo\rthree');
    expect(onChange).toHaveBeenLastCalledWith('---\r\nmood: 7\r\n---\r\nДень\r\none\r\ntwo\r\nthree');
  });

  it('keeps an LF note LF when CRLF text is pasted into it', () => {
    const onChange = vi.fn();
    render(<Editor initial={'# Day\n'} lineSeparator={'\n'} onChange={onChange} />);
    paste('a\r\nb');
    expect(onChange).toHaveBeenLastCalledWith('# Day\na\nb');
  });

  it('applies, recolours and removes study markup using the retained source selection', () => {
    const onChange = vi.fn();
    render(<Editor formatting initial={'до факт после\r\n'} lineSeparator={'\r\n'} onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
    act(() => view.dispatch({ selection: { anchor: 3, head: 7 } }));
    fireEvent.click(screen.getByText('Format text'));
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    click('Highlight · Yellow');
    expect(onChange).toHaveBeenLastCalledWith('до <span style="background:#fff88f">факт</span> после\r\n');
    click('Highlight · Cyan');
    expect(onChange).toHaveBeenLastCalledWith('до <span style="background:#b1ffff">факт</span> после\r\n');
    click('Highlight · Cyan');
    expect(onChange).toHaveBeenLastCalledWith('до факт после\r\n');
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom hex colour' }), { target: { value: '#612a' } });
    click('Text colour');
    click('Underline');
    expect(onChange).toHaveBeenLastCalledWith('до <font color="#612a"><u>факт</u></font> после\r\n');
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe('факт');
  });

  it('toggles bold around selected text and inserts a Markdown link with the old selection as its label', () => {
    const onChange = vi.fn();
    render(<Editor initial="Before words after" lineSeparator={'\n'} onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
    act(() => view.dispatch({ selection: { anchor: 7, head: 12 } }));
    const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
    fireEvent.keyDown(view.contentDOM, { key: 'b', ...mod });
    expect(onChange).toHaveBeenLastCalledWith('Before **words** after');
    fireEvent.keyDown(view.contentDOM, { key: 'b', ...mod });
    expect(onChange).toHaveBeenLastCalledWith('Before words after');
    fireEvent.keyDown(view.contentDOM, { key: 'k', ...mod });
    expect(onChange).toHaveBeenLastCalledWith('Before [words]() after');
    expect(view.state.selection.main.head).toBe(15);
  });
});
