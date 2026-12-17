import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { readNote, writeNote } from '../lib/api';
import { day } from '../lib/dates';
import { readTldrSummary, setSummary } from '../lib/edits';
import { builtInPeriodicText } from '../lib/periodic';
import { serializeByPath, whenSaved } from '../lib/saving';
import { NoteView } from './NoteView';
import type { PeriodicSpec } from './periodic/types';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const DATE = day(2026, 7, 14);
const DAILY = setSummary(
  builtInPeriodicText('day', DATE).replace('### Tasks\n', '### Tasks\n- [ ] #daily/code — Ship autosave\n'),
  'Initial summary.',
);

function makePeriodic(): PeriodicSpec {
  return {
    period: 'day',
    date: DATE,
    dayOf: (d) => ({ date: d }),
    weekOf: () => ({}),
    exists: () => true,
    scales: {},
    media: new Map(),
    categories: ['code'],
    quests: [],
    art: () => undefined,
  };
}

function appendInEditor(text: string) {
  const host = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = host && EditorView.findFromDOM(host);
  if (!view) throw new Error('no editor');
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.type' });
}

it('reads [!tldr] summary identically to parseDay without YAML/task parsing', () => {
  expect(readTldrSummary(DAILY)).toBe('Initial summary.');
  expect(readTldrSummary('> [!tldr]\n> today\n')).toBe('');
  expect(readTldrSummary('# Plain note\n')).toBe('');
  expect(readTldrSummary(setSummary(DAILY, 'Line one\nLine two'))).toBe('Line one\nLine two');
});

it('rebases a Daily Summary edit once when a disjoint task/timeblock changed on disk, while blocking true summary conflicts', async () => {
  const user = userEvent.setup();
  let disk = DAILY;
  let injectedDisjoint = false;

  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (!injectedDisjoint) {
      injectedDisjoint = true;
      // Simulate a background timer/ControlBridge write appending a timeblock between read and write.
      disk = disk.replace('- [ ] #daily/code — Ship autosave', '- [x] #daily/code — Ship autosave\n    - 10:00–10:25');
      return Promise.reject(new Error('The note changed on disk since it was opened.'));
    }
    if (expected !== disk) return Promise.reject(new Error('The note changed on disk since it was opened.'));
    disk = next;
    return Promise.resolve();
  });

  const onSaved = vi.fn();
  render(
    <NoteView
      path="day.md"
      vaultRoot="/vault"
      files={[]}
      periodic={makePeriodic()}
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

  await user.click(await screen.findByTestId('summary'));
  const field = screen.getByTestId('summary-field');
  await user.clear(field);
  await user.type(field, 'Great focus session.');
  // Blur flushes immediately.
  await user.tab();

  await waitFor(() => expect(disk).toContain('> Great focus session.'));
  // Disjoint task/timeblock change was preserved!
  expect(disk).toContain('- [x] #daily/code — Ship autosave');
  expect(disk).toContain('    - 10:00–10:25');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  // Now simulate a TRUE conflict where the [!tldr] summary itself changed externally.
  await user.click(screen.getByTestId('summary'));
  const field2 = screen.getByTestId('summary-field');
  await user.clear(field2);
  await user.type(field2, 'My new draft');
  disk = setSummary(disk, 'Edited in Obsidian');
  fireEvent.keyDown(field2, { key: 's', code: 'KeyS', metaKey: true });

  expect(await screen.findByRole('alert')).toHaveTextContent(/summary changed on disk/i);
  expect(disk).toContain('> Edited in Obsidian');
  expect(field2).toHaveValue('My new draft');
});

it('serializes concurrent writes targeting the same (root, path) via serializeByPath', async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const first = serializeByPath('/v', 'day.md', () => new Promise<string>((resolve) => {
    order.push('start-1');
    releaseFirst = () => { order.push('end-1'); resolve('ok-1'); };
  }));
  const second = serializeByPath('/v', 'day.md', () => {
    order.push('start-2');
    order.push('end-2');
    return Promise.resolve('ok-2');
  });
  const otherPath = serializeByPath('/v', 'other.md', () => {
    order.push('other');
    return Promise.resolve('ok-other');
  });

  await otherPath;
  expect(order).toEqual(['start-1', 'other']);
  releaseFirst();
  expect(await Promise.all([first, second])).toEqual(['ok-1', 'ok-2']);
  expect(order).toEqual(['start-1', 'other', 'end-1', 'start-2', 'end-2']);
});

it('coalesces continuous typing in NoteEditor over a slow write without debounce-bypass loops and flushes cleanly on unmount', async () => {
  let disk = 'Hello';
  const resolvers: Array<() => void> = [];
  vi.mocked(readNote).mockResolvedValue(disk);
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => new Promise<void>((resolve, reject) => {
    if (expected !== disk) { reject(new Error('The note changed on disk')); return; }
    resolvers.push(() => { disk = next; resolve(); });
  }));

  const view = render(
    <NoteView
      path="plain.md"
      vaultRoot="/vault"
      files={[]}
      editing
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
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

  await screen.findByTestId('editor');
  vi.useFakeTimers();

  // Type first word and wait 600ms idle -> triggers write #1.
  act(() => appendInEditor(' world'));
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Type continuously while write #1 is in flight.
  act(() => appendInEditor(' a'));
  act(() => appendInEditor(' b'));
  // Complete write #1: must NOT immediately start write #2 with 0ms debounce!
  await act(async () => { resolvers.shift()?.(); await Promise.resolve(); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Keep typing every 200ms (< 600ms debounce): still 0 extra writes!
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  act(() => appendInEditor(' c'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  act(() => appendInEditor(' d'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Unmount mid-typing: drains the final text immediately with zero lost characters.
  view.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(writeNote).toHaveBeenCalledTimes(2);
  await act(async () => { resolvers.shift()?.(); await whenSaved(); });
  expect(disk).toBe('Hello world a b c d');
});
