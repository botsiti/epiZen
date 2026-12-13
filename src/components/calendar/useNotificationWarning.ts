import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { prepareTimerNotifications } from '../../lib/api';
import type { TimerState } from '../../lib/timer';
import { reason } from './useNoteWriter';

/** Ask while a Pomodoro is starting, so the first finish can already deliver. */
export function useNotificationWarning({ session, prefs }: TimerState, enabled: boolean) {
  const id = enabled && prefs.breakNotifications && session?.mode === 'pomodoro' && session.pausedAt === undefined
    ? session.id : undefined;
  const [warning, setWarning] = useState<{ id: string; message: string }>();
  useEffect(() => {
    if (!id || !isTauri()) return;
    let cancelled = false;
    const check = () => {
      void prepareTimerNotifications().then(
        () => { if (!cancelled) setWarning(undefined); },
        (error: unknown) => {
          if (cancelled) return;
          setWarning({ id, message: reason(error) });
          // Only recheck on return from Settings if delivery was restricted.
          window.addEventListener('focus', check, { once: true });
        },
      );
    };
    check();
    return () => { cancelled = true; window.removeEventListener('focus', check); };
  }, [id]);
  return warning?.id === id ? warning?.message : undefined;
}
