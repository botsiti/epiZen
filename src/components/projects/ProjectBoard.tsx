import { useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { phases, type Project, type ProjectPhase } from '../../lib/projects';
import { Select } from '../Select';
import { PhaseMark, Symbol } from './Symbol';
import { Tool } from './ProjectUI';
import { stageOptions, stages, type MoveProject } from './projectViews';
import './projectBoard.css';

export function ProjectStatus({ project, busy, onMove }: {
  project: Project; busy: boolean; onMove: MoveProject;
}) {
  const { phase, name } = project.details;
  return <div className="biz-phase">
    <PhaseMark phase={phase}/>
    <Select value={phase} compact className="biz-phase-picker" align="end" disabled={busy}
      aria-label={'Status for ' + name} options={phase === 'archived' ? [...stageOptions, { value: phase, label: phases.archived }] : stageOptions}
      onChange={value => onMove(project, value)}/>
  </div>;
}

export function SharedBrief() {
  return <span className="biz-shared" role="img" aria-label="Brief shared" title="The connector can read this brief and its status">
    <Symbol name="link" size={14}/>
  </span>;
}

export function TaskCount({ project }: { project: Project }) {
  if (!project.tasks?.length) return null;
  const total = project.tasks.length;
  const done = project.tasks.filter(task => task.done).length;
  return <span className="biz-count" title={done + ' of ' + total + ' tasks completed'}>
    <Symbol name="tasks" size={14}/>{done}/{total}
  </span>;
}

/** The drag holds an in-memory reference to this board only. Projects, paths
 * and descriptions never travel in the operating system drag payload. */
export function ProjectBoard({ projects, busy, onOpen, onMove }: {
  projects: Project[]; busy: boolean; onOpen: (project: string) => void; onMove: MoveProject;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const dragged = useRef<Project | null>(null);
  const moving = useRef<{ id: string; phase: ProjectPhase } | undefined>(undefined);
  const [hover, setHover] = useState<ProjectPhase>();
  const [arrows, showArrows] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const node = viewport.current!;
    const sync = () => {
      const left = node.scrollLeft > 1, right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      showArrows(old => old.left === left && old.right === right ? old : { left, right });
    };
    sync();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : undefined;
    observer?.observe(node);
    node.addEventListener('scroll', sync);
    return () => { observer?.disconnect(); node.removeEventListener('scroll', sync); };
  }, []);
  const move: MoveProject = (project, phase) => {
    if (busy || phase === project.details.phase) return;
    moving.current = { id: project.id, phase };
    onMove(project, phase);
  };
  useLayoutEffect(() => {
    if (busy || !moving.current) return;
    const { id, phase } = moving.current;
    moving.current = undefined;
    const card = Array.from(viewport.current!.querySelectorAll<HTMLElement>('.biz-board-card'))
      .find(node => node.dataset.project === id && node.closest<HTMLElement>('[data-stage]')?.dataset.stage === phase);
    if (!card) return;
    card.querySelector('button')?.focus({ preventScroll: true });
    card.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [projects, busy]);
  const clear = () => { dragged.current = null; setHover(undefined); };
  const dragOver = (event: DragEvent, phase: ProjectPhase) => {
    if (!dragged.current || busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setHover(dragged.current.details.phase !== phase ? phase : undefined);
    const el = viewport.current!;
    const bounds = el.getBoundingClientRect();
    if (event.clientX > bounds.right - 42) el.scrollLeft += 32;
    else if (event.clientX < bounds.left + 42) el.scrollLeft -= 32;
  };
  const scroll = (direction: number) => {
    const node = viewport.current!;
    const step = node.children[1]!.getBoundingClientRect().left - node.children[0]!.getBoundingClientRect().left;
    node.scrollLeft += Math.max(1, Math.floor(node.clientWidth / step)) * step * direction;
  };
  return <div className="biz-board">
    {(arrows.right || arrows.left) && <div className="biz-board-tools">
      <Tool name="back" label="Previous statuses" disabled={!arrows.left} onClick={() => scroll(-1)}/>
      <Tool name="forward" label="Next statuses" disabled={!arrows.right} onClick={() => scroll(1)}/>
    </div>}
    <div className="biz-board-scroll" ref={viewport} role="region" aria-label="Projects by status"
      onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setHover(undefined); }}>
      {stages.map(phase => {
        const entries = projects.filter(project => project.details.phase === phase);
        return <section key={phase} className="biz-lane" aria-label={phases[phase]} data-stage={phase} data-over={phase === hover}
          onDragOver={event => dragOver(event, phase)}
          onDrop={event => {
            const item = dragged.current;
            if (!item) return;
            event.preventDefault();
            clear();
            if (projects.includes(item)) move(item, phase);
          }}>
          <h2><PhaseMark phase={phase}/>{phases[phase]} <span>{entries.length}</span></h2>
          {entries.map(project => <article key={project.id} data-testid="project-card" data-project={project.id} className="biz-board-card" draggable={!busy}
            onDragEnd={clear} onDragStart={e => {
              if (busy) { e.preventDefault(); return; }
              dragged.current = project;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-epizen-project', 'move');
            }}>
            <button type="button" className="biz-board-open" aria-label={'Open ' + project.details.name} onClick={() => onOpen(project.id)}>
              <span><Symbol name={project.details.category}/>{project.shared && <SharedBrief/>}{project.details.pinned && <Symbol name="pin" size={14}/>}</span>
              <strong>{project.details.name}</strong>
              {project.details.business && <small>{project.details.business}</small>}
              {project.details.next && <span className="biz-board-action">{project.details.next}</span>}
            </button>
            <div className="biz-board-bottom">
              <ProjectStatus project={project} busy={busy} onMove={move}/>
              <TaskCount project={project}/>
            </div>
          </article>)}
          {!entries.length && <div className="biz-lane-empty">{hover === phase ? 'Drop here' : 'No projects'}</div>}
        </section>;
      })}
    </div>
  </div>;
}
