import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { readNote, writeNote } from '../lib/api';
import { NoteView } from './NoteView';
import type { PeriodicSpec } from './periodic/types';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn() }));

it('keeps a daily task draft on a conflict, refuses to overwrite the replacement and saves consecutive edits after retry', async () => {
  const path = 'Calendar/2026/days 2026/14.08.2026.md';
  const original = readFileSync(`demo-vault/${path}`, 'utf8');
  const label = 'refactor the settings screen';
  let disk = original;
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, before) => {
    expect(before).toBe(disk);
    disk = next;
    return Promise.resolve();
  });
  const periodic: PeriodicSpec = { period: 'day', date: new Date(2026, 7, 14), dayOf: (date) => ({ date }), weekOf: () => ({}),
    exists: () => true, scales: {}, media: new Map(), categories: ['code'], quests: [], art: () => undefined };
  render(<NoteView path={path} files={[]} periodic={periodic} editing={false} onEditingChange={vi.fn()} onRename={vi.fn()}
    onSaved={vi.fn()} onUnsaved={vi.fn()} linkTargets={[]} onOpenLink={vi.fn()} onOpenNote={vi.fn()} onOpenPeriod={vi.fn()}
    onQuestToggle={vi.fn()} onQuestProgress={vi.fn()} onQuestChange={vi.fn()} onStartTimer={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} />);

  const user = userEvent.setup();
  await user.click(await screen.findByRole('tab', { name: 'Tasks' }));
  fireEvent.contextMenu(screen.getByText(label));
  await user.click(screen.getByTestId('focus-menu-edit'));
  const editor = within(screen.getByTestId('edit-task'));
  const description = editor.getByLabelText('Description');
  fireEvent.change(description, { target: { value: 'Revised task' } });
  disk = original.replace(label, 'Someone else’s replacement');
  await user.click(editor.getByRole('button', { name: 'Close' }));
  expect(await editor.findByRole('alert')).toHaveTextContent('This task changed');
  expect(description).toHaveValue('Revised task');
  await user.click(editor.getByRole('button', { name: 'Retry' }));
  expect(await editor.findByRole('alert')).toHaveTextContent('This task changed');
  expect(writeNote).not.toHaveBeenCalled();
  disk = original;
  await user.click(editor.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(disk).toBe(original.replace(label, 'Revised task')));
  await user.type(editor.getByRole('textbox', { name: 'Add step' }), 'Check desktop{Enter}');
  await user.click(await editor.findByRole('checkbox', { name: 'Check desktop' }));
  const withStep = original.replace('    - 09:26–10:24', '    - 09:26–10:24\n    - [x] Check desktop');
  await waitFor(() => expect(disk).toBe(withStep.replace(label, 'Revised task')));
  fireEvent.change(description, { target: { value: 'Final revision' } });
  await user.click(editor.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('edit-task')).not.toBeInTheDocument());
  expect(disk).toBe(withStep.replace(label, 'Final revision'));
});
