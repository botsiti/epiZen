import { Menu } from '@tauri-apps/api/menu';
import { undo } from '@codemirror/commands';
import { forceParsing } from '@codemirror/language';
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
    render(<Editor toolbar formatting initial={'до факт после\r\n'} lineSeparator={'\r\n'} onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
    act(() => view.dispatch({ selection: { anchor: 3, head: 7 } }));
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    click('Highlight colors'); click('Highlight · Yellow');
    expect(onChange).toHaveBeenLastCalledWith('до <span style="background:#fff88f">факт</span> после\r\n');
    click('Highlight colors'); click('Highlight · Cyan');
    expect(onChange).toHaveBeenLastCalledWith('до <span style="background:#b1ffff">факт</span> после\r\n');
    click('Highlight colors'); click('Highlight · Cyan');
    expect(onChange).toHaveBeenLastCalledWith('до факт после\r\n');
    click('Text colors');
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom hex colour' }), { target: { value: '#612a' } });
    click('Apply');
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

it('renders editable Obsidian color and underline wrappers while preserving the exact source', () => {
  const initial = 'Heading\n\n<span style="background:#d3f8b6">Color **here**</span>\n- <font color="#00b050"><u>green</u></font> and <sup>2</sup> · ф<sup></sup>акт\n\n`<u>literal</u>`\n\n<u>unfinished';
  const onChange = vi.fn();
  const page = render(<Editor initial={initial} lineSeparator={'\n'} onChange={onChange} live />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  const dom = view.contentDOM;
  // CodeMirror may yield partway through the initial Markdown parse on a busy runner.
  act(() => { expect(forceParsing(view, view.state.doc.length)).toBe(true); });
  expect(dom.querySelector('mark')).toHaveStyle({ backgroundColor: '#d3f8b6', color: '#171a1d' });
  expect(dom.querySelector('u')).toHaveTextContent('green');
  expect(dom.querySelector('span[style*="color:"] u, u span[style*="color:"]')).toBeTruthy();
  expect(dom.querySelector('sup')).toHaveTextContent('2');
  expect(dom.textContent).toContain('факт');
  expect(dom.textContent).toContain('<u>literal</u>');
  expect(dom.textContent).toContain('<u>unfinished');
  act(() => view.dispatch({ selection: { anchor: initial.indexOf('green') + 2 } }));
  expect(dom.textContent).not.toContain('<font');
  expect(dom.textContent).not.toContain('background:');
  expect(onChange).not.toHaveBeenCalled();
  act(() => view.dispatch({ changes: { from: view.state.selection.main.head, insert: 'X' } }));
  expect(onChange).toHaveBeenLastCalledWith(initial.replace('green', 'grXeen'));
  page.rerender(<Editor initial={initial} lineSeparator={'\n'} onChange={onChange} live={false} />);
  expect(dom.textContent).toContain('<span style="background:#d3f8b6">');
  expect(dom.querySelector('mark')).toBeNull();
  act(() => { undo(view); });
  expect(view.state.doc.toString()).toBe(initial);
});

it('applies a native selection-menu command through the editor undo history', async () => {
  const popup = vi.fn().mockResolvedValue(undefined), close = vi.fn().mockResolvedValue(undefined);
  const native = vi.spyOn(Menu, 'new').mockResolvedValue({ popup, close } as unknown as Menu);
  try {
    const { unmount } = render(<Editor formatting initial="Before formula after" lineSeparator={'\n'} onChange={vi.fn()} />);
    const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
    act(() => view.dispatch({ selection: { anchor: 7, head: 14 } }));
    fireEvent.contextMenu(view.contentDOM, { clientX: 85, clientY: 110 });
    await vi.waitFor(() => expect(popup).toHaveBeenCalledOnce());
    const entries = native.mock.calls[0]![0]!.items!;
    const math = entries.find((entry) => 'text' in entry && entry.text === 'Insert math block');
    if (!math || !('action' in math) || !math.action) throw new Error('Missing math command');
    act(() => math.action?.('math'));
    expect(view.state.doc.toString()).toBe('Before \n$$\nformula\n$$\n after');
    act(() => { undo(view); });
    expect(view.state.doc.toString()).toBe('Before formula after');
    unmount();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  } finally { native.mockRestore(); }
});

it('keeps a triple-clicked sentence on one line, including backwards selections and CRLF', () => {
  const onChange = vi.fn();
  const first = 'Выбрано предложение.';
  render(<Editor toolbar live initial={first + '  \r\nДальше.'} lineSeparator={'\r\n'} onChange={onChange} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: first.length + 3, head: 0 } }));
  fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
  expect(onChange).toHaveBeenLastCalledWith(`==${first}==  \r\nДальше.`);
  expect(view.contentDOM.querySelector('mark')).toHaveTextContent(first);
  expect(view.contentDOM.textContent).not.toContain('==');
  expect(view.state.selection.main.head).toBe(2);
  fireEvent.keyDown(view.contentDOM, { key: '£', code: 'Digit3', altKey: true });
  expect(onChange).toHaveBeenLastCalledWith(`<span style="background:#abcfff">${first}</span>  \r\nДальше.`);
  fireEvent.keyDown(view.contentDOM, { key: '0', altKey: true });
  expect(onChange).toHaveBeenLastCalledWith(first + '  \r\nДальше.');
});

it('highlights each selected line, leaves the list shape intact and removes the entire change in one undo', () => {
  const initial = '## Header\n- [ ] Alpha  \n\n> Last\nUnselected.';
  render(<Editor toolbar live initial={initial} lineSeparator={'\n'} onChange={vi.fn()} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: 0, head: initial.indexOf('Unselected') } }));
  const toggle = () => fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
  toggle();
  expect(view.state.doc.toString()).toBe('## ==Header==\n- [ ] ==Alpha==  \n\n> ==Last==\nUnselected.');
  act(() => { undo(view); });
  expect(view.state.doc.toString()).toBe(initial);
  toggle();
  toggle();
  expect(view.state.doc.toString()).toBe(initial);
  act(() => view.dispatch({ selection: { anchor: 2 } }));
  fireEvent.keyDown(view.contentDOM, { key: '1', altKey: true });
  expect(view.state.doc.toString()).toBe(initial);
});

it('changes only the selected part of a highlight and clears several colours together', () => {
  render(<Editor toolbar live initial="==One two three==." lineSeparator={'\n'} onChange={vi.fn()} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: 6, head: 9 } }));
  fireEvent.keyDown(view.contentDOM, { key: '3', altKey: true });
  expect(view.state.doc.toString()).toBe('==One== <span style="background:#abcfff">two</span> ==three==.');
  act(() => view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }));
  fireEvent.keyDown(view.contentDOM, { key: '0', altKey: true });
  expect(view.state.doc.toString()).toBe('One two three.');
});

it('can start a colored highlight with an empty selection and remove it without leaving a tag', () => {
  render(<Editor toolbar live initial="" lineSeparator={'\n'} onChange={vi.fn()} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  const mint = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Highlight colors' }));
    fireEvent.click(screen.getByRole('button', { name: 'Highlight · Mint' }));
  };
  mint();
  expect(view.state.doc.toString()).toBe('<span style="background:#affad1"></span>');
  mint();
  expect(view.state.doc.length).toBe(0);
});

it('preserves unselected text when a new selection crosses differently coloured marks', () => {
  const initial = '==One two== and <span style="background:#abcfff">three four</span>';
  render(<Editor toolbar live initial={initial} lineSeparator={'\n'} onChange={vi.fn()} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: initial.indexOf('two'), head: initial.indexOf(' four') } }));
  fireEvent.keyDown(view.contentDOM, { key: '0', altKey: true });
  expect(view.state.doc.toString()).toBe('==One== two and three <span style="background:#abcfff">four</span>');
});

it.each([true, false])('keeps YAML, code, tables, callout markers and block IDs intact when formatting a broad selection (live=%s)', live => {
  const header = '---\ntags: [paper]\n---\n\n';
  const rest = '\n\n```js\nconst a = 1;\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n';
  const initial = header + 'Opening ^start\n\n> [!note] Title\n> Details' + rest;
  render(<Editor toolbar live={live} initial={initial} lineSeparator={'\n'} onChange={vi.fn()} />);
  const view = EditorView.findFromDOM(screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: 0, head: initial.length } }));
  fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));
  expect(view.state.doc.toString()).toBe(header + '==Opening== ^start\n\n> [!note] ==Title==\n> ==Details==' + rest);
});
