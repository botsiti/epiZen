import { useMemo, useState } from 'react';
import { sortProjects, type Project, type ProjectCatalog, type ProjectChange } from '../../lib/projects';
import { reason } from './useNoteWriter';

export interface CalendarBusiness {
  projects: readonly Project[];
  busy: boolean;
  loading: boolean;
  error: string;
  reload: () => Promise<ProjectCatalog | undefined>;
  change: (edit: ProjectChange) => Promise<ProjectCatalog | undefined>;
  openProject: (id: string, completed: boolean) => void;
}

/** Match My tasks' portfolio order and keep project failures local to Calendar. */
export function useCalendarBusiness(source?: CalendarBusiness) {
  const projects = useMemo(() => sortProjects((source?.projects ?? []).filter(p => p.details.phase !== 'archived')), [source?.projects]);
  const [problem, setProblem] = useState('');
  if (!source) return undefined;
  const run = async (operation: () => Promise<ProjectCatalog | undefined>, fallback: string) => {
    setProblem('');
    try {
      const result = await operation();
      if (!result) setProblem(fallback);
      return result;
    } catch (error) {
      setProblem(reason(error));
      return undefined;
    }
  };
  return {
    ...source, projects, error: source.error || problem,
    change: (edit: ProjectChange) => run(() => source.change(edit), 'Couldn’t save the project task. Refresh projects and try again.'),
    reload: () => run(source.reload, 'Couldn’t refresh projects.'),
  };
}
