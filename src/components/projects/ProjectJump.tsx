import { useId, useLayoutEffect, useRef, useState } from 'react';
import { phases, projectMatches, type Project } from '../../lib/projects';
import type { TaskEntry } from '../../lib/projectTasks';
import { Sheet } from './ProjectUI';
import { Symbol, type SymbolName } from './Symbol';

export interface Destination {
  name: string;
  detail?: string;
  icon: SymbolName;
  run: () => void;
}

export function ProjectJump({ projects, destinations, select, selectTask, close }: {
  projects: Project[];
  destinations: Destination[];
  select: (project: Project) => void;
  selectTask: (entry: TaskEntry) => void;
  close: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const filter = query.normalize('NFC').trim().toLowerCase();
  const matches = projects.filter(project => projectMatches(project, query));
  const results: Destination[] = matches.map(project => ({
    name: project.details.name,
    detail: [project.details.business, phases[project.details.phase]].filter(Boolean).join(' · '),
    icon: project.details.category,
    run: () => select(project),
  }));
  // Only metadata already in the catalog participates. A search must never
  // start scanning hundreds of project directories or the Global library.
  const tasks: Destination[] = [];
  let taskCount = 0;
  if (filter) {
    const words = filter.split(/\s+/);
    for (const project of projects) {
      if (project.details.phase === 'archived') continue;
      for (const task of project.tasks ?? []) {
        if (task.done) continue;
        const title = task.title.normalize('NFC').toLowerCase();
        if (!words.every(word => title.includes(word))) continue;
        if (++taskCount > 40) continue;
        tasks.push({
          name: task.title, detail: project.details.name, icon: 'tasks', run: () => selectTask({ project, task }),
        });
      }
    }
  }
  const actions = destinations.filter(entry => entry.name.toLowerCase().includes(filter));
  const options = filter ? [...results, ...actions, ...tasks] : [...actions, ...results];
  const index = Math.min(active, Math.max(0, options.length - 1));
  useLayoutEffect(() => {
    list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
  }, [index, query]);
  return <Sheet title="Jump to" onClose={close}>
    <div className="biz-jump">
      <input type="search" data-initial-focus="" role="combobox" aria-label="Find a project, task or command"
        aria-autocomplete="list" aria-expanded="true" aria-controls={id} autoComplete="off"
        aria-activedescendant={options.length ? id + '-' + index : undefined}
        value={query} placeholder="Find a project, task or command" onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !options.length) return;
          if (event.key === 'Enter') { event.preventDefault(); options[index]!.run(); }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length);
          }
        }}/>
      <div className="biz-jump-list" id={id} role="listbox" aria-label="Projects and commands" ref={list}>
        {options.map((entry, i) => <button key={i} id={id + '-' + i} type="button" role="option" tabIndex={-1}
          aria-selected={index === i} onMouseDown={e => e.preventDefault()} onClick={entry.run}>
          <Symbol name={entry.icon}/><span className="biz-line">{entry.name}</span>
          {entry.detail && <small className="biz-line">{entry.detail}</small>}
        </button>)}
      </div>
      {!options.length && <p className="biz-caption" role="status">No matching projects, tasks or commands.</p>}
      {taskCount > tasks.length && <p className="biz-caption" role="status">Showing {tasks.length} of {taskCount} tasks. Type more to narrow the results.</p>}
    </div>
  </Sheet>;
}
