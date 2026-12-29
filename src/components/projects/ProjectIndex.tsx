import { useMemo, useState } from 'react';
import { categories, phases, projectMatches, type Project, type ProjectPhase } from '../../lib/projects';
import { Select } from '../Select';
import { Etching, Search, Tool } from './ProjectUI';
import { PhaseMark, ProjectGlyph, Symbol } from './Symbol';

interface Props {
  projects: Project[];
  archive: boolean;
  onOpen: (project: string) => void;
  onAdd: () => void;
  onEdit: (project: Project) => void;
  onPin: (project: Project) => void;
  onReveal: (project: string, source: string) => void;
}

export function ProjectIndex({ projects, archive, onAdd, onOpen, onEdit, onPin, onReveal }: Props) {
  const [query, search] = useState('');
  const [layout, setLayout] = useState<'gallery' | 'rows'>(projects.length > 9 || archive ? 'rows' : 'gallery');
  const [phase, setPhase] = useState<ProjectPhase | ''>('');
  const [group, setGroup] = useState('');
  const list = useMemo(() => projects.filter(p => (p.details.phase === 'archived') === archive), [projects, archive]);
  const groups = [...new Set(list.map(p => p.details.business).filter(Boolean))].sort();
  const shown = list.filter(p => (!phase || p.details.phase === phase) && (!group || !groups.includes(group) || p.details.business === group) && projectMatches(p, query));
  const next = shown.filter(p => p.details.next && !['done', 'archived'].includes(p.details.phase));
  if (!list.length) return <div className="biz-empty" data-testid="project-empty">
    <div className="biz-empty-art"><Etching category={archive ? 'general' : 'software'}/></div>
    <h1>{archive ? 'No archived projects' : 'Bring your projects together'}</h1>
    <p>{archive ? 'Set a project’s status to Archived to keep it here.' : 'Link a project folder or file. Your work stays where it is, with its brief, instructions and skills together in Epizen.'}</p>
    {!archive && <button type="button" className="biz-btn is-primary" onClick={onAdd} data-testid="new-project"><Symbol name="plus"/>Link a project</button>}
  </div>;
  return <section className="biz-page" aria-label="Project overview">
    <div className="biz-title">
      <h1>{archive ? 'Archive' : 'Projects'} <span>{list.length}</span></h1>
      {!archive && <button type="button" className="biz-btn is-primary" data-testid="new-project" onClick={onAdd}><Symbol name="plus"/>Link project</button>}
    </div>
    <div className="biz-filters">
      <Search label="Search projects" value={query} onChange={search}/>
      {groups.length > 0 && <Select compact aria-label="Filter by business" value={groups.includes(group) ? group : ''}
        options={[{ value: '', label: 'All businesses' }, ...groups.map(g => ({ value: g, label: g }))]} onChange={setGroup}/>}
      {!archive && <Select compact aria-label="Filter by status" value={phase}
        options={[{ value: '', label: 'All statuses' }, ...Object.entries(phases).filter(([id]) => id !== 'archived').map(([value,label]) => ({ value, label }))]}
        onChange={value => setPhase(value as ProjectPhase | '')}/>}
      <div role="group" aria-label="Project layout" className="biz-layout">
        <Tool name="projects" label="Gallery" pressed={layout === 'gallery'} onClick={() => setLayout('gallery')}/>
        <Tool name="list" label="List" pressed={layout === 'rows'} onClick={() => setLayout('rows')}/>
      </div>
    </div>
    {!shown.length ? <div className="biz-nothing"><p>No matching projects.</p>
      <button type="button" className="biz-link" onClick={() => { search(''); setGroup(''); setPhase(''); }}>Clear filters</button>
    </div> : <div className={'biz-projects is-' + layout}>
      {shown.map(p => <article key={p.id} data-testid="project-card" className="biz-project">
        <button type="button" aria-label={'Open ' + p.details.name} onClick={() => onOpen(p.id)}>
          {layout === 'gallery' ? <div className="biz-cover"><Etching category={p.details.category} seed={p.id}/><ProjectGlyph category={p.details.category}/></div> :
            <ProjectGlyph category={p.details.category}/>}
          <span className="biz-project-id">
            <strong title={p.details.name}>{p.details.name}</strong>
            <small>{p.details.business || (p.details.category === 'general' ? (p.sources[0]?.folder ? 'Folder' : 'File') : categories[p.details.category])}<span> · </span>{p.sources.length} {p.sources.length === 1 ? 'source' : 'sources'}</small>
          </span>
          <span className="biz-phase"><PhaseMark phase={p.details.phase}/>{phases[p.details.phase]}</span>
        </button>
        <Tool name="pin" label={(p.details.pinned ? 'Unpin ' : 'Pin ') + p.details.name} pressed={p.details.pinned} onClick={() => onPin(p)}/>
      </article>)}
    </div>}
    {!archive && next.length > 0 && <section className="biz-next">
      <div className="biz-heading"><h2>Next actions</h2></div>
      {next.map(p => <button key={p.id} type="button" className="biz-next-row" onClick={() => onEdit(p)}>
        <PhaseMark phase={p.details.phase}/><span className="biz-line">{p.details.next}</span>
        <span className="biz-line">{p.details.name}</span><Symbol name="forward" size={14}/>
      </button>)}
    </section>}
    {!archive && !next.length && shown.length > 0 && <section className="biz-next">
      <div className="biz-heading"><h2>Project locations</h2></div>
      {shown.map(p => {
        const source = p.sources[0];
        if (!source) return null;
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
