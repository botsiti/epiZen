import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useSaveTimer } from './useSaveTimer';
import { flushBeforeClose, trackSave } from '../lib/saving';

type Recover = (name: string, draft: string, message: string) => void;
export const AutosaveRecovery = createContext<Recover | undefined>(undefined);

export interface AutosaveHandle {
  schedule: (write: () => Promise<string | undefined>, draft?: () => string) => void;
  flush: () => Promise<string | undefined>;
}

/**
 * Coalesce edits during typing.
 * An edit during a write keeps its own timer. If it expires before the write
 * finishes, save the latest edit as soon as the writer is available.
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
  const timer = useSaveTimer(delay, kind);
  const due = useRef(false);

  const run = useCallback((drainAll: boolean): Promise<string | undefined> => {
    timer.cancel();
    if (drainAll) draining.current = true;
    if (running.current) {
      due.current = true;
      return running.current;
    }
    if (!next.current) {
      draining.current = false;
      return Promise.resolve(failed.current);
    }
    const execute = async () => {
      let problem: string | undefined;
      try {
        while (next.current) {
          timer.cancel();
          due.current = false;
          const write = next.current;
          next.current = undefined;
          // Normalize synchronous throws too, so cleanup runs after running.current is set.
          const attempt = async () => write();
          try { problem = await attempt(); } catch (error) { problem = String(error); }
          failed.current = problem;
          if (!draining.current && !due.current) break;
        }
      } finally {
        draining.current = false;
        running.current = undefined;
      }
      return problem;
    };
    const active = execute();
    running.current = active;
    return active;
  }, [timer]);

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
    timer.schedule(() => { void run(false); });
  }, [run, timer]);

  return useMemo(() => ({ schedule, flush }), [schedule, flush]);
}
