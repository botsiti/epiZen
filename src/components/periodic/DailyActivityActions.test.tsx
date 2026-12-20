import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { editCaptureInNote, removeCaptureFromNote, restoreCaptureInNote, type CaptureEdit, type CaptureRef, type RemovedCapture } from '../../lib/captureEdits';
import { projectDailyActivity } from '../../lib/dailyActivity';
import { day } from '../../lib/dates';
import { DailyActivitySection } from './DailyActivity';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  revealFile: vi.fn(() => Promise.resolve()),
  openExternalUrl: vi.fn(() => Promise.resolve()),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DATE = day(2026, 11, 19);
const DAY_PATH = 'Calendar/19.12.2026.md';
const LINK = '- 09:12 [Release notes](https://example.com/notes) [captured:: 2026-12-19T09:12:00+00:00] ^cap-aaaaaaaaaaaa';
const WORDS = '- 10:05 test [captured:: 2026-12-19T10:05:00+00:00] ^cap-bbbbbbbbbbbb';
const DAY = [
  '---', 'done: 0', '---', '', '### Tasks', '- [ ] #daily/code — write the changelog [minutes::30]', '',
  '### Captures', '', LINK, '  worth a second read', WORDS, '', '### stream of consciousness', 'Quiet.', '',
].join('\n');
const FILES: VaultFile[] = [
  { path: DAY_PATH, kind: 'note' },
  { path: 'Notes/Interview questions.md', kind: 'note', created: Date.parse('2026-12-19T15:10:00Z') },
];

/** The section over a live note: writes go through the same Markdown edits NoteView runs, and the rows are projected again. */
function Harness({ initial = DAY, onText, fail, onNoteAction }: {
  initial?: string;
  onText?: (text: string) => void;
  fail?: string;
  onNoteAction?: (path: string, action: 'rename' | 'delete' | 'reveal') => void;
}) {
  const [text, setText] = useState(initial);
  const projection = useMemo(() => projectDailyActivity({ date: DATE, dayPath: DAY_PATH, dayText: text, files: FILES, texts: new Map(), libraryEnabled: false, timeZone: 'UTC' }), [text]);
  const write = (change: (current: string) => string) => {
    if (fail) return Promise.resolve(fail);
    try {
      const next = change(text);
      setText(next);
      onText?.(next);
      return Promise.resolve(undefined);
    } catch (err) {
      return Promise.resolve(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <DailyActivitySection
      projection={projection}
      vaultRoot="/vault"
      onOpenNote={vi.fn()}
      onEditCapture={(ref: CaptureRef, edit: CaptureEdit) => write((current) => editCaptureInNote(current, ref, edit))}
      onDeleteCapture={(ref: CaptureRef, onRemoved?: (removed: RemovedCapture) => void) => write((current) => {
        const { text: next, removed } = removeCaptureFromNote(current, ref);
        onRemoved?.(removed);
        return next;
      })}
      onRestoreCapture={(removed: RemovedCapture) => write((current) => restoreCaptureInNote(current, removed))}
      onNoteAction={onNoteAction}
    />
  );
}

const rowOf = (title: string) => screen.getByRole('button', { name: title }).closest('li')!;

afterEach(() => {
  vi.useRealTimers();
});

describe('Activity row actions', () => {
  it('replaces the web view menu with epiZen’s own on a right-click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const row = rowOf('Release notes');
    const shown = fireEvent.contextMenu(within(row).getByRole('button', { name: 'Release notes' }), { clientX: 120, clientY: 80 });
    expect(shown).toBe(false);
    const menu = screen.getByTestId('activity-menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit…', 'Open link', 'Copy URL', 'Delete']);
    expect(menu).toHaveAttribute('aria-label', 'Actions for Release notes');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('activity-menu')).toBeNull();
  });

  it('keeps the menu inside the window near its edges', () => {
    render(<Harness />);
    fireEvent.contextMenu(rowOf('test'), { clientX: window.innerWidth + 300, clientY: window.innerHeight + 300 });
    const menu = screen.getByTestId('activity-menu');
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(window.innerHeight - 8);
  });

  it('edits a capture inline and writes only its own line back to the note', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Harness onText={(text) => texts.push(text)} />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Edit test' }));
    const editor = screen.getByTestId('activity-editor');
    const words = within(editor).getByLabelText('Words');
    expect(words).toHaveFocus();
    await user.clear(words);
    await user.type(words, 'call the plumber');
    const time = within(editor).getByLabelText('Time');
    await user.clear(time);
    await user.type(time, '10:40{Enter}');
    expect(texts).toHaveLength(1);
    expect(texts[0]).toBe(DAY.replace(WORDS, '- 10:40 call the plumber [captured:: 2026-12-19T10:40:00+00:00] ^cap-bbbbbbbbbbbb'));
    expect(screen.queryByTestId('activity-editor')).toBeNull();
    // The row follows the note at once, with no leftover or duplicate row.
    expect(screen.getAllByTestId('activity-row').map((row) => within(row).getAllByRole('button')[0]!.textContent)).toEqual(['Interview questions', 'call the plumber', 'Release notes']);
    expect(within(rowOf('call the plumber')).getByText('10:40')).toBeInTheDocument();
    expect(screen.getByTestId('activity-live-region')).toHaveTextContent('Saved test.');
  });

  it('edits a link’s title, address and note from the menu, saving with ⌘↵', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Harness onText={(text) => texts.push(text)} />);
    fireEvent.contextMenu(rowOf('Release notes'), { clientX: 10, clientY: 10 });
    await user.click(screen.getByRole('menuitem', { name: 'Edit…' }));
    const editor = screen.getByTestId('activity-editor');
    expect(within(editor).getByLabelText('Title')).toHaveValue('Release notes');
    expect(within(editor).getByLabelText('Link')).toHaveValue('https://example.com/notes');
    await user.clear(within(editor).getByLabelText('Link'));
    await user.type(within(editor).getByLabelText('Link'), 'https://example.org/v2');
    const note = within(editor).getByLabelText('Note');
    expect(note).toHaveValue('worth a second read');
    await user.clear(note);
    await user.type(note, 'read twice');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(texts[0]).toBe(DAY.replace(`${LINK}\n  worth a second read`,
      '- 09:12 [Release notes](https://example.org/v2) [captured:: 2026-12-19T09:12:00+00:00] ^cap-aaaaaaaaaaaa\n  read twice'));
  });

  it('cancels with Escape and writes nothing; a refused write keeps the editor and its draft', async () => {
    const user = userEvent.setup();
    const onText = vi.fn();
    const { unmount } = render(<Harness onText={onText} />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Edit test' }));
    await user.type(screen.getByLabelText('Words'), ' more');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('activity-editor')).toBeNull();
    expect(onText).not.toHaveBeenCalled();
    unmount();

    render(<Harness fail="The note changed on disk." />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Edit test' }));
    await user.type(screen.getByLabelText('Words'), ' more{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('The note changed on disk.');
    expect(screen.getByLabelText('Words')).toHaveValue('test more');
  });

  it('refuses a malformed time before writing', async () => {
    const user = userEvent.setup();
    const onText = vi.fn();
    render(<Harness onText={onText} />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Edit test' }));
    await user.clear(screen.getByLabelText('Time'));
    await user.type(screen.getByLabelText('Time'), '9.5{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('HH:MM');
    expect(onText).not.toHaveBeenCalled();
  });

  it('deletes a capture at once, leaving its neighbours intact, and Undo puts its exact lines back', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Harness onText={(text) => texts.push(text)} />);
    await user.click(within(rowOf('Release notes')).getByRole('button', { name: 'Delete Release notes' }));
    expect(texts).toEqual([DAY.replace(`${LINK}\n  worth a second read\n`, '')]);
    expect(screen.queryByRole('button', { name: 'Release notes' })).toBeNull();
    expect(rowOf('test')).toBeInTheDocument();
    expect(screen.getByTestId('activity-toast')).toHaveTextContent('Deleted Release notes');
    expect(screen.getByTestId('activity-live-region')).toHaveTextContent('Deleted Release notes from the daily note.');

    await user.click(screen.getByTestId('activity-undo'));
    expect(texts[1]).toBe(DAY);
    expect(rowOf('Release notes')).toBeInTheDocument();
    expect(screen.queryByTestId('activity-toast')).toBeNull();
    expect(screen.getByTestId('activity-live-region')).toHaveTextContent('Restored Release notes.');

    // The menu deletes the same way.
    fireEvent.contextMenu(rowOf('Release notes'), { clientX: 10, clientY: 10 });
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(texts[2]).toBe(DAY.replace(`${LINK}\n  worth a second read\n`, ''));
  });

  it('notes a capture’s files stay in the vault, and a refused delete keeps the row and says why', async () => {
    const user = userEvent.setup();
    const photo = '- 08:12 ![[_attachments/harbour.jpg]] [captured:: 2026-12-19T08:12:00+00:00] ^cap-cccccccccccc';
    const withPhoto = DAY.replace(WORDS, `${WORDS}\n${photo}`);
    const { unmount } = render(<Harness initial={withPhoto} />);
    await user.click(screen.getByRole('button', { name: 'Delete harbour.jpg' }));
    expect(screen.getByTestId('activity-toast')).toHaveTextContent('Its files stay in your vault');
    unmount();

    render(<Harness fail="The note changed on disk." />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Delete test' }));
    expect(rowOf('test')).toBeInTheDocument();
    expect(screen.getByTestId('activity-toast')).toHaveTextContent('The note changed on disk.');
    expect(screen.queryByTestId('activity-undo')).toBeNull();
  });

  it('offers Undo for six seconds only', async () => {
    vi.useFakeTimers();
    render(<Harness />);
    fireEvent.click(within(rowOf('test')).getByRole('button', { name: 'Delete test' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('activity-undo')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5900); });
    expect(screen.getByTestId('activity-undo')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByTestId('activity-toast')).toBeNull();
  });

  it('offers a created note honest note actions, through the app’s confirming dialogs', async () => {
    const user = userEvent.setup();
    const onNoteAction = vi.fn();
    render(<Harness onNoteAction={onNoteAction} />);
    const row = rowOf('Interview questions');
    expect(within(row).queryByRole('button', { name: /^Edit / })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'More actions for Interview questions' }));
    const menu = screen.getByTestId('activity-menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Open note', 'Copy link', 'Reveal in Finder', 'Rename note…', 'Delete note…']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete note…' }));
    expect(onNoteAction).toHaveBeenCalledWith('Notes/Interview questions.md', 'delete');
  });

  it('leaves the system text menu to the editor’s own fields', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(within(rowOf('test')).getByRole('button', { name: 'Edit test' }));
    let shown = true;
    act(() => { shown = fireEvent.contextMenu(screen.getByLabelText('Words')); });
    expect(shown).toBe(true);
    expect(screen.queryByTestId('activity-menu')).toBeNull();
  });
});
