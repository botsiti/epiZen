import { PluginIcon } from '../PluginIcon';
import { manifests, type PluginId } from '../../lib/pluginCatalog';

const isPluginIcon = (name: string): name is PluginId => Object.hasOwn(manifests, name);

export function PreferenceIcon({ name }: { name: string }) {
  if (isPluginIcon(name)) return <PluginIcon name={name} />;
  const paths: Record<string, string> = {
    settings: 'M3 5h7m4 0h3M3 10h2m4 0h8M3 15h9m4 0h1M10 3v4M5 8v4M12 13v4',
    sections: 'M3 5h14M3 10h14M3 15h14',
    search: 'M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM12.8 12.8l4.5 4.5',
    configure: 'm7 4 6 6-6 6',
    plus: 'M10 4v12M4 10h12',
    edit: 'm4 13-.7 3.7 3.8-.8L16 7l-3-3-9 9zM11.5 5.5l3 3',
    archive: 'M3 4h14v4H3zM4.5 8v8h11V8M8 11h4',
    restore: 'M4 5v5h5M4 10a6 6 0 1 1 1 5',
    remove: 'm5.5 5.5 9 9m0-9-9 9',
    appearance: 'M10 2a8 8 0 1 0 8 8c0-1-1-2-2-2h-2a2 2 0 0 1-2-2V4c0-1-1-2-2-2M5 9h.1M7 5h.1M5 13h.1M9 16h.1',
    deck: 'M2 4h16v12H2zM5 8h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1',
    agents: 'M4 7h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm6 0V3m-2 0h4M7 11v2m6-2v2',
    plugins: 'M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z',
    day: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M7 12h2v2H7z',
    week: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M6 13h8',
    month: 'M5 3v4m10-4v4M3 9h14M5 5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M6 12h1m3 0h1m3 0h1M6 15h1m3 0h1m3 0h1',
    files: 'M3 6V4h5l2 2h7v10H3z',
    hotkeys: 'M2 5h16v11H2zM5 8h1m3 0h1m3 0h2M5 11h1m3 0h1m3 0h2M6 14h8',
    note: 'M5 2h7l4 4v12H5zM12 2v5h4M8 11h5m-5 3h5',
    folder: 'M2 6V4h6l2 2h8v11H2zM10 9v5m-2.5-2.5h5',
  };
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name === 'editor' ? 'edit' : name] ?? paths.files} /></svg>;
}
