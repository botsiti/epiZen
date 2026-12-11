import type { ReactNode } from 'react';
import type { PluginId } from '../lib/pluginCatalog';

// Single-colour symbols keep their silhouettes in both the sidebar and the smaller settings rows.
const tint = { fill: 'currentColor', fillOpacity: 0.16 };
const symbols = {
  search: <><circle cx="10.5" cy="10.5" r="6.5" {...tint} /><path d="m15.5 15.5 5 5" /></>,
  calendar: <>
    <rect x="3" y="4.5" width="18" height="16" rx="3" {...tint} />
    <path d="M7.5 3v4m9-4v4M3 9.5h18" />
    <rect x="6.5" y="13" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
    <path d="M14 13.5h3m-3 3h2" />
  </>,
  library: <>
    <rect x="2.75" y="4" width="4.75" height="16" rx="1" {...tint} />
    <path d="M3.5 8h3m-3 9h3" />
    <rect x="8.25" y="6" width="4" height="14" rx="1" />
    <path d="m13.2 5.6 4.1-1.1 4 14.5-4.1 1.1z" {...tint} />
    <path d="m14.5 9.6 3.8-1" />
  </>,
  quests: <>
    <path d="M5 21V4m0 1c4.5-4.3 9.2 2.6 15-1l-3 5.5 3 4.6c-5.5 3.7-10.3-3-15 .8z" {...tint} />
    <path d="m10.5 9 1.4 1.5 2.9-3" />
  </>,
  habits: <>
    <path d="M12 20v-6.2M12 16c-6.3.5-8.8-3.8-8.2-7.6 5.1-.2 8.1 2.7 8.2 7.6Z" {...tint} />
    <path d="M12 13.7c-.7-6 2.9-9.5 8.4-10 .4 5.9-2.6 9.7-8.4 10Z" {...tint} />
    <path d="m12 14 4.8-6.1M8.3 20.5h7.4" />
  </>,
  statistics: <>
    <rect x="3.1" y="13" width="4.2" height="7.2" rx="1" {...tint} />
    <rect x="9.9" y="8" width="4.2" height="12.2" rx="1" {...tint} />
    <rect x="16.7" y="3.5" width="4.2" height="16.7" rx="1" fill="currentColor" fillOpacity=".42" />
  </>,
  graph: <>
    <path d="m8.3 8.1 7.9 2.5m-8.8-.8 3 7m2.8.5 3.8-4.1" />
    <circle cx="6" cy="7" r="3" {...tint} /><circle cx="18.4" cy="11.4" r="2.6" />
    <circle cx="11.4" cy="19" r="2.6" fill="currentColor" fillOpacity=".4" />
  </>,
  periodic: <>
    <path d="M4 8V5a2 2 0 0 1 2-2h10m-9 7V7a2 2 0 0 1 2-2h9" />
    <rect x="4" y="8" width="16" height="13" rx="2" {...tint} />
    <path d="M8 12h8m-8 4h5" />
  </>,
  checkins: <>
    <path d="M3 15V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" {...tint} />
    <path d="M5.5 13h3.3l2-5.1 2.3 8.1 2.2-4.5h3.2" />
  </>,
  timer: <>
    <circle cx="12" cy="13.6" r="7.6" {...tint} />
    <path d="M10 2.8h4m-2 0v3m5.6 2.3 1.8-2.2M12 13.6l3.1-3.9" />
    <circle cx="12" cy="13.6" r="1" fill="currentColor" />
  </>,
  editingToolbar: <>
    <path d="m6.2 12.5 9.6-9.6a1.3 1.3 0 0 1 1.9 0l2.5 2.5a1.3 1.3 0 0 1 0 1.9l-9.6 9.6-5.6 1.4z" {...tint} />
    <path d="m13.9 4.9 4.3 4.3M4 21h16" />
  </>,
  home: <>
    <path d="m2.8 10.8 8-7.1a1.7 1.7 0 0 1 2.4 0l8 7.1M5 9.3v10.2a1 1 0 0 0 1 1h4.3v-6.6h3.4v6.6H18a1 1 0 0 0 1-1V9.3" {...tint} />
  </>,
  bases: <>
    <rect x="3" y="4" width="18" height="16" rx="2.3" {...tint} />
    <path d="M3 9h18M3 14.5h18M9 9v11" />
  </>,
  spike: <>
    <rect x="3.4" y="6.6" width="17.2" height="13.4" rx="5.2" {...tint} />
    <path d="M12 6.6V3h2.6M8.5 11.3v2.1m7-2.1v2.1m-6 2.9c1.6 1 3.4 1 5 0" />
  </>,
  cbt: <>
    <path d="M3 6a2 2 0 0 1 2-2h11.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-1.7z" {...tint} />
    <path d="M7 8h7m-7 3h4m10.2-2v7.2a2 2 0 0 1-2 2H18V21l-4.1-2.8h-2.3" />
  </>,
  language: <>
    <rect x="2.8" y="3.4" width="11.2" height="11" rx="2.3" {...tint} />
    <path d="M5.5 7h5.8M8.4 5.5V7m-2.1 4.7c1.7-1 3-2.6 3.5-4.7M7 8.8c.7 1.2 1.8 2.2 3.1 2.9" />
    <path d="M14 9.6h5a2.2 2.2 0 0 1 2.2 2.2v6.6a2.2 2.2 0 0 1-2.2 2.2h-6.8a2.2 2.2 0 0 1-2.2-2.2v-4" />
    <path d="m14.4 18.2 2-4.8 2 4.8m-3.4-1.3h2.8" />
  </>,
  menubar: <>
    <rect x="2.8" y="4" width="18.4" height="16" rx="2.5" />
    <path d="M3 9h18M13 6.5h1.4m2.5 0h1" />
    <path d="M9 9v7.5h10V9" {...tint} />
  </>,
} satisfies Record<PluginId, ReactNode>;

export function PluginIcon({ name }: { name: PluginId }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{symbols[name]}</svg>;
}
