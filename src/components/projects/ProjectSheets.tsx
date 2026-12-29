import { useId, useLayoutEffect, useState } from 'react';
import { flushBeforeClose, trackSave } from '../../lib/saving';
import { projectTransfer } from '../../lib/api';
import { categories, fileSize, GLOBAL, phases, type Project, type ProjectChange, type ProjectDestination, type ProjectDetails, type ProjectItem, type ProjectPlan, type ProjectSource } from '../../lib/projects';
import { Select } from '../Select';
import { ProjectGlyph, Symbol } from './Symbol';
import { Sheet } from './ProjectUI';

export type Mutate = (change: ProjectChange, success?: string) => Promise<boolean>;
export type ClipboardItem = { from: string; item: ProjectItem };
interface SheetProps { close: () => void; busy: boolean; error?: string; save: Mutate }
interface ProjectProps extends SheetProps { project: Project }

export function EditProject({ close, busy, error, save, project, businesses }: ProjectProps & { businesses: string[] }) {
  const [values, set] = useState(project.details);
  const [warning, setWarning] = useState('');
  const dirty = Object.entries(values).some(([field, value]) => project.details[field as keyof ProjectDetails] !== value);
  useLayoutEffect(() => {
    if (!dirty) return;
    return flushBeforeClose(() => {
      setWarning('Save your project edits or choose Cancel before closing.');
      return Promise.reject(new Error('Pending project edits'));
    }, 'preferences');
  }, [dirty]);
  const patch = (change: Partial<ProjectDetails>) => set(prev => ({ ...prev, ...change }));
  const submit = () => { if (!busy && values.name.trim()) void save({ type: 'edit', project: project.id, details: values }); };
  const names = useId();
  return <Sheet title="Edit project" onClose={close} error={error || warning} busy={busy} footer={<>
    <button className="biz-btn" type="button" onClick={close} disabled={busy}>Cancel</button>
    <button type="button" className="biz-btn is-primary" onClick={submit} disabled={busy || !values.name.trim()}>{busy ? 'Saving…' : 'Save changes'}</button>
  </>}>
    <form className="biz-fields" inert={busy} onSubmit={e => { e.preventDefault(); submit(); }} onKeyDown={e => {
      if (e.key === 'Enter' && e.metaKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
    }}>
      <label>Project name<input type="text" data-initial-focus="" value={values.name} onChange={e => patch({ name: e.target.value })} maxLength={256} required/></label>
      <label>Business<input type="text" list={names} value={values.business} placeholder="Group related projects" onChange={e => patch({ business: e.target.value })} maxLength={100}/></label>
      <datalist id={names}>{businesses.map(group => <option value={group} key={group}/>)}</datalist>
      <div className="biz-fields-row">
        <div>Type<Select aria-label="Project type" value={values.category} options={Object.entries(categories).map(([value, label]) => ({ value, label }))}
          onChange={category => patch({ category: category as ProjectDetails['category'] })}/></div>
        <div>Status<Select aria-label="Project status" value={values.phase} options={Object.entries(phases).map(([value, label]) => ({ value, label }))}
          onChange={phase => patch({ phase: phase as ProjectDetails['phase'] })}/></div>
      </div>
      <label>Brief<textarea rows={4} maxLength={3000} placeholder="What are you building, and for whom?" value={values.brief} onChange={e => patch({ brief: e.target.value })}/></label>
      <label>Next action<input type="text" value={values.next} placeholder="What needs to happen next?" maxLength={500} onChange={e => patch({ next: e.target.value })}/></label>
      <label className="biz-check"><input type="checkbox" checked={values.pinned} onChange={e => patch({ pinned: e.target.checked })}/>Keep at the top</label>
      {project.shared && <p className="biz-caption">Your connector can read changes to the brief, business, status and next action.</p>}
    </form>
  </Sheet>;
}

export function LinkProject({ close, busy, error, save, project }: SheetProps & { project?: Project }) {
  const actionId = useId();
  return <Sheet title={project ? 'Link a source' : 'Link a project'} onClose={close} error={error} busy={busy}>
    <p>{project ? 'Keep supporting files or a second folder with ' + project.details.name + '.' : 'Select one or more items in Finder. Each location becomes a separate project.'}</p>
    <div className="biz-choices">
      {([true, false] as const).map(folders =>
        <button type="button" key={String(folders)} disabled={busy} data-testid={folders ? 'link-folders' : 'link-files'}
          aria-labelledby={actionId + 'label' + folders} aria-describedby={actionId + 'hint' + folders}
          onClick={() => void save({ type: 'link', project: project?.id, folders })}>
          <span className="biz-choice-icon"><Symbol name={folders ? 'folder' : 'file'} size={23}/></span>
          <span><strong id={actionId + 'label' + folders}>{folders ? 'Choose folders…' : 'Choose files…'}</strong>
            <small id={actionId + 'hint' + folders}>{folders ? 'Code, a studio folder, a skill or a plugin' : 'A brief, a transcript or a media file'}</small></span>
          <Symbol name="forward" size={14}/>
        </button>)}
    </div>
    <p className="biz-caption">Files stay in place. Epizen skips dependencies and worktrees. Only text documents can be previewed. Sharing starts off.</p>
  </Sheet>;
}

export function ConfirmChange({ mode, source, project, save, busy, close, error }: ProjectProps & {
  mode: 'remove' | 'detach' | 'share' | 'relink'; source?: ProjectSource;
}) {
  const sharing = mode === 'share';
  const unlinking = mode === 'remove' || mode === 'detach';
  const title = sharing ? 'Share this brief with the connector?' : mode === 'remove' ? 'Unlink project?' : mode === 'detach' ? 'Unlink source?' : 'Relink this location?';
  const submit = () => {
    if (sharing) return save({ type: 'share', project: project.id, enabled: true }, 'Brief shared with the connector.');
    if (mode === 'remove') return save({ type: 'remove', project: project.id }, 'Project unlinked. Files stayed in place.');
    if (source && mode === 'detach') return save({ type: 'detach', project: project.id, source: source.id }, 'Source unlinked.');
    if (source) return save({ type: 'relink', project: project.id, source: source.id, folders: source.folder });
  };
  return <Sheet title={title} onClose={close} busy={busy} error={error} footer={<>
    <button type="button" className="biz-btn" data-initial-focus="" disabled={busy} onClick={close}>Cancel</button>
    <button type="button" className="biz-btn is-primary" disabled={busy} onClick={() => void submit()}>
      {sharing ? 'Share brief' : unlinking ? 'Unlink' : 'Choose location…'}
    </button>
  </>}>
    <div className="biz-ident"><ProjectGlyph category={project.details.category}/><strong>{source?.name ?? project.details.name}</strong></div>
    <p>{sharing ? 'Connected agents with vault access can request this project’s name, type, business, status, brief and next action, including future edits. They may send these to their AI provider.' :
      mode === 'remove' ? 'This removes the project brief, its links and sharing permissions from Epizen. The original files stay on disk. Archive the project instead to keep the brief.' :
      mode === 'detach' ? 'Epizen will forget the link and revoke access to its documents. The files stay on disk.' :
      'Choose a replacement in Finder. Relinking clears all connector sharing for this project. The existing files stay in place.'}</p>
    {sharing && <p className="biz-caption">No file contents are included. Review individual documents separately. You can stop future access at any time.</p>}
  </Sheet>;
}

const destinations = [
  { value: 'agents', label: 'Agents · .agents/skills' },
  { value: 'claude', label: 'Claude · .claude/skills' },
  { value: 'codex', label: 'Codex · .codex/skills' },
] as const;
export function CopyBundle({ root, projects, clip, initial, close, complete }: {
  root: string; projects: Project[]; clip: ClipboardItem; initial: string; close: () => void; complete: (target: string) => void;
}) {
  const { from, item } = clip;
  const plugin = item.kind === 'plugin';
  const choices = projects.filter(p => p.sources[0]?.folder).map(p => ({ value: p.id, label: p.details.name }));
  if (!plugin) choices.push({ value: GLOBAL, label: 'Global · this Mac' });
  const [to, setTo] = useState(choices.find(c => c.value === initial)?.value ?? choices.find(c => c.value !== from)?.value ?? choices[0]?.value ?? '');
  const [destination, setDestination] = useState<ProjectDestination>(plugin ? 'plugins' : 'agents');
  const [plan, setPlan] = useState<ProjectPlan>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!to || busy) return;
    setBusy(true);
    fail('');
    try {
      const request = projectTransfer(root, { from, item: item.id, to, destination, review: plan?.review });
      if (plan) void trackSave(request.then(() => undefined), 'preferences');
      const result = await request;
      if (result.copied) complete(to);
      else setPlan(result);
    } catch (reason) { fail(String(reason)); setPlan(undefined); }
    finally { setBusy(false); }
  };
  return <Sheet title={plan ? 'Review copy' : plugin ? 'Copy plugin' : 'Copy skill'} onClose={close} busy={busy} error={error}
    footer={<><button type="button" className="biz-btn" onClick={() => plan ? setPlan(undefined) : close()} disabled={busy}>{plan ? 'Back' : 'Cancel'}</button>
      <button type="button" className="biz-btn is-primary" onClick={() => void run()} disabled={!to || busy}>{busy ? 'Working…' : plan ? 'Confirm copy' : 'Review copy'}</button></>}>
    <div className="biz-ident"><Symbol name={plugin ? 'plugin' : 'skill'} size={21}/><strong>{item.name}</strong></div>
    <p className="biz-caption">{from === GLOBAL ? 'Global' : projects.find(p => p.id === from)?.details.name} · {item.relative}</p>
    {!plan ? <div className="biz-fields">
      <div>Destination<Select aria-label="Destination" value={to} options={choices} onChange={setTo} disabled={busy}/></div>
      {!plugin && <div>Install location<Select aria-label="Skill location" value={destination} options={destinations}
        onChange={value => setDestination(value)} disabled={busy}/></div>}
      {!to && <p>Link a folder before copying a plugin.</p>}
    </div> : <>
      <p className="biz-path">{plan.destination}</p>
      <p>{plan.files.length} {plan.files.length === 1 ? 'file' : 'files'} · {fileSize(plan.bytes)} · {plan.executables} {plan.executables === 1 ? 'executable' : 'executables'}</p>
      <div className="biz-file-list">{plan.files.map(path => <code key={path}>{path}</code>)}</div>
    </>}
    <p className="biz-caption">{plugin ? 'This adds a local plugin folder. Epizen won’t install, activate or run it.' :
      'Agents can discover and run skills here. Only copy skills you trust.'} Existing files are never replaced.</p>
  </Sheet>;
}
