import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {} from 'webdriverio';
import { prepareWindow, reloadWindow } from '../e2e/support';
import { assertTestDesktop } from '../e2e/desktop';

vi.mock('../e2e/paths', () => ({ EVIDENCE: '/unused-e2e-evidence' }));
vi.mock('../e2e/desktop', () => ({ assertTestDesktop: vi.fn() }));

const refresh = vi.fn<() => void>();
const pause = vi.fn<(ms: number) => void>();
const setTimeout = vi.fn<(timeouts: Record<string, number>) => void>();
const waitUntil = vi.fn(async (condition: () => Promise<boolean>) => {
  for (let i = 0; i < 10; i += 1) {
    if (await condition()) return true;
  }
  throw new Error('waitUntil timed out');
});

vi.mock('@wdio/globals', () => ({
  browser: {
    execute: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
    setWindowSize: vi.fn(),
    refresh: () => refresh(),
    pause: (ms: number) => pause(ms),
    setTimeout: (timeouts: Record<string, number>) => setTimeout(timeouts),
    waitUntil: (condition: () => Promise<boolean>) => waitUntil(condition),
  },
  $: vi.fn(), $$: vi.fn(), expect: vi.fn(),
}));

const show = vi.fn();
const setPosition = vi.fn();
const setAlwaysOnTop = vi.fn();
const monitors = [
  { name: 'Monitor #10145', position: { x: 0, y: 0 }, scaleFactor: 2 },
  { name: 'Monitor #41055', position: { x: -3456, y: 0 }, scaleFactor: 2 },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('__TAURI__', {
    dpi: { PhysicalPosition: class { constructor(public x: number, public y: number) {} } },
    window: {
      availableMonitors: () => Promise.resolve(monitors),
      getCurrentWindow: () => ({ show, setPosition, setAlwaysOnTop }),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete document.documentElement.dataset.motion;
  delete (window as unknown as { __epizenReloadToken?: string }).__epizenReloadToken;
  document.head.querySelectorAll('style').forEach((style) => style.remove());
});

it('rejects unavailable display setup before showing a test window', async () => {
  vi.stubEnv('EPIZEN_TEST_DISPLAY', 'Missing Retina display');
  await expect(prepareWindow()).rejects.toThrow('Test display unavailable');
  expect(show).not.toHaveBeenCalled();
  expect(setAlwaysOnTop).not.toHaveBeenCalled();
});

it('does not show or raise a window in a shared session', async () => {
  vi.mocked(assertTestDesktop).mockImplementationOnce(() => { throw new Error('Shared desktop.'); });
  await expect(prepareWindow()).rejects.toThrow('Shared desktop');
  expect(show).not.toHaveBeenCalled();
  expect(setPosition).not.toHaveBeenCalled();
  expect(setAlwaysOnTop).not.toHaveBeenCalled();
});

it('uses the runner’s default display without repositioning', async () => {
  vi.stubEnv('EPIZEN_TEST_DISPLAY', undefined);
  await prepareWindow();
  expect(setPosition).not.toHaveBeenCalled();
  expect(show).toHaveBeenCalledOnce();
});

it('positions the requested Retina panel before showing the window without focusing it', async () => {
  vi.stubEnv('EPIZEN_TEST_DISPLAY', 'Monitor #41055');
  await prepareWindow();
  expect(setPosition).toHaveBeenCalledExactlyOnceWith({ x: -3392, y: 96 });
  expect(show).toHaveBeenCalledOnce();
  expect(setPosition.mock.invocationCallOrder[0]).toBeLessThan(show.mock.invocationCallOrder[0]!);
  expect(setAlwaysOnTop).toHaveBeenCalledExactlyOnceWith(true);
});

it('reloads the window, waits for the new document without native IPC, and reapplies motion-off styles', async () => {
  refresh.mockImplementationOnce(() => {
    // Simulate WKWebView loading a fresh document where the sentinel is gone and motion styles were cleared.
    delete (window as unknown as { __epizenReloadToken?: string }).__epizenReloadToken;
    delete document.documentElement.dataset.motion;
    document.head.querySelectorAll('style').forEach((style) => style.remove());
  });
  await reloadWindow();
  expect(refresh).toHaveBeenCalledOnce();
  expect(setTimeout).toHaveBeenNthCalledWith(1, { script: 5000 });
  expect(setTimeout).toHaveBeenNthCalledWith(2, { script: 30_000 });
  expect(document.documentElement.dataset.motion).toBe('off');
  expect(document.getElementById('epizen-e2e-motion-off')).not.toBeNull();
  expect(show).not.toHaveBeenCalled();
  expect(setPosition).not.toHaveBeenCalled();
  expect(setAlwaysOnTop).not.toHaveBeenCalled();
});
