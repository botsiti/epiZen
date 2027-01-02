import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { updateSettings } from '../../lib/api';
import { flushAll } from '../../lib/saving';
import { InterfaceZoom, InterfaceZoomControl } from './InterfaceZoom';

const setZoom = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom }) }));
vi.mock('../../lib/api', () => ({ updateSettings: vi.fn().mockResolvedValue({}) }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('restores zoom and shares the same scale between shortcuts and settings without changing text or fonts', async () => {
  vi.stubGlobal('isTauri', true);
  render(<InterfaceZoom initial={110}><input defaultValue="Draft"/><InterfaceZoomControl/></InterfaceZoom>);
  expect(setZoom).toHaveBeenLastCalledWith(1.1);
  const field = screen.getByRole('textbox');
  field.focus();
  fireEvent.keyDown(field, { key: '+', metaKey: true, shiftKey: true });
  fireEvent.keyDown(field, { key: '=', metaKey: true });
  fireEvent.keyDown(field, { key: '-', metaKey: true });
  expect(field).toHaveFocus();
  expect(field).toHaveValue('Draft');
  expect(setZoom).toHaveBeenLastCalledWith(1.2);
  expect(screen.getByText('120%')).toBeVisible();
  await act(async () => { await flushAll(); });
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ interfaceZoom: 120 });
  fireEvent.keyDown(field, { key: '0', metaKey: true });
  expect(setZoom).toHaveBeenLastCalledWith(1);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
  expect(setZoom).toHaveBeenLastCalledWith(.9);
  await act(async () => { await flushAll(); });
});

it('rejects invalid scales and lets a failed save be retried', async () => {
  vi.stubGlobal('isTauri', true);
  vi.mocked(updateSettings).mockRejectedValueOnce(new Error('Busy'));
  render(<InterfaceZoom initial={-1}><InterfaceZoomControl/></InterfaceZoom>);
  expect(screen.getByText('100%')).toBeVisible();
  for (let i = 0; i < 10; i++) fireEvent.keyDown(window, { key: '+', metaKey: true });
  expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  await act(async () => { await flushAll(); });
  expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(updateSettings).toHaveBeenLastCalledWith({ interfaceZoom: 160 });
});
