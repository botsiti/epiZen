import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { calendarAccess, calendarEvents, deleteEvent, updateEvent, type CalendarEvent } from '../../lib/api';
import { at, taskUrl } from '../../lib/plans';
import { addDays } from '../../lib/dates';
import { useTaskPlans } from './useTaskPlans';
import type { TaskChange, TaskDeletion } from './types';
import type { NoteChange } from './useNoteWriter';

vi.mock('../../lib/api', () => ({ calendarAccess: vi.fn(), calendarEvents: vi.fn(), updateEvent: vi.fn(), deleteEvent: vi.fn() }));
const path = 'Daily.md';
const date = new Date(2026, 10, 18);
const line = '- [ ] #daily/code — Draft [minutes::30] <!-- focus-id: abc -->';
const duplicateName = '- [x] #daily/code — Draft <!-- focus-id: def -->';
const header = '---\r\ndone: 50\r\n---\r\n### Tasks\r\n';
const original = header + line + '\r\n    - 09:00–09:30\r\n' + duplicateName + '\r\n';
const deletion: TaskDeletion = { path, date, ref: { line: 4, text: line } };
const event: CalendarEvent = {
  id: '1', calendar: 'test', title: 'Draft', notes: '', start: at(date, 540), end: at(date, 570), allDay: false, writable: true,
  url: taskUrl({ vault: 'Demo', note: path, id: 'abc' }),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(calendarAccess).mockResolvedValue('allowed');
});

it('follows the matching task while enabled and abandons an outstanding lookup when the vault changes', async () => {
  const change: TaskChange = { focusId: 'abc', path, date, before: { label: 'Draft' }, after: { label: 'Review', category: 'code' } };
  const write = vi.fn<NoteChange>();
  vi.mocked(calendarEvents).mockResolvedValue([event, { ...event, id: '2', url: null }]);
  const initialProps: { root?: string } = {};
  const { result, rerender } = renderHook(({ root }: { root?: string }) => useTaskPlans(write, root, 'Demo'), { initialProps });
  await result.current.edit(change);
  expect(calendarAccess).not.toHaveBeenCalled();
  rerender({ root: '/first/Demo' });
  await result.current.edit(change);
  expect(updateEvent).toHaveBeenCalledExactlyOnceWith(event, { title: 'code', notes: 'Review' });
  let finish!: (events: CalendarEvent[]) => void;
  vi.mocked(calendarEvents).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const old = result.current;
  const pending = expect(old.remove(deletion)).rejects.toThrow('The open vault changed');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  rerender({ root: '/second/Demo' });
  finish([event]); await pending;
  expect(write).not.toHaveBeenCalled();
  expect(deleteEvent).not.toHaveBeenCalled();
  rerender({});
  await old.edit(change);
  expect(calendarAccess).toHaveBeenCalledTimes(2);
});

function setup() {
  let source = original;
  const write = vi.fn<NoteChange>((_, edit) => Promise.resolve().then(() => {
    source = edit(source) ?? source;
    return source;
  }));
  const { result } = renderHook(() => useTaskPlans(write, '/first/Demo', 'Demo', (path) => path === 'Old.md' ? 'Daily.md' : path));
  return { remove: result.current.remove, write, source: () => source };
}

it('deletes all matching occurrences it finds, including the selected rescheduled one, by vault, path and focus ID', async () => {
  const distant = addDays(date, 45);
  const selected = { ...event, id: 'moved', start: at(distant, 540), end: at(distant, 570) };
  const renamed = { ...event, url: taskUrl({ vault: 'Demo', note: 'Old.md', id: 'abc' }) };
  const otherTask = { ...event, id: '2', url: taskUrl({ vault: 'Demo', note: path, id: 'def' }) };
  const otherVault = { ...event, id: '3', url: taskUrl({ vault: 'Other', note: path, id: 'abc' }) };
  vi.mocked(calendarEvents).mockResolvedValueOnce([renamed, otherTask, otherVault]).mockResolvedValueOnce([selected]);
  const { remove, source } = setup();
  await remove({ ...deletion, event: selected });
  expect(vi.mocked(deleteEvent).mock.calls).toEqual([[renamed], [selected]]);
  expect(source()).toBe(header.replace('50', '100') + duplicateName + '\r\n');
});

it('leaves the Calendar events in place when the conditional note write fails', async () => {
  vi.mocked(calendarEvents).mockResolvedValue([event]);
  const { remove, write, source } = setup();
  write.mockRejectedValueOnce(new Error('The note changed on disk'));
  await expect(remove({ ...deletion, event })).rejects.toThrow('The note changed on disk');
  expect(deleteEvent).not.toHaveBeenCalled();
  expect(source()).toBe(original);
});

it('restores the task byte for byte on Calendar failure and can retry from the task list', async () => {
  vi.mocked(calendarEvents).mockResolvedValue([event]);
  vi.mocked(deleteEvent).mockRejectedValueOnce(new Error('Calendar is busy')).mockResolvedValueOnce(undefined);
  const { remove, source } = setup();
  await expect(remove(deletion)).rejects.toThrow('Calendar is busy. The task was restored');
  expect(source()).toBe(original);
  await remove(deletion);
  expect(deleteEvent).toHaveBeenLastCalledWith(event);
  expect(source()).toBe(header.replace('50', '100') + duplicateName + '\r\n');
});

it('preserves an intervening note edit if Calendar deletion fails', async () => {
  vi.mocked(calendarEvents).mockResolvedValue([event]);
  const { remove, write, source } = setup();
  vi.mocked(deleteEvent).mockImplementationOnce(async () => {
    await write(path, (text) => text + '\r\nA later reflection.\r\n');
    throw new Error('Calendar is busy');
  });
  await expect(remove(deletion)).rejects.toThrow('The note changed after the task was removed.');
  expect(source()).toBe(header.replace('50', '100') + duplicateName + '\r\n\r\nA later reflection.\r\n');
});

it('can delete a linked task from its daily note while Calendar is switched off', async () => {
  let source = original;
  const write: NoteChange = (_, edit) => Promise.resolve(source = edit(source) ?? source);
  const { result } = renderHook(() => useTaskPlans(write, undefined, 'Demo'));
  await result.current.remove(deletion);
  expect(source).toBe(header.replace('50', '100') + duplicateName + '\r\n');
  expect(calendarAccess).not.toHaveBeenCalled();
  expect(calendarEvents).not.toHaveBeenCalled();
  expect(deleteEvent).not.toHaveBeenCalled();
});

it('never deletes siblings that inherited the same task URL from a recurring series', async () => {
  const selected = { ...event, recurring: true, originalStart: event.start };
  const sibling = { ...selected, start: event.start + 3600000, end: event.end + 3600000, originalStart: event.start + 3600000 };
  vi.mocked(calendarEvents).mockResolvedValue([sibling, selected, { ...selected, calendar: 'other' }]);
  const { remove } = setup();
  await remove({ ...deletion, event: selected });
  expect(deleteEvent).toHaveBeenCalledExactlyOnceWith(selected);
});
