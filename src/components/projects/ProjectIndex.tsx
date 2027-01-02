import { useMemo } from 'react';
import { categories, projectMatches, type Project } from '../../lib/projects';
import { Select } from '../Select';
import { Etching, Search, Tool } from './ProjectUI';
import { ProjectBoard, ProjectStatus, SharedBrief, ProjectProgress } from './ProjectBoard';
import { initialView, stageOptions, type MoveProject, type ProjectView } from './projectViews';
import { ProjectFolder } from './ProjectFolder';
import { Symbol } from './Symbol';
import { ProjectMark } from './ProjectIdentity';
import { projectStyle } from './projectInk';

interface Props {
  projects: Project[];
  today: Date;
  archive: boolean;
  view: ProjectView;
  onView: (next: ProjectView) => void;
  busy: boolean;
  onOpen: (project: string) => void;
  onAdd: () => void;
  onCreate: () => void;
  onEdit: (p: Project) => void;
  onPin: (p: Project) => void;
  onReveal: (project: string, source: string) => void;
  onMove: MoveProject;
}

function ProjectButtons({ onAdd, onCreate, busy }: Pick<Props, 'onAdd' | 'onCreate' | 'busy'>) {
  return <div className="biz-buttons biz-create">
    <button type="button" className="biz-btn" onClick={onAdd} data-testid="new-project" disabled={busy}>
      <Symbol name="addFolder"/>Link project</button>
    <button type="button" className="biz-btn is-primary" onClick={onCreate} data-testid="create-project" disabled={busy}>
      <Symbol name="plus"/>New project</button>
  </div>;
}

export function ProjectIndex(props: Props) {
  const { projects, today, archive, view, onView, busy, onOpen, onEdit, onPin, onReveal, onMove } = props;
  const { query, phase, group } = view;
  const update = (patch: Partial<ProjectView>) => onView({ ...view, ...patch });
  const list = useMemo(() => projects.filter(p => (p.details.phase === 'archived') === archive), [projects, archive]);
  const groups = [...new Set(list.map(p => p.details.business).filter(Boolean))].sort();
  const layout = view.layout ?? (list.length > 9 || archive ? 'rows' : 'gallery');
  const shown = list.filter(p => (!phase || layout === 'board' || p.details.phase === phase) &&
    (!group || !groups.includes(group) || p.details.business === group) && projectMatches(p, query));
  const next = shown.filter(p => p.details.next && !['done', 'archived'].includes(p.details.phase));
  const here = shown.filter(p => p.sources.length > 0);
  if (!list.length) return <div className="biz-empty" data-testid="project-empty">
    <ProjectFolder archive={archive}/>
    <h1>{archive ? 'No archived projects' : projects.length ? 'No active projects' : 'Your first project'}</h1>
    <p>{archive ? 'Set the status to Archived in Edit to move a project here.' :
      'Start with a brief and private tasks, or link a file or folder from Finder. Your files stay in place.'}</p>
    {!archive && <ProjectButtons {...props}/>}
  </div>;
  return <section className={'biz-page biz-index' + (layout === 'board' ? ' is-board' : '')} aria-label="Project overview">
    <div className="biz-title">
      <h1>{archive ? 'Archive' : 'Projects'} <span>{list.length}</span></h1>
      {!archive && <ProjectButtons {...props}/>}
    </div>
    <div className="biz-filters">
      <Search label="Search projects" value={query} onChange={value => update({ query: value })}/>
      {groups.length > 0 && <Select compact aria-label="Filter by business" value={groups.includes(group) ? group : ''}
        options={[{ value: '', label: 'All businesses' }, ...groups.map(g => ({ value: g, label: g }))]} onChange={value => update({ group: value })}/>}
      {!archive && layout !== 'board' && <Select compact aria-label="Filter by status" value={phase}
        options={[{ value: '', label: 'All statuses' }, ...stageOptions]} onChange={value => update({ phase: value })}/>}
      <div role="group" aria-label="Project layout" className="biz-layout">
        <Tool name="projects" label="Gallery" pressed={layout === 'gallery'} onClick={() => update({ layout: 'gallery' })}/>
        <Tool name="list" label="List" pressed={layout === 'rows'} onClick={() => update({ layout: 'rows' })}/>
        {!archive && <Tool name="board" label="Board" pressed={layout === 'board'} onClick={() => update({ layout: 'board', phase: '' })}/>}
      </div>
    </div>
    {!shown.length ? <div className="biz-nothing"><p>No matching projects.</p>
      <button type="button" className="biz-link" onClick={() => update(initialView)}>Clear filters</button>
    </div> : layout === 'board' ?
      <ProjectBoard projects={shown} today={today} busy={busy} onOpen={onOpen} onMove={onMove}/> :
      <div className={'biz-projects is-' + layout}>
        {shown.map(p => <article key={p.id} data-testid="project-card" className="biz-project" aria-label={p.details.name} style={projectStyle(p.id)}>
          <button type="button" className="biz-open-project" aria-label={'Open ' + p.details.name} onClick={() => onOpen(p.id)}>
            {layout === 'gallery' && <span className="biz-cover"><Etching category={p.details.category} seed={p.id}/></span>}
            <span className="biz-card-name">
              <ProjectMark project={p} size={22}/>
              <span className="biz-project-id">
                <strong title={p.details.name}>{p.details.name}</strong>
                <small>{p.details.business || categories[p.details.category]}
                  {p.sources.length > 0 && <> · {p.sources.length} {p.sources.length === 1 ? 'source' : 'sources'}</>}
                </small>
              </span>
            </span>
          </button>
          <div className="biz-project-footer">
            <ProjectStatus project={p} busy={busy} onMove={onMove}/>
            {p.shared && <SharedBrief/>}
            <ProjectProgress project={p} today={today}/>
          </div>
          <Tool name="pin" label={(p.details.pinned ? 'Unpin ' : 'Pin ') + p.details.name} pressed={p.details.pinned}
            disabled={busy} onClick={() => onPin(p)}/>
        </article>)}
      </div>}
    {!archive && layout !== 'board' && next.length > 0 && <section className="biz-next">
      <div className="biz-heading"><h2>Next actions</h2></div>
      {next.map(p => <button key={p.id} type="button" className="biz-next-row" disabled={busy} onClick={() => onEdit(p)}>
        <ProjectMark project={p}/><span className="biz-line">{p.details.next}</span>
        <span className="biz-line">{p.details.name}</span><Symbol name="forward" size={14}/>
      </button>)}
    </section>}
    {!archive && layout !== 'board' && !next.length && here.length > 0 && <section className="biz-next">
      <div className="biz-heading"><h2>Project locations</h2></div>
      {here.map(p => {
        const source = p.sources[0]!;
        const parent = source.path.split('/').filter(Boolean).at(-2);
        return <button type="button" className="biz-next-row" key={p.id} title={source.path}
          aria-label={'Show ' + p.details.name + ' in Finder'} onClick={() => onReveal(p.id, source.id)}>
          <Symbol name={source.folder ? 'folder' : 'file'}/>
          <span className="biz-line">{parent && <span className="biz-parent">{parent} / </span>}{source.name}</span>
          <span className="biz-line">Show in Finder</span><Symbol name="reveal" size={15}/>
        </button>;
      })}
    </section>}
  </section>;
}
