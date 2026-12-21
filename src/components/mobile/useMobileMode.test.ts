import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMobileMode } from './useMobileMode';
import * as syncLib from '../../lib/sync';

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function mockMatchMedia(options: { width: number; pointer: 'fine' | 'coarse' }) {
  const listeners = new Map<string, Set<() => void>>();
  const impl = vi.fn((query: string) => {
    const matches =
      query.includes('max-width: 767px')
        ? options.width <= 767
        : query.includes('pointer: coarse')
          ? options.pointer === 'coarse'
          : false;
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: (_event: string, cb: () => void) => {
        if (!listeners.has(query)) listeners.set(query, new Set());
        listeners.get(query)!.add(cb);
      },
      removeEventListener: (_event: string, cb: () => void) => {
        listeners.get(query)?.delete(cb);
      },
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: impl,
  });
}

describe('useMobileMode', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    if (originalMatchMediaDescriptor) {
      Object.defineProperty(window, 'matchMedia', originalMatchMediaDescriptor);
    } else {
      Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('keeps narrow fine-pointer desktop windows (720px) in desktop mode', async () => {
    mockMatchMedia({ width: 720, pointer: 'fine' });
    vi.spyOn(syncLib, 'platformInfo').mockResolvedValue({ os: 'macos', isMobile: false });

    const { result } = renderHook(() => useMobileMode());

    await waitFor(() => {
      expect(result.current.isNativeMobile).toBe(false);
    });
    expect(result.current.isNarrow).toBe(true);
    expect(result.current.isMobileShell).toBe(false);
  });

  it('activates MobileShell for narrow coarse-pointer touch viewports', async () => {
    mockMatchMedia({ width: 390, pointer: 'coarse' });
    vi.spyOn(syncLib, 'platformInfo').mockResolvedValue({ os: 'macos', isMobile: false });

    const { result } = renderHook(() => useMobileMode());

    await waitFor(() => {
      expect(result.current.isMobileShell).toBe(true);
    });
    expect(result.current.isNarrow).toBe(true);
    expect(result.current.isNativeMobile).toBe(false);
  });

  it('activates MobileShell when platformInfo reports native mobile regardless of width or pointer', async () => {
    mockMatchMedia({ width: 1024, pointer: 'fine' });
    vi.spyOn(syncLib, 'platformInfo').mockResolvedValue({ os: 'ios', isMobile: true });

    const { result } = renderHook(() => useMobileMode());

    await waitFor(() => {
      expect(result.current.isNativeMobile).toBe(true);
    });
    expect(result.current.isMobileShell).toBe(true);
  });
});
