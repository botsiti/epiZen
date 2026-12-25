/* @vitest-environment jsdom */
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '../Editor';
import { EditorContextMenu } from './EditorContextMenu';

function getView(): EditorView {
  const cm = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = cm && EditorView.findFromDOM(cm);
  if (!view) throw new Error('Missing CodeMirror EditorView');
  return view;
}

describe('EditorContextMenu', () => {
  it('opens on right-click, navigates Insert -> Table via keyboard, inserts 3x2 table, and focuses first header cell', async () => {
    const onChange = vi.fn();
    render(<Editor live formatting initial="Notes" lineSeparator={'\n'} onChange={onChange} />);
    const view = getView();

    // Place caret at end with empty selection, then right-click
    act(() => view.dispatch({ selection: { anchor: 5 } }));
    fireEvent.contextMenu(view.contentDOM, { clientX: 120, clientY: 160 });

    const menu = screen.getByTestId('editor-context-menu');
    expect(menu).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Cut' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Paste' })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: 'Select all' })).toBeEnabled();

    // First enabled item is Insert; pressing ArrowRight opens the Insert submenu and focuses Table
    const insertTrigger = screen.getByTestId('editor-context-insert');
    expect(document.activeElement).toBe(insertTrigger);
    fireEvent.keyDown(menu, { key: 'ArrowRight' });

    const submenu = screen.getByTestId('editor-context-insert-submenu');
    expect(submenu).toBeInTheDocument();
    const tableItem = screen.getByRole('menuitem', { name: 'Table' });
    expect(document.activeElement).toBe(tableItem);
    expect(screen.getByRole('menuitem', { name: 'Callout' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Horizontal rule' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Code block' })).toBeInTheDocument();

    // Click Table -> inserts 3x2 GFM table and places focus inside first header cell
    fireEvent.click(tableItem);
    expect(screen.queryByTestId('editor-context-menu')).toBeNull();
    expect(view.state.doc.toString()).toBe('Notes\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n');

    await waitFor(() => {
      const headerInput = screen.getByLabelText('Header column 1');
      expect(document.activeElement).toBe(headerInput);
    });
  });

  it('inserts Callout, Horizontal rule, and Code block from Insert submenu', () => {
    render(<Editor live initial="" lineSeparator={'\n'} />);
    const view = getView();

    fireEvent.contextMenu(view.contentDOM, { clientX: 40, clientY: 40 });
    fireEvent.mouseEnter(screen.getByTestId('editor-context-insert'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Callout' }));
    expect(view.state.doc.toString()).toBe('> [!note]\n> \n');

    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'Top' }, selection: { anchor: 3 } }));
    fireEvent.contextMenu(view.contentDOM, { clientX: 40, clientY: 40 });
    fireEvent.mouseEnter(screen.getByTestId('editor-context-insert'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Horizontal rule' }));
    expect(view.state.doc.toString()).toBe('Top\n\n---\n');

    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' }, selection: { anchor: 0 } }));
    fireEvent.contextMenu(view.contentDOM, { clientX: 40, clientY: 40 });
    fireEvent.mouseEnter(screen.getByTestId('editor-context-insert'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Code block' }));
    expect(view.state.doc.toString()).toBe('```\n\n```\n');
  });

  it('exposes contextual table actions when right-clicking inside an active table and supports undo', () => {
    const initial = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    render(<Editor live initial={initial} lineSeparator={'\n'} />);
    const view = getView();

    const openOnCell = (selector: string) => {
      const el = screen.getByTestId('live-table').querySelector<HTMLElement>(selector)!;
      fireEvent.contextMenu(el, { clientX: 90, clientY: 90 });
    };

    // Insert row below
    openOnCell('tbody tr:first-child td:first-child');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row below' }));
    expect(view.state.doc.toString()).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n');

    // Insert row above
    openOnCell('tbody tr:first-child td:first-child');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));
    expect(view.state.doc.toString()).toBe('| A | B |\n| --- | --- |\n|  |  |\n| 1 | 2 |\n|  |  |\n');

    // Delete row (remove the blank row 1)
    openOnCell('tbody tr:first-child td:first-child');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete row' }));
    expect(view.state.doc.toString()).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n');

    // Insert column left & right
    openOnCell('thead th:nth-child(2)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column left' }));
    expect(view.state.doc.toString()).toContain('| A |  | B |');

    openOnCell('thead th:nth-child(3)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column right' }));
    expect(view.state.doc.toString()).toContain('| A |  | B |  |');

    // Alignment actions: left, center, right
    openOnCell('thead th:nth-child(1)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Align left' }));
    expect(view.state.doc.toString()).toContain('| :--- |');

    openOnCell('thead th:nth-child(2)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Align center' }));
    expect(view.state.doc.toString()).toContain('| :--- | :---: |');

    openOnCell('thead th:nth-child(3)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Align right' }));
    expect(view.state.doc.toString()).toContain('| :--- | :---: | ---: |');

    // Delete column
    openOnCell('thead th:nth-child(4)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete column' }));
    expect(view.state.doc.toString()).toContain('| A |  | B |');

    // Delete table + Cmd+Z undo brings it right back
    const beforeDelete = view.state.doc.toString();
    openOnCell('thead th:nth-child(1)');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete table' }));
    expect(view.state.doc.toString()).toBe('');
    act(() => { undo(view); });
    expect(view.state.doc.toString()).toBe(beforeDelete);
  });

  it('dismisses on Escape and outside click, supports ArrowUp/ArrowDown/ArrowLeft, and clamps to viewport edges', () => {
    const onClose = vi.fn();
    render(
      <EditorContextMenu
        x={9999}
        y={9999}
        hasSelection={false}
        onInsert={vi.fn()}
        onClipboard={vi.fn()}
        onClose={onClose}
      />,
    );

    const menu = screen.getByTestId('editor-context-menu');
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(window.innerWidth);
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(window.innerHeight);

    // ArrowDown / ArrowUp cycles enabled items (Insert -> Paste -> Select all)
    expect(document.activeElement).toBe(screen.getByTestId('editor-context-insert'));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Paste' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Select all' }));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Paste' }));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByTestId('editor-context-insert'));

    // ArrowRight opens submenu, ArrowLeft closes submenu back to Insert trigger
    fireEvent.keyDown(menu, { key: 'ArrowRight' });
    const submenu = screen.getByTestId('editor-context-insert-submenu');
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Table' }));
    fireEvent.keyDown(submenu, { key: 'ArrowLeft' });
    expect(screen.queryByTestId('editor-context-insert-submenu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('editor-context-insert'));

    // Escape dismisses with restoreFocus = true
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledWith(true);

    // Outside backdrop mousedown also dismisses with restoreFocus = true
    onClose.mockClear();
    fireEvent.mouseDown(screen.getByTestId('editor-context-backdrop'));
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
