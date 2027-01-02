import { useEffect, useMemo } from 'react';

function createTimer(delay: number, kind: 'note' | 'preferences') {
  let idle: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;

  function cancel() {
    clearTimeout(idle);
    clearTimeout(deadline);
    deadline = undefined;
    pending = undefined;
  }
  function flush() {
    const save = pending;
    cancel();
    save?.();
  }
  function schedule(save: () => void) {
    pending = save;
    clearTimeout(idle);
    idle = setTimeout(flush, delay);
    if (kind === 'note') deadline ??= setTimeout(flush, 1000);
  }
  return { schedule, cancel, flush };
}

/** Pause briefly for typing, but never let more typing postpone a note save indefinitely. */
export function useSaveTimer(delay: number, kind: 'note' | 'preferences' = 'note') {
  const timer = useMemo(() => createTimer(delay, kind), [delay, kind]);

  useEffect(() => {
    if (kind === 'preferences') return timer.cancel;
    const onVisibility = () => { if (document.hidden) timer.flush(); };
    window.addEventListener('blur', timer.flush);
    window.addEventListener('pagehide', timer.flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      timer.cancel();
      window.removeEventListener('blur', timer.flush);
      window.removeEventListener('pagehide', timer.flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [kind, timer]);

  return timer;
}
