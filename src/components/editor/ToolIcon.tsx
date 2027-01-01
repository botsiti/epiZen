import './toolIcon.css';
import type { ToolId } from '../../lib/toolbar';

const paths = {
  undo: 'M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12h-2',
  redo: 'M16 5l5 5-5 5m5-5H10a6 6 0 0 0 0 12h2',
  bold: 'M7 4h6a4 4 0 1 1 0 8H7zm0 8h7a4 4 0 1 1 0 8H7z',
  italic: 'M10 4h9M5 20h9M15 4 9 20',
  underline: 'M6 4v7a6 6 0 1 0 12 0V4M4 21h16',
  strike: 'M17.5 6.5C16 2 6 3 6 7.5c0 2 1.4 3.1 4.4 4.1M17 15c2 6-9 7-11 2M3 12h18',
  highlight: 'm13 16 8-8-5-5-8 8-1 4 2 2 4-1ZM8 11l5 5M7 15l-4 4h4l2-2',
  ink: 'm3 17 6-13 6 13M5 13h8M3 21h12m1-11 3 3 3-3',
  link: 'M9 15l6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  bullet: 'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
  task: 'm3 6 2 2 4-4M13 6h8M3 14h6v6H3zM13 17h8',
  quote: 'M9 6H3v7h6v-2c0 4-1 6-5 8M21 6h-6v7h6v-2c0 4-1 6-5 8',
  clear: 'm3 13 10-10 8 8-10 10H8l-5-5zM7 9l8 8m-4 4h10',
};
const labels = { superscript: 'x²', math: '∑', h1: 'H1', h2: 'H2', h3: 'H3' };

export function ToolIcon({ id }: { id: ToolId }) {
  if (id === 'highlights') return <>
    <svg className="tool-palette-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="8" cy="8" r="3.5" /><circle cx="17" cy="8" r="3.5" /><circle cx="8" cy="17" r="3.5" /><circle cx="17" cy="17" r="3.5" />
    </svg>
    <svg className="tool-down" viewBox="0 0 16 16" width="15" height="15" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
  </>;
  if (id in labels) return <span aria-hidden="true">{labels[id as keyof typeof labels]}</span>;
  return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
    strokeWidth={id === 'bold' ? 3.2 : 1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[id as keyof typeof paths]} />
  </svg>;
}
