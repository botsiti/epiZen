import { useEffect, useRef } from 'react';
import { beginHotkeyCapture, endHotkeyCapture, onHotkeyCaptured } from '../../lib/api';
import { normalizeChordString } from './fileShortcuts';

/**
 * Acquires a bounded, focus-gated native Quick Entry suppression lease while an in-app
 * hotkey recorder is active, forwarding the saved global Quick Entry chord instead of opening
 * the floating capture window. Releases automatically on capture, cancel, blur, or unmount.
 */
export function useNativeHotkeyCapture(
  active: boolean,
  onNativeChord: (canonicalChord: string) => void,
) {
  const callbackRef = useRef(onNativeChord);
  useEffect(() => {
    callbackRef.current = onNativeChord;
  }, [onNativeChord]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let sessionId: number | undefined;
    let unlisten: (() => void) | undefined;

    const release = () => {
      if (sessionId !== undefined) {
        const id = sessionId;
        sessionId = undefined;
        void Promise.resolve(endHotkeyCapture(id)).catch(() => undefined);
      }
    };

    void Promise.resolve(
      onHotkeyCaptured((payload) => {
        if (disposed) return;
        if (sessionId !== undefined && payload.sessionId !== sessionId) return;
        const canonical = normalizeChordString(payload.shortcut);
        sessionId = undefined;
        if (canonical) callbackRef.current(canonical);
      }),
    )
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);

    void Promise.resolve(beginHotkeyCapture())
      .then((id) => {
        if (disposed) {
          if (typeof id === 'number' && id > 0) {
            void Promise.resolve(endHotkeyCapture(id)).catch(() => undefined);
          }
        } else if (typeof id === 'number' && id > 0) {
          sessionId = id;
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
      release();
    };
  }, [active]);
}
