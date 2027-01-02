import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
export function useProjects(root: string) {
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
      return updated;
    }).catch((reason: unknown) => {
      if (token === latest.current) fail(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    }).finally(() => {
      if (token === latest.current) setLoading(false);
    });
  }, [root]);

  useEffect(() => {
    void load();
    return () => { latest.current = undefined; };
  }, [load]);

  const reload = () => {
    if (pending.current) return;
    setLoading(true);
    fail('');
    return load();
  };

  const change = async (edit: ProjectChange) => {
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
  };
  return { catalog, change, loading, busy, error, fail, reload };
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
