import { phases, type Project, type ProjectPhase } from '../../lib/projects';

export interface ProjectView {
  query: string;
  layout?: 'gallery' | 'rows' | 'board';
  phase: ProjectPhase | '';
  group: string;
}

export const initialView: ProjectView = { query: '', phase: '', group: '' };

export const stages = ['planning', 'active', 'waiting', 'paused', 'done'] as const;
export const stageOptions = stages.map(value => ({ value, label: phases[value] }));
export type MoveProject = (project: Project, phase: ProjectPhase) => void;
