import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { onControl, startControl, stopControl } from '../../lib/api';
import { SECTIONS } from '../settings/settingsSections';
import { ControlBridge } from './useControlBridge';
import type { ControlHost } from './ports';

vi.mock('../../lib/api', () => ({
  onControl: vi.fn(), startControl: vi.fn(), stopControl: vi.fn(),
}));

it('connects without Settings and replaces the scope on vault change', async () => {
  const off = vi.fn();
  vi.mocked(onControl).mockResolvedValue(off);
  vi.mocked(startControl).mockResolvedValue(undefined);
  vi.mocked(stopControl).mockResolvedValue(undefined);
  const bridge = (root: string) => <ControlBridge host={{ root } as ControlHost} />;
  const { container, rerender, unmount } = render(bridge('/first'));
  expect(container).toBeEmptyDOMElement();
  expect(JSON.stringify(SECTIONS)).not.toMatch(/control[.]sock|local automation/i);
  await waitFor(() => expect(startControl).toHaveBeenCalledTimes(1));
  const [first, scope] = vi.mocked(startControl).mock.calls[0] ?? [];
  expect(first).toBe('/first');
  rerender(bridge('/second'));
  expect(off).toHaveBeenCalledOnce();
  expect(stopControl).toHaveBeenCalledWith(scope);
  await waitFor(() => expect(startControl).toHaveBeenCalledTimes(2));
  const [second, next] = vi.mocked(startControl).mock.calls[1] ?? [];
  expect(second).toBe('/second');
  expect(next).not.toBe(scope);
  unmount();
  expect(stopControl).toHaveBeenLastCalledWith(next);
});
