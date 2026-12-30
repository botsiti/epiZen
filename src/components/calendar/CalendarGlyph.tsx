const paths = {
  timer: 'M8 2h4m-2 0v3m6.3.8 1-1M17 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-7-3v3l2 1',
  previous: 'm12 5-5 5 5 5',
  next: 'm8 5 5 5-5 5',
  calendars: 'M6 2v3m8-3v3M3 8h14M5 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  fit: 'M3 3h14M3 17h14M10 6v8M7.5 8.5 10 6l2.5 2.5M7.5 11.5 10 14l2.5-2.5',
  note: 'M5 2.5h7l4 4v11H5zM12 2.5v4h4M8 10h5M8 13.5h4',
  play: 'm7 4 8 6-8 6Z',
  pause: 'M6 4h2v12H6zM12 4h2v12h-2z',
  stop: 'M5 5h10v10H5Z',
  plus: 'M10 4v12M4 10h12',
  close: 'M5 5l10 10M15 5 5 15',
};

export function CalendarGlyph({ name }: { name: keyof typeof paths }) {
  return <svg className="cal-glyph" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} fill={name === 'stop' || name === 'pause' || name === 'play' ? 'currentColor' : 'none'} />
  </svg>;
}
