import { CORE_PLUGINS, type PluginId } from '../../lib/pluginCatalog';

export type Section = 'agents' | 'editor' | 'appearance' | 'files' | 'hotkeys' | 'plugins' | PluginId;

const keywords: Partial<Record<PluginId, string>> = {
  editingToolbar: 'highlighter color colour marker format auto hide pinned buttons',
  home: 'birth birthday memento lifetime years sections dashboard',
  periodic: 'daily tasks hide routine visibility exclude automatic imports category categories tags rewards weekly monthly import dates calendar habits thought records format folder',
  habits: 'routine track archive reactivate continue history schedule',
  timer: 'pomodoro stopwatch minutes rest short long break cycle auto start melody sound notification statistics',
  library: 'books podcasts movies films music albums library sources artwork',
  quests: 'task categories life spheres rewards points productivity focus timer',
  calendar: 'time zone timezone daily note import recurring events tasks categories routine calendar-only iCloud category calendars mapping default calendar personal',
  checkins: 'mood energy focus social sleep',
  language: 'english cefr placement grammar vocabulary speaking writing essay study notes folder daily practice goal feedback',
  synthesis: 'ai inline summarize distill evergreen linked notes daily captures codex openai model effort tokens bulb corner',
};

export const SECTIONS: { id: Section; title: string; group: string; words: string }[] = [
  { id: 'appearance', title: 'Appearance', group: 'Application', words: 'glass transparent opacity animation background theme zoom scale interface text font size family typeface monospace' },
  { id: 'editor', title: 'Editor', group: 'Application', words: 'notes reading editing source mode live preview default view' },
  { id: 'hotkeys', title: 'Hotkeys', group: 'Application', words: 'keyboard shortcuts commands highlighter colors' },
  { id: 'files', title: 'Files & links', group: 'Application', words: 'new note create folder location attachments wikilinks markdown move rename captures youtube titles thumbnails quick entry' },
  { id: 'agents', title: 'Agent access', group: 'Application', words: 'connect local vault MCP ChatGPT external agent Codex permissions' },
  { id: 'plugins', title: 'Core Plugins', group: 'Core Plugins', words: 'manage built-in enable disable sidebar shortcuts location placement left right hidden' },
  ...CORE_PLUGINS.map(({ id, name, description }) => ({
    id, title: name, group: 'Core Plugins', words: description + ' ' + (keywords[id] ?? ''),
  })).sort((a, b) => a.title.localeCompare(b.title)),
];
