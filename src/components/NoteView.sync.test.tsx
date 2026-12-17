import { fireEvent, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readNote } from '../lib/api';
import { createDailyNoteReader } from '../lib/dailyNoteIndex';
import { day } from '../lib/dates';
import { DEFAULT_PERIODIC, periodicCatalog } from '../lib/periodic';
import { rollup } from '../lib/rollup';
import { NoteView } from './NoteView';
import type { PeriodicSpec } from './periodic/types';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

it('syncs external Markdown edits on load and window focus to App via onSaved, refreshing dailyNoteIndex and rollup', async () => {
  const date = day(2026, 11, 8);
  const path = 'Calendar/2026/days 2026/08.12.2026.md';
  const stale = '### Tasks\n- [ ] #daily/code — build [minutes::300]\n    - 14:00–19:00\n';
  const editedOnDisk = '### Tasks\n- [ ] #daily/code — build [minutes::45]\n    - 14:00–14:45\n';
  const deletedOnDisk = '### Tasks\n- [ ] #daily/code — build [minutes::0]\n';
  let disk = editedOnDisk;
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));

  const texts = new Map([[path, stale]]);
  const catalog = periodicCatalog([{ kind: 'note', path }], DEFAULT_PERIODIC, texts);
  const reader = createDailyNoteReader();
  expect(rollup(reader('/v', catalog, texts).recordedDays).totals.logged).toBe(300);

  const onSaved = vi.fn((savedPath: string, text: string) => { texts.set(savedPath, text); });
  const periodic: PeriodicSpec = {
    period: 'day', date, dayOf: (d) => ({ date: d }), weekOf: () => ({}), exists: () => true,
    scales: {}, media: new Map(), categories: ['code'], quests: [], art: () => undefined,
  };

  render(
    <NoteView
      path={path}
      known={stale}
      files={[]}
      periodic={periodic}
      editing={false}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={onSaved}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(path, editedOnDisk));
  expect(rollup(reader('/v', catalog, texts).recordedDays).totals.logged).toBe(45);

  // Subsequent external edit in Obsidian while window regains focus propagates immediately.
  disk = deletedOnDisk;
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(path, deletedOnDisk));
  expect(rollup(reader('/v', catalog, texts).recordedDays).totals.logged).toBe(0);
});
