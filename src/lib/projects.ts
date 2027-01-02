export type ProjectPhase = 'planning' | 'active' | 'waiting' | 'paused' | 'done' | 'archived';
export type ProjectCategory = 'software' | 'studio' | 'general';
export interface ProjectDetails {
  name: string;
  business: string;
  category: ProjectCategory;
  phase: ProjectPhase;
  brief: string;
  next: string;
  pinned: boolean;
}
export interface ProjectSource {
  id: string;
  name: string;
  path: string;
  folder: boolean;
}
/** Local planning data. Keep it outside ProjectDetails, which can be shared. */
export interface ProjectTask {
  id: string;
  title: string;
  due?: string;
  done: boolean;
}
export interface Project {
  id: string;
  details: ProjectDetails;
  sources: ProjectSource[];
  shared: boolean;
  documents: Record<string, string>;
  tasks?: ProjectTask[];
}
export interface ProjectCatalog { revision: number; projects: Project[] }
export type ProjectChange =
  | { type: 'create'; details: ProjectDetails }
  | ({ type: 'task'; project: string; task?: string } & Omit<ProjectTask, 'id'>)
  | { type: 'deleteTask'; project: string; task: string }
  | { type: 'link'; folders: boolean; project?: string }
  | { type: 'relink'; project: string; source: string; folders: boolean }
  | { type: 'edit'; project: string; details: ProjectDetails }
  | { type: 'remove'; project: string }
  | { type: 'detach'; project: string; source: string }
  | { type: 'share'; project: string; enabled: boolean }
  | { type: 'document'; project: string; item: string; fingerprint?: string };
export type ProjectKind = 'instruction' | 'document' | 'skill' | 'plugin' | 'media' | 'file';
export interface ProjectItem {
  id: string;
  source: string;
  name: string;
  relative: string;
  kind: ProjectKind;
  providers: string[];
  bytes: number;
  modified: number | null;
  linked: boolean;
  available: boolean;
  preview: boolean;
}
export interface ProjectInventory { items: ProjectItem[]; problems: Record<string, string>; limited: boolean }
export interface ProjectDocument { text: string; fingerprint: string }
export interface ProjectQuery { project?: string; item?: string; offset?: number }
export type ProjectDestination = 'agents' | 'claude' | 'codex' | 'plugins';
export interface ProjectTransfer { from: string; item: string; to: string; destination: ProjectDestination; review?: string }
export interface ProjectPlan { files: string[]; bytes: number; executables: number; destination: string; review: string; copied: boolean }
export const GLOBAL = 'global';
export const phases = { planning: 'Planning', active: 'Active', waiting: 'Waiting', paused: 'Paused', done: 'Done', archived: 'Archived' } as const;
export const categories = { software: 'Software', studio: 'Studio', general: 'Project' } as const;
export const kindNames = { instruction: 'Instructions', document: 'Documents', skill: 'Skills', plugin: 'Plugins', media: 'Media', file: 'Files' } as const;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function sortProjects(projects: readonly Project[]) {
  return [...projects].sort((a, b) => Number(b.details.pinned) - Number(a.details.pinned) || collator.compare(a.details.name, b.details.name));
}

function matching(fields: string[], query: string) {
  const values = fields.join('\n').normalize('NFC').toLowerCase();
  return query.normalize('NFC').trim().toLowerCase().split(/\s+/).every(word => values.includes(word));
}

export function projectMatches({ details: d, sources }: Project, query: string) {
  return !query || matching([d.name, d.business, d.brief, d.next, categories[d.category], phases[d.phase], ...sources.map(s => s.name)], query);
}

export function itemMatches(item: ProjectItem, query: string) {
  return !query || matching([item.name, item.relative, ...item.providers, kindNames[item.kind]], query);
}

export type Section = 'overview' | 'tasks' | 'context' | 'skills' | 'plugins' | 'sources';
export const belongs = (kind: ProjectKind, section: Section) =>
  section === 'tasks' ? false : section === 'skills' ? kind === 'skill' : section === 'plugins' ? kind === 'plugin'
  : section === 'context' ? kind === 'instruction' || kind === 'document'
  : section === 'sources' ? kind === 'media' || kind === 'file' : true;

export function variations(items: readonly ProjectItem[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.available || !(item.kind === 'skill' || item.kind === 'plugin')) continue;
    const name = item.kind + '/' + item.name.normalize('NFC').toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return (item: ProjectItem) => (counts.get(item.kind + '/' + item.name.normalize('NFC').toLowerCase()) ?? 0) > 1;
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
