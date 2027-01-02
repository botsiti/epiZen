import type { ReactNode } from 'react';
import { ProjectStore, useProjectStore } from './useProjects';

/** Mounted per vault. Calendar and Business share one revision and one write queue.
 * The project inventory itself is only requested in an open project. */
export function ProjectSession({ root, active, children }: { root: string; active: boolean; children: ReactNode }) {
  const store = useProjectStore(root, active);
  return <ProjectStore.Provider value={store}>{children}</ProjectStore.Provider>;
}
