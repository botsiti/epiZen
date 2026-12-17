import { useMemo, useRef, useState } from 'react';
import { updateSettings, type Settings } from '../../lib/api';
import { readGraphViews, type GraphOptions, type GraphViews } from '../../lib/graphOptions';
import { useAutosave } from '../useAutosave';

/** Write only this vault's graph preferences. Sliders render immediately and share one serialized save. */
export function useGraphPreferences(root: string | undefined, settings: Settings) {
  const key = 'graphViews:' + root;
  const stored = settings[key];
  const saved = useMemo(() => readGraphViews(stored), [stored]);
  const [draft, setDraft] = useState<{ key: string; views: GraphViews }>();
  const views = draft?.key === key ? draft.views : saved;
  const [failure, setFailure] = useState<{ key: string; why: string }>();
  const revision = useRef(0);
  const { schedule } = useAutosave('preferences');
  function persist(next: GraphViews) {
    if (!root) return;
    const request = ++revision.current;
    setFailure(undefined);
    setDraft({ key, views: next });
    schedule(async () => {
      try { await updateSettings({ [key]: next }); }
      catch (err) {
        const why = 'Couldn’t save graph settings. ' + String(err);
        if (request === revision.current) setFailure({ key, why });
        return why;
      }
      return undefined;
    });
  }
  function change(which: keyof GraphViews, next: GraphOptions) {
    const other = which === 'global' ? 'local' : 'global';
    persist({ ...views, [which]: next, [other]: { ...views[other], excludedPaths: next.excludedPaths } });
  }
  return { views, change, error: failure?.key === key ? failure.why : undefined, retry: () => persist(views) };
}
