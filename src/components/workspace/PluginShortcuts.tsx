import { manifests, type PluginId } from '../../lib/pluginCatalog';
import type { View } from '../../lib/tabs';
import { PluginIcon } from '../PluginIcon';
import { openClicks } from './clicks';
import './pluginShortcuts.css';

export type PluginDestination = readonly [PluginId, (newTab: boolean) => void];

export function PluginShortcuts({ destinations, current }: { destinations: readonly PluginDestination[]; current?: View['kind'] }) {
  if (!destinations.length) return null;
  return <section className="sidebar-plugin-shortcuts" aria-label="Pinned tools">
    {destinations.map(([id, open]) => <button type="button" className="icon-button" key={id} title={manifests[id].name} aria-label={manifests[id].name}
      aria-current={current === id || id === 'statistics' && (current === 'summaries' || current === 'year') ? 'page' : undefined}
      data-testid={'open-' + id} {...openClicks(open)}><PluginIcon name={id} /></button>)}
  </section>;
}
