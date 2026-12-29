import type { MediaKind } from '../../lib/library';

// Filled silhouettes stay distinct at the 12–16 px sizes used over cover art.
const KINDS: Record<MediaKind, string> = {
  album: 'M6 3.2a.9.9 0 0 1 .73-.88l6.16-1.18a.75.75 0 0 1 .9.74v9.32c0 1.53-1.25 2.45-2.85 2.45-1.1 0-1.9-.59-1.9-1.65 0-1.13.93-1.82 2.08-2.05l1.37-.27V4.14l-5.2 1.02v7.12c0 1.59-1.26 2.55-2.91 2.55-1.14 0-1.94-.61-1.94-1.66 0-1.15.93-1.86 2.13-2.08L6 10.83Z',
  film: 'M1 5.2A2.2 2.2 0 0 1 3.2 3h5.15a2.2 2.2 0 0 1 2.2 2.2v5.6A2.2 2.2 0 0 1 8.35 13H3.2A2.2 2.2 0 0 1 1 10.8ZM11.5 6l2.54-1.86a.66.66 0 0 1 1.05.54v6.64a.66.66 0 0 1-1.05.54L11.5 10Z',
  book: 'M7.4 3.5C5.7 2.34 3.6 2 1.5 2.6a.7.7 0 0 0-.5.67v9.17c0 .41.37.69.75.59 1.93-.47 3.8-.2 5.65.92ZM8.6 3.5c1.7-1.16 3.8-1.5 5.9-.9a.7.7 0 0 1 .5.67v9.17c0 .41-.37.69-.75.59-1.93-.47-3.8-.2-5.65.92Z',
  video: 'M4 3.2c0-1.05.8-1.48 1.68-.96l8.02 4.8a1.08 1.08 0 0 1 0 1.92l-8.02 4.8C4.8 14.28 4 13.85 4 12.8Z',
  podcast: 'M5.5 3.6a2.5 2.5 0 0 1 5 0v3.7a2.5 2.5 0 0 1-5 0ZM2.85 7a.63.63 0 1 1 1.26 0 3.89 3.89 0 0 0 7.78 0 .63.63 0 1 1 1.26 0 5.15 5.15 0 0 1-4.5 5.11v1.45h1.71a.63.63 0 0 1 0 1.26H5.64a.63.63 0 0 1 0-1.26h1.71v-1.45A5.15 5.15 0 0 1 2.85 7Z',
};

export function KindMark({ kind }: { kind: MediaKind }) {
  return (
    <svg className="kind-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path d={KINDS[kind]} fill="currentColor" stroke="none" />
    </svg>
  );
}

const TOOLS = {
  back: 'm10 3-5 5 5 5',
  forward: 'm6 3 5 5-5 5',
  star: 'm8 1.7 2 4.1 4.5.66-3.25 3.18.77 4.48L8 12l-4.02 2.12.77-4.48L1.5 6.46 6 5.8Z',
  calendar: 'M4.25 3h7.5a2.25 2.25 0 0 1 2.25 2.25v6.5A2.25 2.25 0 0 1 11.75 14h-7.5A2.25 2.25 0 0 1 2 11.75v-6.5A2.25 2.25 0 0 1 4.25 3ZM2 6.25h12M5 1.75v2.5m6-2.5v2.5M5 9h.25M8 9h.25M5 11.5h.25',
  covers: 'M2 2h4.5v4.5H2zm7.5 0H14v4.5H9.5zM2 9.5h4.5V14H2zm7.5 0H14V14H9.5z',
  list: 'M2.75 3.75h1.5M6.75 3.75h6.5M2.75 8h1.5M6.75 8h6.5M2.75 12.25h1.5M6.75 12.25h6.5',
  choose: 'M5.5 6.25 8 3.75l2.5 2.5M5.5 9.75 8 12.25l2.5-2.5',
  sort: 'M5 3v10M2.75 10.75 5 13l2.25-2.25M11 13V3M8.75 5.25 11 3l2.25 2.25',
  filter: 'M2.75 4.5h10.5M4.75 8h6.5M6.75 11.5h2.5',
  columns: 'M2.75 3.25h10.5v9.5H2.75zM6.25 3.25v9.5M9.75 3.25v9.5',
  search: 'M7 2.75a4.25 4.25 0 1 0 0 8.5 4.25 4.25 0 0 0 0-8.5ZM10.25 10.25l3 3',
  check: 'M3.75 8.25 6.75 11.25 12.25 4.75',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  arrow: 'M3 8h9.5M9 4.5 12.5 8 9 11.5',
  down: 'M8 3v10M4.5 9.5 8 13l3.5-3.5',
  up: 'M8 13V3M4.5 6.5 8 3l3.5 3.5',
  plus: 'M8 3.5v9M3.5 8h9',
};

/** Rounded line symbols for controls. */
export function ToolMark({ name }: { name: keyof typeof TOOLS }) {
  return (
    <svg className="kind-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path d={TOOLS[name]} />
    </svg>
  );
}
