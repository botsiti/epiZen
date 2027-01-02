import { useMemo, useState } from 'react';
import { belongs, categories, fileSize, GLOBAL, itemMatches, kindNames, phases, variations, type Project, type ProjectInventory, type ProjectItem, type ProjectSource, type Section } from '../../lib/projects';
import { Select } from '../Select';
import { Etching, Search, Tool } from './ProjectUI';
import { ProjectMark } from './ProjectIdentity';
import { projectStyle } from './projectInk';
import { PhaseMark, Symbol, type SymbolName } from './Symbol';
import { TaskPanel, TaskPreview, type TaskActions, type TaskFilters } from './ProjectTasks';

export type ProjectDialog =
  | { type: 'add'; project?: Project }
  | { type: 'edit' | 'remove' | 'share'; project: Project }
  | { type: 'detach' | 'relink'; project: Project; source: ProjectSource }
  | { type: 'read'; item: ProjectItem }
  | { type: 'ask'; item?: ProjectItem };

interface Props extends TaskActions, TaskFilters {
  section: Section;
  onSection: (section: Section) => void;
  project?: Project;
  inventory?: ProjectInventory;
  issue?: string;
  onRetry: () => void;
  open: (dialog: ProjectDialog) => void;
  reveal: (target: { source: string } | { item: string }) => void;
  copy: (item: ProjectItem, immediately: boolean) => void;
  unshare: () => void;
  forget: (id: string) => void;
  access: () => void;
}

const sections: Record<Section, string> = { overview: 'Overview', tasks: 'Tasks', context: 'Context', skills: 'Skills', plugins: 'Plugins', sources: 'Sources' };
const empty = {
  overview: '', tasks: '', context: 'Link a brief or transcript, or add Markdown to the project folder.',
  skills: 'Link a skill folder or copy a skill here from another project or Global.',
  plugins: 'Link a plugin folder or copy a plugin here from another project.',
  sources: 'No linked media.',
};
const glyph: Record<ProjectItem['kind'], SymbolName> = { instruction: 'instruction', document: 'file', skill: 'skill', plugin: 'plugin', file: 'file', media: 'studio' };
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function ProjectDetail(props: Props) {
  const { project: p, inventory: index, issue, busy, onRetry, open, reveal, unshare, forget, access } = props;
  const { section, onSection, today, save, editTask } = props;
  const taskActions = { today, busy, save, editTask };
  const [query, search] = useState('');
  const [provider, filter] = useState('');
  const items = index?.items ?? [];
  const problems = Object.values(index?.problems ?? {});
  const visible = items.filter(item => belongs(item.kind, section));
  const providers = [...new Set(visible.flatMap(i => i.providers))];
  const rows = visible.filter(item => itemMatches(item, query) && (!provider || !providers.includes(provider) || item.providers.includes(provider)));
  const list = (p ? Object.keys(sections) : ['skills', 'plugins']) as Section[];
  const move = (value: Section) => { onSection(value); search(''); filter(''); };
  const names = new Map(p?.sources.map(s => [s.id, s.name]));
  const grants = Object.keys(p?.documents ?? {});
  const missing = grants.filter(id => !items.some(i => i.id === id && i.available));
  const title = p?.details.name ?? 'Global';
  const actions = (s: ProjectSource, primary = false) => <div className="biz-location" key={s.id}>
    <Symbol name={s.folder ? 'folder' : 'file'} size={20}/>
    <div><strong>{s.name}</strong><span title={s.path}>{s.path}</span>
      {index?.problems[s.id] && <small>{index.problems[s.id]}</small>}
    </div>
    <div className="biz-buttons">
      {p && <button className="biz-link" type="button" disabled={busy} onClick={() => open({ type: 'relink', project: p, source: s })}>Relink…</button>}
      {p && !primary && <Tool name="close" label={'Unlink ' + s.name} disabled={busy} onClick={() => open({ type: 'detach', project: p, source: s })}/>}
      <Tool name="reveal" label={'Show ' + s.name + ' in Finder'} disabled={!!index?.problems[s.id]} onClick={() => reveal({ source: s.id })}/>
    </div>
  </div>;
  return <section className="biz-page biz-detail" aria-label={title} data-testid="project-detail" style={p && projectStyle(p.id)}>
    <div className="biz-title">
      {p ? <div className="biz-detail-name">
        <ProjectMark project={p} size={32}/>
        <div>
          <h1 title={title}>{title}</h1>
          <div className="biz-subtitle">
            <span className="biz-phase"><PhaseMark phase={p.details.phase}/>{phases[p.details.phase]}</span>
            <span>{p.details.business || categories[p.details.category]}</span>
            <span><Symbol name={p.shared ? 'link' : 'lock'} size={14}/>{p.shared ? 'Brief shared' : 'Private'}</span>
          </div>
        </div>
      </div> : <h1>{title}</h1>}
      {p && <div className="biz-buttons">
        <button className="biz-btn" type="button" onClick={() => open({ type: 'edit', project: p })} disabled={busy}><Symbol name="edit" size={15}/>Edit</button>
        <button className="biz-btn is-primary" type="button" onClick={() => open({ type: 'ask' })} disabled={busy}><Symbol name="ask"/>Ask</button>
      </div>}
    </div>
    {!p && <p className="biz-caption">Personal skills and cached agent plugins on this Mac. Global items are private.</p>}
    <div className="biz-sections" role="group" aria-label="Project sections">
      {list.map(key => <button key={key} type="button" data-testid={'project-tab-' + key} aria-pressed={section === key} onClick={() => move(key)}>
        {sections[key]}{key === 'tasks' ? <span>{p?.tasks?.filter(t => !t.done).length ?? 0}</span> :
          index && key !== 'overview' && <span>{key === 'sources' ? p?.sources.length : items.filter(i => belongs(i.kind, key)).length}</span>}
      </button>)}
    </div>
    {issue && <div className="biz-alert" role="alert">{issue}<button type="button" className="biz-btn" onClick={onRetry}>Retry</button></div>}
    {!index && !issue && <p role="status">Reading project sources…</p>}
    {problems.length > 0 && section !== 'sources' &&
      <div className="biz-alert" role="status">
        {problems.length === 1 ? problems[0] : 'Several locations are offline or have moved.'}
        <button type="button" className="biz-link" onClick={() => move('sources')}>Review sources</button>
      </div>}
    {index?.limited && <p className="biz-caption">Showing a limited inventory. Link a more specific folder to see more files.</p>}
    {p && section === 'tasks' && <TaskPanel projects={[p]} project={p} {...taskActions} filter={props.filter} updateFilter={props.updateFilter}/>}
    {p && section === 'overview' && <>
      <div className="biz-brief">
        <Etching category={p.details.category} seed={p.id}/>
        <div>
          <h2>Project brief</h2>
          {p.details.brief ? <p>{p.details.brief}</p> : <button className="biz-link" type="button" onClick={() => open({ type: 'edit', project: p })}>Write a brief…</button>}
          <h3>Next action</h3>
          {p.details.next ? <p>{p.details.next}</p> : <button className="biz-link" type="button" onClick={() => open({ type: 'edit', project: p })}>Add an action…</button>}
        </div>
      </div>
      <TaskPreview project={p} onAll={() => move('tasks')} {...taskActions}/>
      <div className="biz-overview">
        <div>
          <div className="biz-heading"><h2>Project context</h2><button className="biz-link" type="button" onClick={() => move('context')}>View all</button></div>
          {index && <ItemList {...props} items={items.filter(i => belongs(i.kind, 'context')).slice(0, 5)} short/>}
          {index && !items.some(i => belongs(i.kind,'context')) && <button className="biz-link" type="button" onClick={() => open({ type: 'add', project: p })}>Link a document…</button>}
        </div>
        <div>
          <div className="biz-heading"><h2>Project files</h2></div>
          {(['skills', 'plugins', 'sources'] as const).map(key =>
            <button type="button" className="biz-overview-row" key={key} onClick={() => move(key)}>
              <Symbol name={key === 'skills' ? 'skill' : key === 'plugins' ? 'plugin' : 'folder'}/>
              <span>{sections[key]}</span>
              <small>{key === 'sources' ? p.sources.length : index ? items.filter(i => belongs(i.kind, key)).length : '…'}</small>
              <Symbol name="forward" size={13}/>
            </button>)}
        </div>
      </div>
    </>}
    {p && section === 'sources' && <>
      <div className="biz-heading"><h2>Linked locations</h2>
        <button type="button" className="biz-btn" disabled={busy} onClick={() => open({ type: 'add', project: p })}><Symbol name="plus"/>Link source</button>
      </div>
      {p.sources.map((s, i) => actions(s, i === 0))}
      <p className="biz-caption">{p.sources.length ? 'The first location is the main project. Transfers use the main folder.' :
        'Link a folder or file to include documents in this project. A folder can also receive skills and plugins.'}</p>
      {visible.length > 0 && <div className="biz-heading"><h2>Media &amp; other files</h2></div>}
    </>}
    {section !== 'overview' && section !== 'tasks' && index && (section !== 'sources' || visible.length > 0) && <>
      <div className="biz-filters">
        <Search label={'Search ' + sections[section].toLowerCase()} value={query} onChange={search}/>
        {providers.length > 1 && <Select compact aria-label="Filter by agent" value={providers.includes(provider) ? provider : ''}
          options={[{ value: '', label: 'All agents' }, ...providers.map(value => ({ value, label: value }))]} onChange={filter}/>}
        {p && section !== 'sources' && <button type="button" className="biz-btn" disabled={busy} onClick={() => open({ type: 'add', project: p })}>
          <Symbol name="plus"/>{section === 'skills' ? 'Link skill' : section === 'plugins' ? 'Link plugin' : 'Link source'}
        </button>}
      </div>
      {rows.length ? <ItemList {...props} items={rows}/> : <div className="biz-nothing">{visible.length ? 'No matching items.' : !p ? 'No global ' + sections[section].toLowerCase() + ' found.' : empty[section]}</div>}
      {section === 'plugins' && <p className="biz-caption">Plugin manifests describe local bundles. Epizen never activates them.</p>}
      {section === 'skills' && <p className="biz-caption">Aliases for the same file appear together. Separate installations show their own locations.</p>}
    </>}
    {p && ['overview', 'context', 'sources'].includes(section) && <>
      <div className="biz-access">
        <Symbol name={p.shared ? 'link' : 'lock'} size={20}/>
        <div><h3>Connector access</h3>
          <p>{p.shared ? 'Brief shared · ' + grants.length + (grants.length === 1 ? ' reviewed document' : ' reviewed documents') :
            'This project is private. Share a brief first, then choose individual documents.'} <button type="button" className="biz-link" onClick={access}>Agent settings</button></p>
        </div>
        <button type="button" className="biz-btn" disabled={busy} onClick={() => p.shared ? unshare() : open({ type: 'share', project: p })}>
          {p.shared ? 'Stop sharing' : 'Share brief…'}
        </button>
      </div>
      {index && p.shared && missing.map(id => <div key={id} className="biz-sharing">
        <span>Unavailable document · {names.get(id.split('-')[0] ?? '') ?? 'Removed location'}</span>
        <button className="biz-link" type="button" disabled={busy} onClick={() => forget(id)}>Revoke</button>
      </div>)}
      {section === 'sources' && <button className="biz-link biz-unlink" type="button" disabled={busy} onClick={() => open({ type: 'remove', project: p })}>
        {p.sources.length ? 'Unlink project…' : 'Remove project…'}</button>}
    </>}
  </section>;
}

function ItemList({ items, project, inventory, open, reveal, copy, short }: Props & { items: ProjectItem[]; short?: boolean }) {
  const variant = useMemo(() => variations(inventory?.items ?? []), [inventory]);
  return <div className={'biz-items' + (short ? ' is-short' : '')}>
    {items.map(item => {
      const bundle = item.kind === 'skill' || item.kind === 'plugin';
      const source = project?.sources.length && project.sources.length > 1 ? project.sources.find(s => s.id === item.source)?.name : '';
      const location = (source ? source + ' / ' : '') + item.relative;
      return <div className="biz-item" key={item.id} data-testid={'project-' + item.kind} onKeyDown={e => {
        if (bundle && item.available && e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
          e.preventDefault(); copy(item, false);
        }
      }}>
        <button type="button" className="biz-item-open" aria-label={(item.preview ? 'Read ' : 'Reveal ') + item.name}
          title={location} disabled={!item.available} onClick={() => item.preview ? open({ type: 'read', item }) : reveal({ item: item.id })}>
          <Symbol name={glyph[item.kind]} size={18}/>
          <span>
            <strong>{item.name}</strong>
            <small>{!item.available ? 'Linked outside this location or unavailable' : !short && (bundle || source || item.relative !== item.name)
              ? location : kindNames[item.kind] + ' · ' + fileSize(item.bytes)}</small>
          </span>
        </button>
        {!short && <div className="biz-item-meta">
          {item.providers.length ? <span>{item.providers.join(' · ')}</span> : item.modified ? dateFormat.format(item.modified * 1000) : ''}
          {variant(item) && <small>Separate install</small>}
        </div>}
        {project?.documents[item.id] && <span className="biz-shared" title="Reviewed for the connector"><Symbol name="link" size={15}/></span>}
        {item.available && !short && <div className="biz-buttons">
          {bundle && <>
            <Tool name="copy" label={'Copy ' + item.name} onClick={() => copy(item, false)}/>
            <button type="button" className="biz-link" onClick={() => copy(item, true)}>Copy to…</button>
          </>}
          <Tool name="reveal" label={'Reveal ' + item.name + ' in Finder'} onClick={() => reveal({ item: item.id })}/>
        </div>}
        {!item.available && project && project.id !== GLOBAL && <button className="biz-link" type="button" onClick={() => open({ type: 'add', project })}>Link original…</button>}
      </div>;
    })}
  </div>;
}
