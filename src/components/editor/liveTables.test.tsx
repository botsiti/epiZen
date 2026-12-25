/* @vitest-environment jsdom */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '../Editor';

function getView(): EditorView {
  const cm = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = cm && EditorView.findFromDOM(cm);
  if (!view) throw new Error('Missing CodeMirror EditorView');
  return view;
}

describe('liveTables visual editor', () => {
  it('renders a dark grid table with bold headers, alignments, inline Markdown, and zero raw pipes', () => {
    const initial = [
      'Above',
      '',
      '| Name | Status | Link |',
      '| :--- | :---: | ---: |',
      '| **Alpha** | `done` | [[Note#Heading\\|Display]] |',
      '| *Beta* | ~~old~~ | [Site](https://example.com) |',
      '',
      'Below',
    ].join('\n');

    render(<Editor live initial={initial} lineSeparator={'\n'} />);

    const tableWrap = screen.getByTestId('live-table');
    const headers = tableWrap.querySelectorAll('thead th');
    expect(headers).toHaveLength(3);
    expect(headers[0]).toHaveAttribute('data-align', 'left');
    expect(headers[1]).toHaveAttribute('data-align', 'center');
    expect(headers[2]).toHaveAttribute('data-align', 'right');
    expect(headers[0]!.textContent).toBe('Name');

    // No raw markdown separator pipes should appear in the rendered table.
    expect(tableWrap.textContent).not.toContain('| ---');
    expect(tableWrap.querySelector('tbody strong')).toHaveTextContent('Alpha');
    expect(tableWrap.querySelector('tbody code')).toHaveTextContent('done');
    const wiki = tableWrap.querySelector<HTMLElement>('[data-wikilink]');
    expect(wiki).toHaveAttribute('data-wikilink', 'Note#Heading');
    expect(wiki).toHaveTextContent('Display');
    expect(tableWrap.querySelector('tbody em')).toHaveTextContent('Beta');
    expect(tableWrap.querySelector('tbody del')).toHaveTextContent('old');
    const link = tableWrap.querySelector<HTMLAnchorElement>('tbody a');
    expect(link?.href).toBe('https://example.com/');
  });

  it('supports click-to-edit, IME composition safety, escaped pipes, and Cmd+Z undo/redo', () => {
    const onChange = vi.fn();
    const initial = '| Col A | Col B |\n| --- | --- |\n| one | two |\n';
    render(<Editor live initial={initial} lineSeparator={'\n'} onChange={onChange} />);
    const view = getView();

    const firstBodyCell = screen.getByTestId('live-table').querySelector<HTMLElement>('tbody tr:first-child td:first-child .live-table-display')!;
    fireEvent.click(firstBodyCell);

    const input = screen.getByLabelText<HTMLTextAreaElement>('Row 1 column 1');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('one');

    // IME composition should defer commit until compositionend
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: '[[Plan#Q1|Roadmap]]' } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);
    expect(onChange).toHaveBeenLastCalledWith('| Col A | Col B |\n| --- | --- |\n| [[Plan#Q1\\|Roadmap]] | two |\n');
    // Same textarea stays focused (zero flicker)
    expect(document.activeElement).toBe(input);

    // Undo via Cmd+Z restores previous cell value
    fireEvent.keyDown(input, { key: 'z', metaKey: true });
    expect(view.state.doc.toString()).toBe(initial);
    expect(input.value).toBe('one');

    // Redo via Cmd+Shift+Z restores edited value
    fireEvent.keyDown(input, { key: 'z', metaKey: true, shiftKey: true });
    expect(view.state.doc.toString()).toBe('| Col A | Col B |\n| --- | --- |\n| [[Plan#Q1\\|Roadmap]] | two |\n');
    expect(input.value).toBe('[[Plan#Q1|Roadmap]]');
  });

  it('navigates with Tab, Shift+Tab, Enter, Shift+Enter, ArrowUp/ArrowDown, and appends rows on final Tab', () => {
    const initial = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    render(<Editor live initial={initial} lineSeparator={'\n'} />);
    const view = getView();

    const h1 = screen.getByTestId('live-table').querySelector<HTMLElement>('thead th:first-child .live-table-display')!;
    fireEvent.click(h1);
    expect(document.activeElement).toBe(screen.getByLabelText('Header column 1'));

    // Tab moves across cells: (0,0) -> (0,1) -> (1,0) -> (1,1)
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('Header column 2'));

    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('Row 1 column 1'));

    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('Row 1 column 2'));

    // Tab on the final cell appends a new empty body row and focuses Row 2 column 1
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(view.state.doc.toString()).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n');
    expect(document.activeElement).toBe(screen.getByLabelText('Row 2 column 1'));

    // Shift+Tab moves back to Row 1 column 2
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByLabelText('Row 1 column 2'));

    // ArrowUp moves to Header column 2; ArrowDown moves back to Row 1 column 2
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByLabelText('Header column 2'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByLabelText('Row 1 column 2'));

    // Shift+Enter inserts <br> inside the cell
    const r1c2 = document.activeElement as HTMLTextAreaElement;
    r1c2.setSelectionRange(1, 1);
    fireEvent.keyDown(r1c2, { key: 'Enter', shiftKey: true });
    expect(r1c2.value).toBe('2<br>');
    expect(view.state.doc.toString()).toContain('| 1 | 2<br> |');

    // Enter moves to Row 2 column 2, then Enter on empty trailing row exits table to CodeMirror
    fireEvent.keyDown(r1c2, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByLabelText('Row 2 column 2'));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(screen.queryByLabelText('Row 2 column 2')).toBeNull();
  });

  it('appends rows and columns via the subtle + handles and supports Source mode toggle', () => {
    const initial = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const props = { initial, lineSeparator: '\n' as const };
    const page = render(<Editor {...props} live />);
    const view = getView();

    fireEvent.click(screen.getByTestId('table-add-col'));
    expect(view.state.doc.toString()).toBe('| A | B |  |\n| --- | --- | --- |\n| 1 | 2 |  |\n');

    fireEvent.click(screen.getByTestId('table-add-row'));
    expect(view.state.doc.toString()).toBe('| A | B |  |\n| --- | --- | --- |\n| 1 | 2 |  |\n|  |  |  |\n');

    // Switching to Source mode shows raw pipe syntax cleanly
    page.rerender(<Editor {...props} live={false} />);
    expect(screen.queryByTestId('live-table')).toBeNull();
    expect(view.contentDOM.textContent).toContain('| --- | --- | --- |');

    // Switching back to Live Preview restores the visual grid
    page.rerender(<Editor {...props} live />);
    expect(screen.getByTestId('live-table')).toBeInTheDocument();
  });

  it('renders crisp table grid without mutating in read-only mode', () => {
    const onChange = vi.fn();
    const initial = '| Key | Value |\n| --- | --- |\n| mode | locked |\n';
    render(
      <Editor
        live
        initial={initial}
        lineSeparator={'\n'}
        onChange={onChange}
        extensions={[EditorState.readOnly.of(true)]}
      />,
    );

    const wrap = screen.getByTestId('live-table');
    expect(wrap.querySelector('.live-table')).toHaveClass('is-readonly');
    expect(screen.queryByTestId('table-add-col')).toBeNull();
    expect(screen.queryByTestId('table-add-row')).toBeNull();

    const cell = wrap.querySelector<HTMLElement>('tbody td .live-table-display')!;
    act(() => { fireEvent.click(cell); });
    expect(wrap.querySelector('textarea')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
