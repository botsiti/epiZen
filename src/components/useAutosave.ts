import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { flushBeforeClose, trackSave } from '../lib/saving';

type Recover = (name: string, draft: string, message: string) => void;
export const AutosaveRecovery = createContext<Recover | undefined>(undefined);

export interface AutosaveHandle {
  schedule: (write: () => Promise<string | undefined>, draft?: () => string) => void;
  flush: () => Promise<string | undefined>;
}

/**
 * Coalesce edits during typing.
 * Idle timer writes are strictly single-shot: if new keystrokes arrive while a write is in flight,
 * the debounce timer is re-armed on completion instead of looping immediately with 0 ms debounce.
 * Explicit `flush()` (blur, Cmd+S, unmount, app close) drains all pending edits to completion.
 */
export function useAutosave(kind: 'note' | 'preferences' = 'note', delay = 450, path?: string): AutosaveHandle {
  const recover = useContext(AutosaveRecovery);
  const recoveryTarget = useRef(recover);
  useLayoutEffect(() => { recoveryTarget.current = recover; }, [recover]);
  const recovery = useRef<{ text: () => string; show: Recover } | undefined>(undefined);
  const next = useRef<(() => Promise<string | undefined>) | undefined>(undefined);
  const failed = useRef<string | undefined>(undefined);
  const running = useRef<Promise<string | undefined> | undefined>(undefined);
  const draining = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = useCallback((drainAll: boolean): Promise<string | undefined> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (drainAll) draining.current = true;
    if (running.current) return running.current;
    if (!next.current) {
      draining.current = false;
      return Promise.resolve(failed.current);
    }
    const execute = async () => {
      let problem: string | undefined;
      try {
        while (next.current) {
          const write = next.current;
          next.current = undefined;
          try { problem = await write(); } catch (error) { problem = String(error); }
          failed.current = problem;
          if (!draining.current) break;
        }
      } finally {
        const shouldRearm = !draining.current && Boolean(next.current);
        draining.current = false;
        running.current = undefined;
        if (shouldRearm) {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => { void run(false); }, delay);
        }
      }
      return problem;
    };
    const active = execute();
    running.current = active;
    return active;
  }, [delay]);

  const flush = useCallback((): Promise<string | undefined> => run(true), [run]);

  useEffect(() => {
    const unregister = flushBeforeClose(flush, kind);
    return () => {
      unregister();
      void trackSave(flush().then(problem => {
        if (problem && recovery.current) recovery.current.show(problem, recovery.current.text(), 'The last edit could not be saved. You can copy it here.');
        return problem;
      }), kind, path);
    };
  }, [flush, kind, path]);

  const schedule = useCallback((write: () => Promise<string | undefined>, draft?: () => string) => {
    recovery.current = draft && recoveryTarget.current ? { text: draft, show: recoveryTarget.current } : undefined;
    next.current = write;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void run(false); }, delay);
  }, [delay, run]);

  return useMemo(() => ({ schedule, flush }), [schedule, flush]);
}
