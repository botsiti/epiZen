import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { projectCatalog, projectChange, projectInventory } from '../../lib/api';
import type { ProjectCatalog, ProjectChange, ProjectInventory } from '../../lib/projects';
import { flushBeforeClose, trackSave } from '../../lib/saving';

export function useInventory(root: string, owner: string | undefined, revision: number) {
  const [result, store] = useState<{ owner: string; revision: number; index?: ProjectInventory; error?: string }>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    void projectInventory(root, owner)
      .then(index => { if (active) store({ owner, revision, index }); })
      .catch((reason: unknown) => { if (active) store({ owner, revision, error: String(reason) }); });
    return () => { active = false; };
  }, [root, owner, revision]);
  return result?.owner === owner && result?.revision === revision ? result : undefined;
}

/** Refreshes can be superseded, writes cannot. Every edit goes through the
 * revision the user saw. The caller only advances the UI after the write. */
export function useProjectStore(root: string, enabled: boolean) {
  const [catalog, store] = useState<ProjectCatalog>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, fail] = useState('');
  const pending = useRef(false);
  const latest = useRef<symbol | undefined>(undefined);

  const load = useCallback(() => {
    const token = Symbol();
    latest.current = token;
    return projectCatalog(root).then(updated => {
      if (token !== latest.current) return;
      store(updated);
      fail('');
      return updated;
    }).catch((reason: unknown) => {
      if (token === latest.current) fail(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    }).finally(() => {
      if (token === latest.current) setLoading(false);
    });
  }, [root]);

  useEffect(() => {
    if (!enabled) return;
    if (!pending.current) void load();
    // A user can switch away from Calendar while a completion is saving.
    // Drop stale reads, but let a pending write update this vault's session.
    return () => { if (!pending.current) latest.current = undefined; };
  }, [load, enabled]);

  const reload = useCallback(() => {
    if (pending.current) return Promise.resolve(undefined);
    setLoading(true);
    fail('');
    return load();
  }, [load]);

  const change = useCallback(async (edit: ProjectChange) => {
    if (!catalog || loading || pending.current) return;
    pending.current = true;
    setBusy(true);
    fail('');
    const token = Symbol();
    latest.current = token;
    try {
      const operation = projectChange(root, catalog.revision, edit);
      void trackSave(operation.then(() => undefined), 'preferences');
      const updated = await operation;
      if (token !== latest.current) return;
      store(updated);
      if (updated.revision !== catalog.revision) return updated;
    } catch (reason) {
      if (token === latest.current) fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      pending.current = false;
      if (token === latest.current) setBusy(false);
    }
  }, [root, catalog, loading]);
  return useMemo(() => ({ catalog, change, loading, busy, error, fail, reload }), [catalog, change, loading, busy, error, reload]);
}

export const ProjectStore = createContext<ReturnType<typeof useProjectStore> | undefined>(undefined);

export function useProjects(root: string) {
  const shared = useContext(ProjectStore);
  const standalone = useProjectStore(root, !shared);
  return shared ?? standalone;
}

export function useProjectDraft(dirty: boolean) {
  const [warning, setWarning] = useState('');
  useLayoutEffect(() => {
    if (!dirty) return;
    return flushBeforeClose(() => {
      setWarning('Save your project edits or choose Cancel before closing.');
      return Promise.reject(new Error('Pending project edits'));
    }, 'preferences');
  }, [dirty]);
  return dirty ? warning : '';
}
