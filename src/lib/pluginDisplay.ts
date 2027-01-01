import { toolbarPreferences, type ToolbarPreferences } from './toolbar';
import type { Settings } from './api';
import { CORE_PLUGINS, manifests, type PluginId } from './pluginCatalog';

export const SIDEBAR_TOOLS = ['calendar', 'library', 'quests', 'habits', 'statistics', 'graph'] as const;
export type PluginPlacement = 'left' | 'right' | 'hidden';
export const hasPluginShortcut = (id: PluginId) => SIDEBAR_TOOLS.some((tool) => tool === id);

export interface PluginDisplay { placement: PluginPlacement; density: 'comfortable' | 'compact'; defaultView: string; sections: Record<string, boolean> }
export type PluginDisplays = Record<PluginId, PluginDisplay> & { editingToolbar: PluginDisplay & ToolbarPreferences };
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function pluginDisplays(value?: unknown): PluginDisplays {
  const saved = record(value);
  return Object.fromEntries(CORE_PLUGINS.map(({ id }) => {
    const item = record(saved[id]), options = manifests[id], sections = record(item.sections);
    const placement = item.placement === 'right' || item.placement === 'hidden' || item.placement === 'left'
      ? item.placement : hasPluginShortcut(id) ? 'left' : 'hidden';
    return [id, { ...(id === 'editingToolbar' ? toolbarPreferences(item) : {}), placement, density: item.density === 'compact' ? 'compact' : 'comfortable', defaultView: options.views?.includes(String(item.defaultView)) ? item.defaultView : options.views?.[0] ?? '', sections: Object.fromEntries((options.sections ?? []).map(({ key }) => [key, sections[key] !== false])) }];
  })) as PluginDisplays;
}
export function savedPluginDisplays(settings: Settings, root: string): PluginDisplays { return pluginDisplays(record(record(settings.vaults)[root]).pluginDisplay); }
