import { PluginIcon } from '../PluginIcon';
import { manifests, type PluginId } from '../../lib/pluginCatalog';

const isPluginIcon = (name: string): name is PluginId => Object.hasOwn(manifests, name);

const paths: Record<string, string> = {
  search: 'M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM12.8 12.8l4.5 4.5',
  configure: 'm7 4 6 6-6 6',
  plus: 'M10 4v12M4 10h12',
  edit: 'm4 13-.7 3.7 3.8-.8L16 7l-3-3-9 9zM11.5 5.5l3 3',
  archive: 'M3 4h14v4H3zM4.5 8v8h11V8M8 11h4',
  restore: 'M4 5v5h5M4 10a6 6 0 1 1 1 5',
  remove: 'm5.5 5.5 9 9m0-9-9 9',
  day: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M7 12h2v2H7z',
  week: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M6 13h8',
  month: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M6 12h1m3 0h1m3 0h1M6 15h1m3 0h1m3 0h1',
  files: 'M2 5.5A1.5 1.5 0 0 1 3.5 4H8l1.75 2h6.75A1.5 1.5 0 0 1 18 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14.5ZM2 8h16',
  note: 'M5 2h7l4 4v12H5zM12 2v5h4M8 11h5m-5 3h5',
  folder: 'M2 6V4h6l2 2h8v11H2zM10 9v5m-2.5-2.5h5',
};

const symbols: Record<string, React.ReactNode> = {
  settings: <>
    <path d="M2 5h9m4 0h3M2 10h3m4 0h9M2 15h8m4 0h4" />
    <circle cx="13" cy="5" r="2" /><circle cx="7" cy="10" r="2" /><circle cx="12" cy="15" r="2" />
  </>,
  sections: <><rect x="2" y="3" width="16" height="14" rx="3" /><path d="M7.5 3v14M4.6 6.5h.3m-.3 3h.3m-.3 3h.3" /></>,
  appearance: <><circle cx="10" cy="10" r="7.5" /><path d="M10 2.5a7.5 7.5 0 0 1 0 15Z" fill="currentColor" /></>,
  agents: <><rect x="2" y="3.5" width="16" height="13" rx="3" /><path d="m5.5 7 3 3-3 3M10.5 13h4" /></>,
  plugins: <>
    <rect x="2.5" y="2.5" width="6" height="6" rx="1.5" fill="currentColor" />
    <rect x="11.5" y="2.5" width="6" height="6" rx="1.5" />
    <rect x="2.5" y="11.5" width="6" height="6" rx="1.5" />
    <rect x="11.5" y="11.5" width="6" height="6" rx="1.5" />
  </>,
  hotkeys: <><rect x="1.5" y="4" width="17" height="12" rx="2.5" /><path d="M5 7.5h.2m3 0h.2m3 0h.2m3 0h.2M5 10h.2m3 0h.2m3 0h.2m3 0h.2M6.5 12.75h7" /></>,
  check: <path d="m3.75 10.5 4 4.25L16.25 5" strokeWidth="2" />,
};

export function PreferenceIcon({ name }: { name: string }) {
  if (isPluginIcon(name)) return <PluginIcon name={name} />;
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {symbols[name] ?? <path d={paths[name === 'editor' ? 'edit' : name] ?? paths.files} />}
  </svg>;
}
