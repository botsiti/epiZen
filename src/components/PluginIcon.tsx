import type { ReactNode } from 'react';
import type { PluginId } from '../lib/pluginCatalog';

// Single-colour symbols keep their silhouettes in both the sidebar and the smaller settings rows.
const tint = { fill: 'currentColor', fillOpacity: 0.16 };
const symbols = {
  search: <><circle cx="10.5" cy="10.5" r="6.5" {...tint} /><path d="m15.5 15.5 5 5" /></>,
  calendar: <>
    <rect x="3" y="5" width="18" height="16" rx="3.5" />
    <path d="M8 3v4m8-4v4M3 10h18" />
    <rect x="7" y="13" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
  </>,
  library: <>
    <rect x="3" y="4" width="5" height="16" rx="1.25" {...tint} />
    <path d="M11 5v15M3 9h5m5.8-3.6 3.8-1 4 14.5-3.8 1z" />
  </>,
  quests: <>
    <path d="M5 21V4m0 1c5-4.1 9.5 2.8 15-1v10c-5.5 3.8-10-3.1-15 1" {...tint} />
  </>,
  habits: <>
    <path d="M12 21v-6.5M12 16C6 16 3 13 3 8c5 0 9 2.5 9 8ZM12 13c0-6 3-9.5 9-10 0 6-3 10-9 10Z" {...tint} />
  </>,
  statistics: <path d="M5 19v-5m7 5V9m7 10V4" strokeWidth="3.5" />,
  graph: <>
    <path d="m8 7 8 2m-9 0 3 7m3 .5 4-5" />
    <circle cx="5.5" cy="6.5" r="3" /><circle cx="18.5" cy="9.5" r="3" />
    <circle cx="11" cy="18.5" r="3" {...tint} />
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
  synthesis: <>
    <path d="M9 15.8c-.1-1.5-1-2.4-1.8-3.5a6.2 6.2 0 1 1 9.6 0c-.8 1.1-1.7 2-1.8 3.5z" {...tint} />
    <path d="M9.6 18.6h4.8M10.6 21h2.8" />
  </>,
  home: <>
    <path d="m2.8 10.8 8-7.1a1.7 1.7 0 0 1 2.4 0l8 7.1M5 9.3v10.2a1 1 0 0 0 1 1h4.3v-6.6h3.4v6.6H18a1 1 0 0 0 1-1V9.3" {...tint} />
  </>,
  bases: <>
    <rect x="3" y="4" width="18" height="16" rx="2.3" {...tint} />
    <path d="M3 9h18M3 14.5h18M9 9v11" />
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
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{symbols[name]}</svg>;
}
