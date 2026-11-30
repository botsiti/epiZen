import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { whenSaved, flushAll } from '../lib/saving';
import { AutosaveRecovery, useAutosave } from './useAutosave';

it('drains the latest edit on close after an in-flight write and recovers a rejected draft', async () => {
  const recover = vi.fn();
  const view = renderHook(() => useAutosave(), { wrapper: ({ children }) => <AutosaveRecovery value={recover}>{children}</AutosaveRecovery> });
  let finish!: () => void;
  const first = vi.fn(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined); }));
  const latest = vi.fn(() => Promise.resolve('Journal.md'));
  view.result.current(first, () => 'First');
  const writing = flushAll();
  view.result.current(latest, () => 'Latest paragraph');
  view.unmount();
  expect(latest).not.toHaveBeenCalled();
  await act(async () => { finish(); await writing; await whenSaved(); });
  expect(first).toHaveBeenCalledOnce();
  expect(latest).toHaveBeenCalledOnce();
  expect(recover).toHaveBeenCalledWith('Journal.md', 'Latest paragraph', expect.any(String));
});
