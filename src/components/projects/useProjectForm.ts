import { useState } from 'react';
import type { ProjectCatalog } from '../../lib/projects';
import { useProjectDraft } from './useProjects';

export type RefreshCatalog = () => Promise<ProjectCatalog | undefined>;

interface Options<T> {
  initial: T;
  error?: string;
  refresh: RefreshCatalog;
  read: (catalog: ProjectCatalog) => T | undefined;
  labels: Record<keyof T, string>;
}

/** All fields here are scalar. An external edit to a different field can be
 * retained automatically. Overlapping edits need a choice before any write. */
export function useProjectForm<T extends object>({ initial, error, refresh, read, labels }: Options<T>) {
  const [values, set] = useState(initial);
  const [base, reset] = useState(initial);
  const [collisions, setCollisions] = useState<(keyof T)[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const fields = Object.keys(initial) as (keyof T)[];
  const dirty = fields.some(field => values[field] !== base[field]);
  const warning = useProjectDraft(dirty);
  const stale = retry || error?.startsWith('Projects changed in another window.') === true;
  const patch = (change: Partial<T>) => set(prev => ({ ...prev, ...change }));

  const review = async () => {
    setRetry(true);
    const catalog = await refresh();
    if (!catalog) return;
    setRetry(false);
    const latest = read(catalog);
    if (!latest) { setUnavailable(true); return; }
    const conflicting: (keyof T)[] = [];
    const next = { ...latest };
    for (const field of fields) {
      if (base[field] === values[field]) continue;
      if (base[field] !== latest[field] && values[field] !== latest[field]) conflicting.push(field);
      next[field] = values[field];
    }
    reset(latest);
    set(next);
    setCollisions(conflicting);
    setReviewed(true);
  };

  const field = collisions[0];
  const conflict = field && {
    field: labels[field],
    saved: String(base[field] || (base[field] === false ? 'Off' : 'Empty')),
    draft: String(values[field] || (values[field] === false ? 'Off' : 'Empty')),
    choose: (mine: boolean) => {
      if (!mine) set(prev => ({ ...prev, [field]: base[field] }));
      setCollisions(prev => prev.slice(1));
    },
  };
  return {
    values, patch, conflict, review: stale ? review : undefined, blocked: stale || unavailable || !!field,
    message: unavailable ? 'This item was removed. Copy any text you want to keep before closing.'
      : error || warning || (reviewed && !field ? 'Other changes loaded. Review before saving.' : ''),
  };
}
