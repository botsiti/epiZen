import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { projectCatalog, projectChange, projectInventory, projectReveal } from '../../lib/api';
import type { ProjectAssistant } from '../../lib/assistant/projectQuestion';
import { GLOBAL, sortProjects, type Project, type ProjectCatalog, type ProjectChange, type ProjectInventory, type ProjectItem } from '../../lib/projects';
import { ErrorBoundary } from '../ErrorBoundary';
import { trackSave } from '../../lib/saving';
import { WorkspaceSwitch } from '../workspace/WorkspaceSwitch';
import { AskProject, ReadDocument } from './ProjectContext';
import { ProjectDetail, type ProjectDialog } from './ProjectDetail';
import { ProjectIndex } from './ProjectIndex';
import { ConfirmChange, CopyBundle, EditProject, LinkProject, type ClipboardItem } from './ProjectSheets';
import { Tool } from './ProjectUI';
import { Symbol } from './Symbol';
import './business.css';

const INDEX = 'projects';
const ARCHIVE = 'archive';
interface Props {
  root: string;
  onLife: () => void;
  onSettings: (section: 'agents' | 'synthesis') => void;
  agentStatus?: ReactNode;
  assistant: ProjectAssistant;
}
type Dialog = ProjectDialog | { type: 'paste'; clip: ClipboardItem; to: string };

function useInventory(root: string, owner: string | undefined, revision: number) {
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

function BusinessWorkspace({ root, onLife, assistant, agentStatus, onSettings }: Props) {
  const [catalog, setCatalog] = useState<ProjectCatalog>();
  const [page, select] = useState(INDEX);
  const [attempt, retry] = useState(0);
  const [refresh, rescan] = useState(0);
  const [error, fail] = useState('');
  const [dialog, show] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [clip, setClip] = useState<ClipboardItem>();
  const [notice, notify] = useState('');
  const generation = useRef(0);
  const main = useRef<HTMLElement>(null);
  const projects = useMemo(() => sortProjects(catalog?.projects ?? []), [catalog]);
  const active = projects.filter(p => p.details.phase !== 'archived');
  const current = projects.find(p => p.id === page);
  const owner = current?.id ?? (page === GLOBAL ? GLOBAL : undefined);
  const archive = page === ARCHIVE || current?.details.phase === 'archived';
  const index = useInventory(root, owner, refresh);
  const groups = useMemo(() => {
    const byName = new Map<string, Project[]>();
    for (const p of projects) {
      if (p.details.phase === 'archived') continue;
      const name = p.details.pinned ? 'Pinned' : p.details.business || 'Projects';
      const entries = byName.get(name) ?? [];
      entries.push(p);
      byName.set(name, entries);
    }
    return [...byName.entries()];
  }, [projects]);
  useLayoutEffect(() => {
    main.current?.focus({ preventScroll: true });
    if (main.current) main.current.scrollTop = 0;
  }, [page]);
  useEffect(() => {
    const generationId = ++generation.current;
    let active = true;
    void projectCatalog(root).then(list => {
      if (!active || generation.current !== generationId) return;
      setCatalog(list);
      select(prev => prev === GLOBAL || prev === ARCHIVE || list.projects.some(p => p.id === prev) ? prev : INDEX);
      setClip(prev => prev?.from === GLOBAL || list.projects.some(p => p.id === prev?.from) ? prev : undefined);
    }).catch((reason: unknown) => {
      if (active && generation.current === generationId) fail(String(reason));
    });
    return () => { active = false; };
  }, [root, attempt]);
  const reload = () => {
    if (pending.current) return;
    fail(''); notify('');
    retry(n => n + 1);
    rescan(n => n + 1);
  };
  const open = (next?: Dialog) => { fail(''); notify(''); show(next); };
  const close = () => open();
  const go = (id: string) => {
    if (pending.current) return;
    close(); select(id);
  };
  const save = async (change: ProjectChange, success?: string) => {
    if (!catalog || pending.current) return false;
    pending.current = true;
    setBusy(true);
    fail(''); notify('');
    const serial = ++generation.current;
    try {
      const operation = projectChange(root, catalog.revision, change);
      void trackSave(operation.then(() => undefined), 'preferences');
      const updated = await operation;
      if (serial !== generation.current) return false;
      setCatalog(updated);
      if (updated.revision === catalog.revision) return false;
      if (change.type === 'link' && !change.project) {
        const added = updated.projects.filter(p => !catalog.projects.some(prev => prev.id === p.id));
        select(added.length === 1 ? added[0]!.id : INDEX);
        notify(added.length === 1 ? 'Project linked.' : added.length + ' projects linked.');
      }
      if (change.type === 'remove') {
        select(archive ? ARCHIVE : INDEX);
        if (clip?.from === change.project) setClip(undefined);
      }
      if (change.type === 'link' || change.type === 'relink' || change.type === 'detach') {
        if (clip?.from === change.project) setClip(undefined);
        rescan(n => n + 1);
      }
      show(undefined);
      if (success) notify(success);
      return true;
    } catch (reason) {
      if (serial === generation.current) fail(String(reason));
      return false;
    } finally { pending.current = false; setBusy(false); }
  };
  const reveal = (target: { source: string } | { item: string }, project = owner) => {
    if (!project) return;
    const token = generation.current;
    void projectReveal(root, project, target).catch((reason: unknown) => { if (generation.current === token) fail(String(reason)); });
  };
  const copy = (item: ProjectItem, immediately: boolean) => {
    if (!owner) return;
    const selection = { from: owner, item };
    if (immediately) open({ type: 'paste', clip: selection, to: '' });
    else { setClip(selection); notify(''); }
  };
  const paste = () => { if (clip) open({ type: 'paste', clip, to: owner ?? '' }); };
  const closeProps = { close, error, busy, save };
  const configure = () => onSettings('synthesis');
  const openAccess = () => onSettings('agents');
  const header = current?.details.name ?? (page === GLOBAL ? 'Global' : archive ? 'Archive' : 'Projects');
  return <div className="biz" data-testid="business-workspace" onKeyDown={e => {
    if (e.target instanceof Element && e.target.closest('dialog, [aria-modal=true]')) return;
    if (e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v' && clip &&
      !(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable=true]'))) {
      e.preventDefault(); paste();
    }
    if (e.key === 'Escape' && !dialog && !e.defaultPrevented && owner) {
      e.preventDefault(); go(archive ? ARCHIVE : INDEX);
    }
    e.stopPropagation();
  }} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
    onDrop={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}>
    <nav className="biz-rail" aria-label="Business">
      <WorkspaceSwitch business onChange={onLife}/>
      <div className="biz-rail-scroll">
        <button type="button" className="biz-nav" aria-current={page === INDEX ? 'page' : undefined} onClick={() => go(INDEX)}>
          <Symbol name="projects"/>All projects<span>{active.length}</span>
        </button>
        <button type="button" className="biz-nav" data-testid="global-projects" aria-current={page === GLOBAL ? 'page' : undefined} onClick={() => go(GLOBAL)}>
          <Symbol name="global"/>Global
        </button>
        {groups.map(([group, entries]) => <section key={group}>
          <h2 title={group}>{group}</h2>
          {entries.map(p => <button key={p.id} type="button" className="biz-nav"
            aria-current={page === p.id ? 'page' : undefined} title={p.details.name} onClick={() => go(p.id)}>
            <Symbol name={p.details.category}/><span className="biz-line">{p.details.name}</span>
          </button>)}
        </section>)}
        <button type="button" className="biz-nav biz-archive" aria-current={page === ARCHIVE ? 'page' : undefined} onClick={() => go(ARCHIVE)}>
          <Symbol name="archive"/>Archive<span>{projects.length - active.length || ''}</span>
        </button>
      </div>
      <div className="biz-rail-foot">
        <button type="button" className="biz-nav" onClick={openAccess}><Symbol name="link"/>Agent access</button>
        <button type="button" className="biz-nav" disabled={busy || !catalog} onClick={() => open({ type: 'add' })}><Symbol name="plus"/>Link project…</button>
      </div>
    </nav>
    <div className="biz-main">
      <div className="biz-toolbar">
        {owner ? <button type="button" className="biz-back" onClick={() => go(archive ? ARCHIVE : INDEX)}>
          <Symbol name="back" size={15}/>{archive ? 'Archive' : 'Projects'}</button> : <span>Business</span>}
        <Symbol name="forward" size={12}/><span className="biz-line">{header}</span>
        <div className="biz-buttons">{agentStatus}
          <Tool name="refresh" label="Refresh projects" disabled={busy} onClick={reload}/>
          {owner && <Tool name="projects" label="All projects" onClick={() => go(INDEX)}/>}
        </div>
      </div>
      {clip && <div className="biz-clipboard"><Symbol name="copy"/><span className="biz-line">{clip.item.name}</span>
        <button className="biz-link" type="button" onClick={paste} disabled={busy}>{owner ? 'Paste here…' : 'Choose destination…'}</button>
        <Tool name="close" label="Clear copied item" onClick={() => setClip(undefined)}/>
      </div>}
      {error && !dialog && <div role="alert" className="biz-alert">{error}<button type="button" className="biz-link" onClick={reload}>Refresh</button></div>}
      {notice && <div role="status" className="biz-alert">{notice}<Tool name="close" label="Dismiss" onClick={() => notify('')}/></div>}
      <main className="biz-scroll" aria-label="Business workspace" ref={main} tabIndex={-1}>
        <ErrorBoundary label="Projects" key={page}>
          {!catalog ? !error && <p className="biz-nothing" role="status">Opening projects…</p> :
          owner ? <ProjectDetail project={current} inventory={index?.index} issue={index?.error} busy={busy} onRetry={reload} open={open}
            reveal={reveal} copy={copy} access={openAccess}
            forget={id => void save({ type: 'document', project: owner, item: id })}
            unshare={() => void save({ type: 'share', project: owner, enabled: false }, 'Connector access removed.')}/> :
          <ProjectIndex projects={projects} archive={archive} onOpen={go} onAdd={() => open({ type: 'add' })}
            onReveal={(project, source) => reveal({ source }, project)}
            onEdit={p => open({ type: 'edit', project: p })} onPin={p => void save({ type: 'edit', project: p.id, details: { ...p.details, pinned: !p.details.pinned } })}/>}
        </ErrorBoundary>
      </main>
    </div>
    {dialog?.type === 'add' && <LinkProject {...closeProps} project={dialog.project}/>}
    {dialog?.type === 'edit' && <EditProject {...closeProps} project={dialog.project} businesses={[...new Set(projects.map(p => p.details.business).filter(Boolean))]}/>}
    {(dialog?.type === 'share' || dialog?.type === 'remove' || dialog?.type === 'detach' || dialog?.type === 'relink') &&
      <ConfirmChange {...closeProps} mode={dialog.type} project={dialog.project} source={'source' in dialog ? dialog.source : undefined}/>}
    {dialog?.type === 'read' && owner && <ReadDocument {...closeProps} key={dialog.item.id} root={root} project={current} owner={owner}
      item={dialog.item} reveal={() => reveal({ item: dialog.item.id })} ask={() => open({ type: 'ask', item: dialog.item })} copy={() => copy(dialog.item, true)}/>}
    {dialog?.type === 'ask' && current && <AskProject root={root} project={current} items={index?.index?.items ?? []} initial={dialog.item}
      assistant={assistant} close={close} configure={configure}/>}
    {dialog?.type === 'paste' && <CopyBundle root={root} projects={projects} clip={dialog.clip} initial={dialog.to} close={close}
      complete={target => {
        setClip(undefined); show(undefined); rescan(n => n + 1);
        notify('Copied to ' + (target === GLOBAL ? 'Global' : projects.find(p => p.id === target)?.details.name) + '.');
      }}/>}
  </div>;
}

export default memo(BusinessWorkspace);
