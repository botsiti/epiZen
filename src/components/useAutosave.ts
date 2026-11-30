import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { flushBeforeClose, trackSave } from '../lib/saving';

type Recover = (name: string, draft: string, message: string) => void;
export const AutosaveRecovery = createContext<Recover | undefined>(undefined);

/** Coalesce edits during typing. Navigation and app close drain the same serialized writes. */
export function useAutosave(kind: 'note' | 'preferences' = 'note') {
  const recover = useContext(AutosaveRecovery);
  const recoveryTarget = useRef(recover);
  useLayoutEffect(() => { recoveryTarget.current = recover; }, [recover]);
  const recovery = useRef<{ text: () => string; show: Recover } | undefined>(undefined);
  const next = useRef<(() => Promise<string | undefined>) | undefined>(undefined);
  const failed = useRef<string | undefined>(undefined);
  const running = useRef<Promise<string | undefined> | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback((): Promise<string | undefined> => {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    if (!next.current) return Promise.resolve(failed.current);
    const drain = async () => {
      let problem: string | undefined;
      while (next.current) {
        const write = next.current;
        next.current = undefined;
        try { problem = await write(); } catch (error) { problem = String(error); }
        failed.current = problem;
      }
      return problem;
    };
    running.current = drain().finally(() => { running.current = undefined; });
    return running.current;
  }, []);
  useEffect(() => {
    const unregister = flushBeforeClose(flush, kind);
    return () => {
      unregister();
      void trackSave(flush().then(problem => {
        if (problem && recovery.current) recovery.current.show(problem, recovery.current.text(), 'The last edit could not be saved. You can copy it here.');
        return problem;
      }), kind);
    };
  }, [flush, kind]);
  return useCallback((write: () => Promise<string | undefined>, draft?: () => string) => {
    recovery.current = draft && recoveryTarget.current ? { text: draft, show: recoveryTarget.current } : undefined;
    next.current = write;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, 450);
  }, [flush]);
}
