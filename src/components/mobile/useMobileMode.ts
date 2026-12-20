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

export interface MobileModeState {
  isNativeMobile: boolean;
  isNarrow: boolean;
  isMobileShell: boolean;
}

/**
 * Activates the touch-first Mobile Shell on native iOS/Android Tauri targets
 * or narrow mobile viewports (< 768px), leaving desktop >= 768px untouched.
 */
export function useMobileMode(): MobileModeState {
  const [isNativeMobile, setIsNativeMobile] = useState(false);
  const [isNarrow, setIsNarrow] = useState<boolean>(isNarrowViewport);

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
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const update = () => setIsNarrow(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    return undefined;
  }, []);

  return {
    isNativeMobile,
    isNarrow,
    isMobileShell: isNativeMobile || isNarrow,
  };
}
