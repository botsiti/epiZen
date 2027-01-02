import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type ComponentProps, type CSSProperties } from 'react';
import { SidebarDivider } from '../navigator/SidebarDivider';
import { LeftSidebarToggle } from '../workspace/LeftSidebarToggle';
import { ProjectMark } from './ProjectIdentity';
import { PreferenceIcon } from '../settings/icons';
import { projectReveal } from '../../lib/api';
import type { ProjectAssistant } from '../../lib/assistant/projectQuestion';
import { today as currentDay } from '../../lib/dates';
import { openTasks, type TaskFilter } from '../../lib/projectTasks';
import { GLOBAL, phases, sortProjects, type Project, type ProjectChange, type ProjectInventory, type ProjectItem, type Section } from '../../lib/projects';
import { ErrorBoundary } from '../ErrorBoundary';
import { WorkspaceSwitch } from '../workspace/WorkspaceSwitch';
import { AskProject, ReadDocument } from './ProjectContext';
import { ProjectDetail, type ProjectDialog } from './ProjectDetail';
import { ProjectIndex } from './ProjectIndex';
import { initialView, type ProjectView } from './projectViews';
import { ProjectJump } from './ProjectJump';
import { ProjectFolder } from './ProjectFolder';
import { ConfirmChange, CopyBundle, EditProject, LinkProject, type ClipboardItem, type Mutate } from './ProjectSheets';
import { TaskPanel, TaskSheet, type TaskDialog } from './ProjectTasks';
import { Tool } from './ProjectUI';
import { Symbol } from './Symbol';
import { useInventory, useProjects } from './useProjects';
import './business.css';

const INDEX = 'projects';
const ARCHIVE = 'archive';
const TASKS = 'tasks';
const emptyInventory: ProjectInventory = { items: [], problems: {}, limited: false };
const pageNames: Record<string, string> = { [INDEX]: 'Projects', [GLOBAL]: 'Global', [ARCHIVE]: 'Archive', [TASKS]: 'My tasks' };

export interface BusinessProps {
  target?: { id: string; completed: boolean };
  sidebar?: Omit<ComponentProps<typeof SidebarDivider>, 'inner' | 'onPreview'> & { open: boolean; toggle: () => void };
  root: string;
  onLife: () => void;
  onSettings: (section: 'agents' | 'synthesis' | 'appearance') => void;
  today?: Date;
  agentStatus?: ReactNode;
  assistant: ProjectAssistant;
}

export interface BusinessVisit {
  page: string;
  section: Section;
  parent: string;
  top: number;
  parentTop: number;
  projects: ProjectView;
  archive: ProjectView;
  agenda: TaskFilter;
  tasks: TaskFilter;
}

const start: BusinessVisit = { page: INDEX, section: 'overview', parent: INDEX, top: 0, parentTop: 0,
  projects: initialView, archive: initialView, agenda: openTasks, tasks: openTasks };

type Dialog = ProjectDialog | (TaskDialog & { from?: ProjectItem }) | { type: 'create' | 'jump' } | { type: 'paste'; clip: ClipboardItem; to: string };
type Props = BusinessProps & { initial?: BusinessVisit; remember?: (visit: BusinessVisit) => void };

function BusinessWorkspace({ root, onLife, assistant, today = currentDay(), agentStatus, onSettings, initial, remember, sidebar, target }: Props) {
  const { catalog, change, reload, busy, loading, error, fail } = useProjects(root);
  const [visit, setVisit] = useState<BusinessVisit>(() => target
    ? { ...start, projects: initial?.projects ?? start.projects, page: target.id, section: 'tasks',
        tasks: { ...openTasks, completed: target.completed } }
    : initial ?? start);
  const shell = useRef<HTMLDivElement>(null);
  const leftOpen = sidebar?.open ?? true;
  const [refresh, rescan] = useState(0);
  const [dialog, show] = useState<Dialog>();
  const [clip, setClip] = useState<ClipboardItem>();
  const [notice, notify] = useState<{ text: string; undo?: ProjectChange }>();
  const main = useRef<HTMLElement>(null);
  const locationRequest = useRef(0);
  const projects = useMemo(() => sortProjects(catalog?.projects ?? []), [catalog]);
  const active = useMemo(() => projects.filter(p => p.details.phase !== 'archived'), [projects]);
  const current = projects.find(p => p.id === visit.page);
  const page = current || Object.hasOwn(pageNames, visit.page) ? visit.page : INDEX;
  const owner = current?.id ?? (page === GLOBAL ? GLOBAL : undefined);
  const archive = page === ARCHIVE || current?.details.phase === 'archived';
  const parent = archive ? ARCHIVE : visit.parent === TASKS ? TASKS : INDEX;
  const noFiles = current?.sources.length === 0;
  const index = useInventory(root, noFiles ? undefined : owner, refresh);
  const taskCount = active.reduce((sum, p) => sum + (p.tasks?.filter(task => !task.done).length ?? 0), 0);
  const groups = useMemo(() => {
    const byName = new Map<string, Project[]>();
    for (const p of active) {
      const name = p.details.pinned ? 'Pinned' : p.details.business || 'Projects';
      const entries = byName.get(name) ?? [];
      entries.push(p);
      byName.set(name, entries);
    }
    return [...byName.entries()];
  }, [active]);
  const ready = !!catalog;
  const locked = busy || loading;
  useLayoutEffect(() => {
    const pane = main.current;
    if (!pane) return;
    if (ready) {
      pane.focus({ preventScroll: true });
      pane.scrollTop = visit.top;
    }
  }, [page, ready, visit.top]);

  const reloadAll = async () => {
    if (busy) return;
    notify(undefined);
    const updated = await reload();
    if (!updated) return;
    if (!Object.hasOwn(pageNames, visit.page) && !updated.projects.some(p => p.id === visit.page)) {
      setVisit(start);
    }
    setClip(prev => prev?.from === GLOBAL || updated.projects.some(p => p.id === prev?.from) ? prev : undefined);
    rescan(n => n + 1);
    return updated;
  };
  const open = (next?: Dialog) => {
    if (busy || (next && !ready)) return;
    locationRequest.current++;
    if (ready) fail('');
    show(next);
  };
  const close = () => open();
  const go = (id: string, section: Section = id === GLOBAL ? 'skills' : 'overview', back = false) => {
    if (busy || !catalog) return;
    close();
    const from = main.current?.scrollTop ?? 0;
    setVisit(prev => ({
      ...prev, page: id, section, top: back ? prev.parentTop : 0, tasks: openTasks,
      parent: page === TASKS ? TASKS : INDEX,
      parentTop: owner ? 0 : from,
    }));
  };
  const goBack = () => go(parent, 'overview', true);
  const leave = (action: () => void) => {
    if (busy) return;
    remember?.({ ...visit, top: main.current?.scrollTop ?? 0 });
    action();
  };
  const save: Mutate = async (edit, message, undo) => {
    if (!catalog || locked) return false;
    locationRequest.current++;
    notify(undefined);
    const updated = await change(edit);
    if (!updated) return false;
    if (edit.type === 'create' || (edit.type === 'link' && !edit.project)) {
      const added = updated.projects.filter(p => !catalog.projects.some(prev => prev.id === p.id));
      const origin = added[0]?.details.phase === 'archived' ? ARCHIVE : INDEX;
      setVisit(prev => ({ ...prev, section: 'overview', page: added.length === 1 ? added[0]!.id : INDEX,
        parent: origin, top: 0, parentTop: 0, projects: { ...initialView, layout: prev.projects.layout } }));
      if (added.length > 1) notify({ text: added.length + ' projects linked.' });
    }
    if (edit.type === 'remove') {
      setVisit(prev => ({ ...prev, page: archive ? ARCHIVE : INDEX, top: prev.parentTop }));
      if (clip?.from === edit.project) setClip(undefined);
    }
    if (edit.type === 'task' && !edit.task) {
      setVisit(prev => ({
        ...prev, tasks: openTasks,
        agenda: prev.page === TASKS ? { ...prev.agenda, completed: false, query: '',
          selected: prev.agenda.selected === edit.due ? edit.due : undefined } : prev.agenda,
      }));
    }
    if (edit.type === 'link' || edit.type === 'relink' || edit.type === 'detach') {
      if (clip?.from === edit.project) setClip(undefined);
      rescan(n => n + 1);
    }
    show(undefined);
    if (message) notify({ text: message, undo });
    return true;
  };
  const reveal = (target: { source: string } | { item: string }, project = owner) => {
    if (!project) return;
    const token = ++locationRequest.current;
    void projectReveal(root, project, target).catch((reason: unknown) => { if (locationRequest.current === token) fail(String(reason)); });
  };
  const copy = (item: ProjectItem, immediately: boolean) => {
    if (!owner) return;
    const selection = { from: owner, item };
    if (immediately) open({ type: 'paste', clip: selection, to: '' });
    else { setClip(selection); notify(undefined); }
  };
  const paste = () => { if (clip) open({ type: 'paste', clip, to: owner ?? '' }); };
  const closeProps = { close, error, busy: locked, save };
  const taskActions = { today, busy: locked, save, editTask: (next: TaskDialog) => open(next) };
  const configure = () => leave(() => onSettings('synthesis'));
  const openAccess = () => leave(() => onSettings('agents'));
  const create = () => open({ type: 'create' });
  const link = () => open({ type: 'add' });
  const header = current?.details.name ?? pageNames[page];
  const newTask = () => open({ type: 'task', project: current, initialDay: page === TASKS ? visit.agenda.selected : undefined });
  const undo = () => { if (!locked && notice?.undo) void save(notice.undo); };
  const jump = () => open({ type: 'jump' });
  useEffect(() => {
    if (dialog || busy || !ready) return;
    const shortcuts = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || !event.metaKey || event.shiftKey || event.altKey || event.ctrlKey) return;
      if (event.target instanceof Element && event.target.closest('dialog, [aria-modal=true], [role=listbox]')) return;
      const key = event.key.toLowerCase();
      if (key === 'k') jump();
      else if (key === 'f') {
        const input = main.current?.querySelector<HTMLInputElement>('.biz-search input');
        if (input) { input.focus(); input.select(); } else jump();
      } else if (key === 'z' && notice?.undo && !(event.target instanceof Element &&
        event.target.closest('input, textarea, [contenteditable=true]'))) {
        undo();
      } else if (key === 'n') {
        if ((page === TASKS && active.length) || (current && visit.section === 'tasks')) newTask();
        else create();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', shortcuts, true);
    return () => window.removeEventListener('keydown', shortcuts, true);
  });
  const switcher = <WorkspaceSwitch business onChange={() => leave(onLife)} disabled={busy}/>;
  return <div ref={shell} className={leftOpen ? 'biz' : 'biz without-left'} data-testid="business-workspace"
    style={sidebar ? { '--left-sidebar-width': sidebar.value + 'px' } as CSSProperties : undefined} onKeyDown={e => {
    if (e.target instanceof Element && e.target.closest('dialog, [aria-modal=true]')) return;
    if (e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v' && clip &&
      !(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable=true]'))) {
      e.preventDefault(); paste();
    }
    if (e.key === 'Escape' && !dialog && !e.defaultPrevented && owner) {
      e.preventDefault(); goBack();
    }
    e.stopPropagation();
  }} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
    onDrop={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}>
    {leftOpen && <nav className="biz-rail" aria-label="Business">
      {switcher}
      <div className="biz-rail-scroll">
        <button type="button" className="biz-nav biz-quick" onClick={jump} disabled={!ready || busy} aria-keyshortcuts="Meta+k">
          <Symbol name="search"/>Jump to…<kbd>⌘K</kbd>
        </button>
        <button type="button" className="biz-nav" aria-current={page === INDEX ? 'page' : undefined} onClick={() => go(INDEX)}>
          <Symbol name="projects"/>All projects<span>{ready ? active.length : ''}</span>
        </button>
        <button type="button" className="biz-nav" aria-current={page === TASKS ? 'page' : undefined} onClick={() => go(TASKS)} data-testid="business-tasks">
          <Symbol name="tasks"/>My tasks<span>{taskCount || ''}</span>
        </button>
        <button type="button" className="biz-nav" data-testid="global-projects" aria-current={page === GLOBAL ? 'page' : undefined} onClick={() => go(GLOBAL)}>
          <Symbol name="global"/>Global
        </button>
        <button type="button" className="biz-nav" aria-current={page === ARCHIVE ? 'page' : undefined} onClick={() => go(ARCHIVE)}>
          <Symbol name="archive"/>Archive<span>{projects.length - active.length || ''}</span>
        </button>
        {groups.map(([group, entries]) => <section key={group}>
          <h2 title={group}>{group}</h2>
          {entries.map(p => <button key={p.id} type="button" className="biz-nav"
            aria-current={page === p.id ? 'page' : undefined} title={p.details.name} onClick={() => go(p.id)}>
            <ProjectMark project={p}/><span className="biz-line">{p.details.name}</span>
          </button>)}
        </section>)}
      </div>
      <div className="biz-rail-foot">
        <button type="button" className="biz-nav" disabled={busy} onClick={openAccess}><Symbol name="link"/>Agent access</button>
        <div className="biz-utilities">
          <button type="button" className="biz-nav" disabled={busy} onClick={() => leave(() => onSettings('appearance'))}><PreferenceIcon name="settings"/>Settings</button>
          <button type="button" className="biz-nav" disabled={locked || !ready} onClick={link}><Symbol name="addFolder"/>Link project…</button>
        </div>
      </div>
      {sidebar && <SidebarDivider value={sidebar.value} limits={sidebar.limits}
        onPreview={width => shell.current?.style.setProperty('--left-sidebar-width', width + 'px')}
        onCommit={sidebar.onCommit} onNudge={sidebar.onNudge} onReset={sidebar.onReset}/>}
    </nav>}
    <div className="biz-main">
      <div className="biz-toolbar">
        {sidebar && <><LeftSidebarToggle leftOpen={leftOpen} onToggleLeft={sidebar.toggle} testId="business-sidebar-toggle"/>
          <span className="tabbar-sep" aria-hidden="true"/></>}
        {!leftOpen && switcher}
        {owner ? <button type="button" className="biz-back" onClick={goBack} disabled={busy}>
          <Symbol name="back" size={15}/>{pageNames[parent]}</button> : <span>Business</span>}
        <Symbol name="forward" size={12}/><span className="biz-line">{header}</span>
        <div className="biz-buttons">{agentStatus}
          <Tool name="refresh" label="Refresh projects" disabled={busy} onClick={() => void reloadAll()}/>
          {owner && <Tool name="projects" label="All projects" onClick={() => go(INDEX)}/>}
        </div>
      </div>
      {clip && <div className="biz-clipboard"><Symbol name="copy"/><span className="biz-line">{clip.item.name}</span>
        <button className="biz-link" type="button" onClick={paste} disabled={busy}>{owner ? 'Paste here…' : 'Choose destination…'}</button>
        <Tool name="close" label="Clear copied item" onClick={() => setClip(undefined)}/>
      </div>}
      {catalog && error && !dialog && <div role="alert" className="biz-alert">{error}<button type="button" className="biz-link" onClick={() => void reloadAll()}>Refresh</button></div>}
      {notice && <div role="status" className="biz-alert biz-notice">
        <span>{notice.text}</span>
        {notice.undo && <button type="button" className="biz-link" disabled={locked} onClick={undo} title="Undo (⌘Z)" aria-keyshortcuts="Meta+z">Undo</button>}
        <Tool name="close" label="Dismiss" onClick={() => notify(undefined)}/>
      </div>}
      <main className="biz-scroll" aria-label="Business workspace" ref={main} tabIndex={-1}>
        <ErrorBoundary label="Projects" key={page}>
          {!catalog ? <div className="biz-empty biz-problem">
            <ProjectFolder archive={!!error}/>
            {error ? <>
              <h1>Can’t open projects</h1>
              <p role="alert">{error}</p>
              <div className="biz-buttons">
                <button className="biz-btn" type="button" onClick={() => leave(onLife)}>Back to Life</button>
                <button className="biz-btn is-primary" type="button" onClick={() => void reloadAll()}>Refresh</button>
              </div>
            </> : <p role="status">Opening projects…</p>}
          </div> :
          page === TASKS ? <TaskPanel projects={active} {...taskActions} create={create} openProject={p => go(p.id, 'tasks')}
            filter={visit.agenda} updateFilter={patch => setVisit(prev => ({ ...prev, agenda: { ...prev.agenda, ...patch } }))}/> :
          owner ? <ProjectDetail project={current} inventory={noFiles ? emptyInventory : index?.index} issue={index?.error}
            {...taskActions} section={visit.section} onSection={section => setVisit(prev => ({ ...prev, section }))}
            filter={visit.tasks} updateFilter={patch => setVisit(prev => ({ ...prev, tasks: { ...prev.tasks, ...patch } }))}
            onRetry={() => void reloadAll()} open={open} reveal={reveal} copy={copy} access={openAccess}
            forget={id => void save({ type: 'document', project: owner, item: id })}
            unshare={() => void save({ type: 'share', project: owner, enabled: false }, 'Connector access removed.')}/> :
          <ProjectIndex today={today} projects={projects} archive={archive} onOpen={id => go(id)} onAdd={link} onCreate={create} busy={locked}
            view={archive ? visit.archive : visit.projects} onView={next => setVisit(prev => ({ ...prev, [archive ? ARCHIVE : INDEX]: next }))}
            onReveal={(project, source) => reveal({ source }, project)}
            onEdit={p => open({ type: 'edit', project: p })} onPin={p => void save({ type: 'edit', project: p.id, details: { ...p.details, pinned: !p.details.pinned } })}
            onMove={(p, phase) => {
              if (p.details.phase === phase) return;
              void save({ type: 'edit', project: p.id, details: { ...p.details, phase } },
                p.details.name + ' moved to ' + phases[phase] + '.', { type: 'edit', project: p.id, details: p.details });
            }}/>}
        </ErrorBoundary>
      </main>
    </div>
    {dialog?.type === 'jump' && <ProjectJump projects={projects} select={p => go(p.id)}
      selectTask={entry => open({ type: 'task', ...entry })} close={close} destinations={[
      { name: 'All projects', icon: 'projects', run: () => go(INDEX) },
      { name: 'My tasks', icon: 'tasks', run: () => go(TASKS) },
      { name: 'Global', icon: 'global', run: () => go(GLOBAL) },
      { name: 'Archive', icon: 'archive', run: () => go(ARCHIVE) },
      { name: 'New project', icon: 'plus', run: create },
      { name: 'Link project', icon: 'addFolder', run: link },
      ...(active.length || current ? [{ name: 'Add task', icon: 'tasks' as const, run: newTask }] : []),
    ]}/>}
    {dialog?.type === 'task' && <TaskSheet {...closeProps} {...dialog} projects={active} today={today} refresh={reloadAll}
      close={() => dialog.from ? open({ type: 'read', item: dialog.from }) : close()}/>}
    {dialog?.type === 'add' && <LinkProject {...closeProps} project={dialog.project}/>}
    {(dialog?.type === 'edit' || dialog?.type === 'create') && <EditProject {...closeProps} refresh={reloadAll}
      project={dialog.type === 'edit' ? projects.find(p => p.id === dialog.project.id) ?? dialog.project : undefined}
      businesses={[...new Set(projects.map(p => p.details.business).filter(Boolean))]}/>}
    {(dialog?.type === 'share' || dialog?.type === 'remove' || dialog?.type === 'detach' || dialog?.type === 'relink') &&
      <ConfirmChange {...closeProps} mode={dialog.type} project={dialog.project} source={'source' in dialog ? dialog.source : undefined}/>}
    {dialog?.type === 'read' && owner && <ReadDocument {...closeProps} key={dialog.item.id} root={root} project={current} owner={owner}
      task={current ? title => open({ type: 'task', project: current, initialTitle: title, from: dialog.item }) : undefined}
      item={dialog.item} reveal={() => reveal({ item: dialog.item.id })} ask={() => open({ type: 'ask', item: dialog.item })} copy={() => copy(dialog.item, true)}/>}
    {dialog?.type === 'ask' && current && <AskProject root={root} project={current} items={index?.index?.items ?? []} initial={dialog.item}
      assistant={assistant} close={close} configure={configure}/>}
    {dialog?.type === 'paste' && <CopyBundle root={root} projects={projects} clip={dialog.clip} initial={dialog.to} close={close}
      complete={target => {
        setClip(undefined); show(undefined); rescan(n => n + 1);
        notify({ text: 'Copied to ' + (target === GLOBAL ? 'Global' : projects.find(p => p.id === target)?.details.name) + '.' });
      }}/>}
  </div>;
}

export default memo(BusinessWorkspace);
