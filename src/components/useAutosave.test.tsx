import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { whenSaved, flushAll, isNotePathBusy } from '../lib/saving';
import { AutosaveRecovery, useAutosave } from './useAutosave';

afterEach(() => {
  vi.useRealTimers();
});

it('drains the latest edit on close after an in-flight write and recovers a rejected draft', async () => {
  const recover = vi.fn();
  const view = renderHook(() => useAutosave(), { wrapper: ({ children }) => <AutosaveRecovery value={recover}>{children}</AutosaveRecovery> });
  let finish!: () => void;
  const first = vi.fn(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined); }));
  const latest = vi.fn(() => Promise.resolve('Journal.md'));
  view.result.current.schedule(first, () => 'First');
  const writing = flushAll();
  view.result.current.schedule(latest, () => 'Latest paragraph');
  view.unmount();
  expect(latest).not.toHaveBeenCalled();
  await act(async () => { finish(); await writing; await whenSaved(); });
  expect(first).toHaveBeenCalledOnce();
  expect(latest).toHaveBeenCalledOnce();
  expect(recover).toHaveBeenCalledWith('Journal.md', 'Latest paragraph', expect.any(String));
});

it('does not bypass debounce during continuous typing over slow writes and coalesces to one idle save', async () => {
  vi.useFakeTimers();
  const view = renderHook(() => useAutosave());
  const pending: Array<() => void> = [];
  const written: string[] = [];
  const makeWrite = (label: string) => () => new Promise<undefined>((resolve) => {
    written.push(label);
    pending.push(() => resolve(undefined));
  });

  // First pause triggers write #1 (which is slow).
  view.result.current.schedule(makeWrite('v1'));
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  expect(written).toEqual(['v1']);

  // While write #1 is in flight, the user keeps typing every 100ms.
  view.result.current.schedule(makeWrite('v2'));
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  view.result.current.schedule(makeWrite('v3'));

  // Write #1 finishes: must NOT immediately fire v3 (0ms debounce bypass).
  await act(async () => { pending.shift()?.(); await Promise.resolve(); });
  expect(written).toEqual(['v1']);

  // User keeps typing every 200ms (< 450ms debounce): still no extra writes!
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  view.result.current.schedule(makeWrite('v4'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  view.result.current.schedule(makeWrite('v5'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(written).toEqual(['v1']);

  // Once the user pauses for 450ms, one single coalesced write fires with the latest snapshot.
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(written).toEqual(['v1', 'v5']);

  await act(async () => { pending.shift()?.(); await Promise.resolve(); });
  view.unmount();
});

it('flushes immediately when flush() is called and drains edits queued mid-flight', async () => {
  vi.useFakeTimers();
  const view = renderHook(() => useAutosave());
  const written: string[] = [];
  let finishFirst!: () => void;

  view.result.current.schedule(() => new Promise<undefined>((resolve) => {
    written.push('first');
    finishFirst = () => resolve(undefined);
  }));
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  expect(written).toEqual(['first']);

  view.result.current.schedule(() => { written.push('final'); return Promise.resolve(undefined); });
  let done = false;
  const flushing = view.result.current.flush().then(() => { done = true; });
  expect(done).toBe(false);
  await act(async () => { finishFirst(); await flushing; });
  expect(done).toBe(true);
  expect(written).toEqual(['first', 'final']);
  view.unmount();
});

it('tracks note path in inflightPaths while an unmounting flush is in flight', async () => {
  let finish!: () => void;
  const view = renderHook(() => useAutosave('note', 450, 'Daily/2026-12-21.md'));
  view.result.current.schedule(() => new Promise<undefined>((resolve) => {
    finish = () => resolve(undefined);
  }));
  view.unmount();
  expect(isNotePathBusy('Daily/2026-12-21.md')).toBe(true);
  await act(async () => { finish(); await whenSaved(); });
  expect(isNotePathBusy('Daily/2026-12-21.md')).toBe(false);
});
