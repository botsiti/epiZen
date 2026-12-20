import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, expect, it, vi } from 'vitest';
import { projectDailyActivity } from '../lib/dailyActivity';
import { day } from '../lib/dates';
import { parseDay } from '../lib/day';
import { builtInPeriodicText } from '../lib/periodic';
import type { PeriodicSpec } from './periodic/types';
import { NoteView } from './NoteView';

const PATH = 'Calendar/19.12.2026.md';
const DATE = day(2026, 11, 19);
const LINK = '- 09:12 [Release notes](https://example.com/notes) [captured:: 2026-12-19T09:12:00+00:00] ^cap-aaaaaaaaaaaa';
const WORDS = '- 10:05 test [captured:: 2026-12-19T10:05:00+00:00] ^cap-bbbbbbbbbbbb';
const TEXT = `${builtInPeriodicText('day', DATE).trimEnd()}\n\n### Captures\n\n${LINK}\n${WORDS}\n`;

const disk = vi.hoisted(() => ({ notes: new Map<string, string>() }));
vi.mock('../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  revealFile: vi.fn(() => Promise.resolve()),
  openExternalUrl: vi.fn(() => Promise.resolve()),
  saveExpensePhoto: vi.fn(() => Promise.resolve('photo.jpg')),
  readNote: vi.fn((path: string) => Promise.resolve(disk.notes.get(path) ?? '')),
  writeNote: vi.fn((path: string, text: string, expected: string) => {
    if (disk.notes.get(path) !== expected) return Promise.reject(new Error('changed on disk'));
    disk.notes.set(path, text);
    return Promise.resolve();
  }),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const spec = (text: string): PeriodicSpec => ({
  period: 'day', date: DATE, dayOf: (date) => ({ date, path: PATH, day: parseDay(text) }), weekOf: () => ({}), exists: () => false,
  scales: {}, media: new Map(), categories: [], quests: [], art: () => undefined, vaultRoot: '/vault',
  activity: projectDailyActivity({ date: DATE, dayPath: PATH, dayText: text, files: [{ path: PATH, kind: 'note' }], texts: new Map(), libraryEnabled: false, timeZone: 'UTC' }),
});

it('edits, deletes and restores Daily Note captures through the note’s checked write path', async () => {
  disk.notes.set(PATH, TEXT);
  const user = userEvent.setup();
  const onSaved = vi.fn();
  const view = (text: string) => (
    <NoteView path={PATH} vaultRoot="/vault" files={[]} onOpenLink={vi.fn()} editing={false} onEditingChange={vi.fn()} onRename={vi.fn()}
      onSaved={onSaved} onUnsaved={vi.fn()} linkTargets={[]} periodic={spec(text)} known={text} onOpenNote={vi.fn()} onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()} onQuestProgress={vi.fn()} onQuestChange={vi.fn()} onStartTimer={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} />
  );
  const { rerender } = render(view(TEXT));
  await user.click(await screen.findByRole('tab', { name: 'Overview' }));
  const activity = await screen.findByTestId('daily-activity');

  await user.click(within(activity).getByRole('button', { name: 'Edit test' }));
  const words = screen.getByLabelText('Words');
  await user.clear(words);
  await user.type(words, 'call the plumber{Enter}');
  const edited = TEXT.replace(WORDS, '- 10:05 call the plumber [captured:: 2026-12-19T10:05:00+00:00] ^cap-bbbbbbbbbbbb');
  await waitFor(() => expect(disk.notes.get(PATH)).toBe(edited));
  expect(onSaved).toHaveBeenLastCalledWith(PATH, edited);
  rerender(view(edited));

  await user.click(within(screen.getByTestId('daily-activity')).getByRole('button', { name: 'Delete Release notes' }));
  await waitFor(() => expect(disk.notes.get(PATH)).toBe(edited.replace(`${LINK}\n`, '')));
  expect(onSaved).toHaveBeenLastCalledWith(PATH, edited.replace(`${LINK}\n`, ''));

  // Undo writes the exact capture back through the same checked path.
  await user.click(screen.getByTestId('activity-undo'));
  await waitFor(() => expect(disk.notes.get(PATH)).toBe(edited));
  expect(onSaved).toHaveBeenLastCalledWith(PATH, edited);
});
