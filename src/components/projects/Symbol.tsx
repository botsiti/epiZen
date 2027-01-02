import type { ProjectCategory, ProjectPhase } from '../../lib/projects';

const tint = { fill: 'currentColor', fillOpacity: 0.13 };
const shapes = {
  board: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16m6-16v16M5.5 8h1m5 0h1m5 0h1"/></>,
  tasks: <><path d="m3 6 1.8 1.8L8.7 4M12 6h9M3 13l1.8 1.8L8.7 11M12 13h9M4.5 20h.6M12 20h9"/></>,
  up: <path d="m6 15 6-6 6 6" strokeWidth="2"/>,
  down: <path d="m6 9 6 6 6-6" strokeWidth="2"/>,
  addFolder: <><path d="M2.5 8V6.5A2.5 2.5 0 0 1 5 4h4l3 3h7a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="M12 10v7m-3.5-3.5h7"/></>,
  projects: <><rect x="3" y="3" width="7" height="7" rx="2" {...tint}/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2" {...tint}/></>,
  general: <><path d="m3 8 9-5 9 5-9 5z" {...tint}/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></>,
  software: <><path d="m7.5 7-5 5 5 5M16.5 7l5 5-5 5M14 4l-4 16" strokeWidth="2"/></>,
  studio: <><rect x="2.5" y="4" width="19" height="16" rx="3.5" {...tint}/><path d="m10 8.5 5.5 3.5-5.5 3.5Z" fill="currentColor" strokeWidth="1.25"/></>,
  folder: <path d="M2.5 7.5V6A2.5 2.5 0 0 1 5 3.5h4L12 7h7A2.5 2.5 0 0 1 21.5 9.5V17a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17ZM3 10h18" {...tint}/>,
  file: <><path d="M6 3a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-11L14 3Z"/><path d="M13.5 3.5v5.3H19M8.5 13h7m-7 4h4"/></>,
  instruction: <><path d="M5 5h14m-14 7h14m-14 7h14"/><path d="M9 3v4m6 3v4m-5 3v4" strokeWidth="3.5"/></>,
  skill: <><path d="M13 2.5C12 9 10 11 3 12c7 1 9 3 10 9.5C14 15 16 13 22 12c-6-1-8-3-9-9.5Z" {...tint}/><path d="M5 3v4M3 5h4"/></>,
  plugin: <path d="M4 5.5h5a3 3 0 1 1 6 0h4.5V10a3 3 0 1 0 0 6v4H14a3 3 0 1 0-6 0H4Z" {...tint}/>,
  global: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  archive: <><rect x="2.5" y="4" width="19" height="5" rx="1.5" {...tint}/><path d="M4.5 9v9a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V9m-10 4h5"/></>,
  pin: <g transform="rotate(39 12 12)"><path d="M7.5 3.5h9M9 4v5c0 2-3.5 2.6-3.5 5h13c0-2.4-3.5-3-3.5-5V4" {...tint}/><path d="M12 14v7"/></g>,
  search: <><circle cx="10.5" cy="10.5" r="6.8"/><path d="m15.6 15.6 5 5" strokeWidth="2.2"/></>,
  plus: <path d="M12 4v16M4 12h16" strokeWidth="2"/>,
  refresh: <path d="M20 9a8.5 8.5 0 1 0 .1 6M20 3.5V9h-5.5"/>,
  close: <path d="m6 6 12 12M6 18 18 6" strokeWidth="2"/>,
  check: <path d="m4 12 5 5 11-11" strokeWidth="2"/>,
  back: <path d="m15.5 5-7 7 7 7" strokeWidth="2"/>,
  forward: <path d="m9 5 7 7-7 7" strokeWidth="2"/>,
  reveal: <path d="M11 5h8v8m0-8L5 19" strokeWidth="2"/>,
  copy: <><rect x="8" y="8" width="12.5" height="13" rx="2.6"/><path d="M5 16H4a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v.2"/></>,
  link: <><path d="m14 7 2-2a4 4 0 1 1 5 6l-4 4a4 4 0 0 1-6-.2M10 17l-2 2a4 4 0 1 1-5-6l4-4a4 4 0 0 1 6 .2"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2.5" {...tint}/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></>,
  edit: <path d="m4 16 12.5-12.5a1.7 1.7 0 0 1 2.4 0l1.6 1.6a1.7 1.7 0 0 1 0 2.4L8 20l-5 1zm10-10 4 4"/>,
  ask: <><path d="M7 18.5H6a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6l-5 3Z" {...tint}/><path d="M8 9h8m-8 4h5"/></>,
  list: <path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11"/>,
  more: <path d="M5 12h.01m7 0h.01m7 0h.01" strokeWidth="3.5"/>,
};
export type SymbolName = keyof typeof shapes;
export function Symbol({ name, size = 17 }: { name: SymbolName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}

export function PhaseMark({ phase }: { phase: ProjectPhase }) {
  return <svg width="15" height="15" className={'biz-phase-mark is-' + phase} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
    <circle cx="8" cy="8" r="6" strokeDasharray={phase === 'planning' ? '1.2 2.2' : undefined}/>
    {phase === 'active' && <path d="M8 4a4 4 0 0 1 0 8Z" stroke="none" fill="currentColor"/>}
    {phase === 'done' && <path d="m5 8 2 2 4-4"/>}
    {phase === 'paused' && <path d="M6.5 6v4m3-4v4"/>}
    {phase === 'waiting' && <path d="M8 4.7V8l2.4 1.5"/>}
    {phase === 'archived' && <path d="M5.5 8h5"/>}
  </svg>;
}

export function ProjectGlyph({ category }: { category: ProjectCategory }) {
  return <span className="biz-project-glyph"><Symbol name={category} size={19}/></span>;
}
