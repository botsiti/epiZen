import { expect, it } from 'vitest';
import { pluginDisplays, savedPluginDisplays } from './pluginDisplay';
import { ALL_PLUGINS, DEFAULT_HOME_SECTIONS, pluginPreferencesPatch } from './plugins';

it('validates display preferences and keeps each vault independent', () => {
  const settings = { vaults: { personal: { pluginDisplay: { habits: { density: 'compact', defaultView: 'History', sections: { today: false } }, statistics: { density: 'giant', defaultView: 'Forever', sections: { activity: false } } } } } };
  const display = savedPluginDisplays(settings, 'personal');
  expect(display.habits).toEqual({ placement: 'left', density: 'compact', defaultView: 'History', sections: { today: false } });
  expect(display.statistics).toMatchObject({ density: 'comfortable', defaultView: 'Monthly', sections: { activity: false, habits: true } });
  expect(savedPluginDisplays(settings, 'work')).toEqual(pluginDisplays());
});
it('preserves display choices and other module preferences while disabling a dependency', () => {
  const settings = { vaults: { one: { languageReview: { enabled: true }, anotherModule: { retained: true } }, two: { plugins: {} } } };
  const display = pluginDisplays({ habits: { defaultView: 'History', density: 'compact', placement: 'hidden' }, graph: { placement: 'right' } });
  const patch = pluginPreferencesPatch(settings, 'one', { ...ALL_PLUGINS, periodic: false }, DEFAULT_HOME_SECTIONS, undefined, display);
  expect(savedPluginDisplays(patch, 'one').habits.defaultView).toBe('History');
  expect(savedPluginDisplays(patch, 'one').habits.placement).toBe('hidden');
  expect(savedPluginDisplays(patch, 'one').graph.placement).toBe('right');
  expect(savedPluginDisplays(patch, 'two').graph.placement).toBe('left');
  expect(patch.vaults).toMatchObject({ one: { languageReview: { enabled: true }, anotherModule: { retained: true } }, two: settings.vaults.two });
});

it('accepts known toolbar tools once, validates hex colors and safely defaults old layouts', () => {
  const { editingToolbar } = pluginDisplays({ editingToolbar: {
    tools: ['bold', 'constructor', 'bold', 2, 'link'], style: 'toString', pinned: 'false',
    colors: { Blue: '#9250bd', Orange: 'var(--danger)' }, primary: 'Blue',
  } });
  expect(editingToolbar).toMatchObject({ tools: ['bold', 'link'], style: 'rounded', pinned: false, primary: 'Blue',
    colors: { Blue: '#9250bd', Orange: '#ffc58d' } });
  expect(pluginDisplays({ editingToolbar: { density: 'compact' } }).editingToolbar.tools).toContain('highlight');
});
