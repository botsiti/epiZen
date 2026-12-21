import { useEffect, useState } from 'react';
import { platformInfo } from '../../lib/sync';

export const MOBILE_BREAKPOINT_PX = 768;

function isNarrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`).matches;
  }
  return window.innerWidth > 0 && window.innerWidth < MOBILE_BREAKPOINT_PX;
}

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export interface MobileModeState {
  isNativeMobile: boolean;
  isNarrow: boolean;
  isMobileShell: boolean;
}

/**
 * Activates the touch-first Mobile Shell strictly on native iOS/Android Tauri targets
 * or narrow touch viewports (< 768px with coarse pointer), so narrow macOS desktop
 * windows (720–767px, fine pointer) are never hijacked out of the desktop workspace.
 */
export function useMobileMode(): MobileModeState {
  const [isNativeMobile, setIsNativeMobile] = useState(false);
  const [isNarrow, setIsNarrow] = useState<boolean>(isNarrowViewport);
  const [pointerIsCoarse, setPointerIsCoarse] = useState<boolean>(isCoarsePointer);

  useEffect(() => {
    let active = true;
    void platformInfo()
      .then((info) => {
        if (active && info.isMobile) setIsNativeMobile(true);
      })
      .catch(() => {
        // Desktop unit tests without platform_info mock default to desktop mode.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const widthMql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const pointerMql = window.matchMedia('(pointer: coarse)');
    const updateWidth = () => setIsNarrow(widthMql.matches);
    const updatePointer = () => setPointerIsCoarse(pointerMql.matches);
    updateWidth();
    updatePointer();
    const cleanups: (() => void)[] = [];
    if (typeof widthMql.addEventListener === 'function') {
      widthMql.addEventListener('change', updateWidth);
      cleanups.push(() => widthMql.removeEventListener('change', updateWidth));
    }
    if (typeof pointerMql.addEventListener === 'function') {
      pointerMql.addEventListener('change', updatePointer);
      cleanups.push(() => pointerMql.removeEventListener('change', updatePointer));
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  return {
    isNativeMobile,
    isNarrow,
    isMobileShell: isNativeMobile || (isNarrow && pointerIsCoarse),
  };
}
