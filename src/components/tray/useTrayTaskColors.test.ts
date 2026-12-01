import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { calendarEvents, listCalendars, onTrayShown } from '../../lib/api';
import { taskUrl } from '../../lib/plans';
import { useTrayTaskColors } from './useTrayTaskColors';

vi.mock('../../lib/api', () => ({ calendarEvents: vi.fn(), listCalendars: vi.fn(), onTrayShown: vi.fn() }));

it('uses the linked calendar colour, falls back for a local plan and clears stale colours on failure', async () => {
  const date = new Date(2026, 11, 1), resolve = (path: string) => path;
  const onceShown = vi.fn();
  vi.mocked(onTrayShown).mockResolvedValue(onceShown);
  vi.mocked(listCalendars).mockResolvedValue([{ id: 'work', title: 'Work', color: '#3377aa', writable: true, default: true }]);
  const event = { id: 'system', calendar: 'work', title: 'code', start: +date, end: +date + 5000, allDay: false, writable: true };
  const url = (id: string, vault = 'Demo') => taskUrl({ vault, id, note: 'Day.md' });
  vi.mocked(calendarEvents).mockResolvedValue([
    { ...event, url: url('1') }, { ...event, calendar: 'epizen:personal', title: 'sport', url: url('2') },
    { ...event, url: url('3', 'Other') },
  ]);
  const { result, unmount } = renderHook(() => useTrayTaskColors('/demo', 'Demo', 'Day.md', date, resolve));
  const show = vi.mocked(onTrayShown).mock.calls[0]![0];
  act(show);
  await waitFor(() => expect(result.current).toEqual(new Map([['1', '#3377aa'], ['2', '#63bd92']])));
  vi.mocked(calendarEvents).mockRejectedValueOnce(Error('Offline'));
  act(show);
  await waitFor(() => expect(result.current?.size).toBe(0));
  unmount();
  await waitFor(() => expect(onceShown).toHaveBeenCalledOnce());
});
