import { describe, expect, it } from 'vitest';
import { CORE_PLUGINS, type PluginId } from './pluginCatalog';
import { ALL_PLUGINS, NO_PLUGINS, DEFAULT_HOME_SECTIONS, DEFAULT_LANGUAGE_SETTINGS, DEFAULT_SYNTHESIS_SETTINGS, checkInSettings, effectivePlugins, normalizeSynthesisSettings, pluginPreferencesPatch, pluginSettings, savedCheckIns, savedLanguageSettings, savedSynthesisSettings, setPlugin } from './plugins';

describe('Core Plugins', () => {
  it('starts new vaults with the Markdown core and preserves existing configured vaults', () => {
    expect(pluginSettings({}, '/new')).toEqual({ ...NO_PLUGINS, search: true });
    expect(pluginSettings({ vaults: { '/old': { complete: true } } }, '/old')).toEqual({ ...ALL_PLUGINS, language: false });
    expect(pluginSettings({ legacyPeriodicVault: '/old', periodicFeatures: { habits: false, thoughtRecords: false } }, '/old')).toEqual({ ...ALL_PLUGINS, language: false, habits: false, cbt: false });
    expect(pluginSettings({ legacyPeriodicVault: '/old' }, '/new')).toEqual({ ...NO_PLUGINS, search: true });
  });
  it('retains child preferences while a parent is disabled and enables the required parent explicitly', () => {
    const configured = { ...ALL_PLUGINS, periodic: false };
    expect(effectivePlugins(configured)).toEqual({ ...NO_PLUGINS, editingToolbar: true, synthesis: true, home: true, library: true, bases: true, graph: true, menubar: true, search: true, calendar: true });
    expect(configured.habits).toBe(true);
    expect(setPlugin(NO_PLUGINS, 'cbt', true)).toEqual({ ...NO_PLUGINS, cbt: true, periodic: true });
    expect(effectivePlugins({ ...configured, periodic: true })).toEqual(ALL_PLUGINS);
  });
  it('stores choices per vault without changing naming or other vaults', () => {
    const settings = { vaults: { one: { complete: true, recognition: { dates: { 'odd.md': null } } }, two: { complete: true, plugins: ALL_PLUGINS } } };
    const patch = pluginPreferencesPatch(settings, 'one', { ...NO_PLUGINS, bases: true }, DEFAULT_HOME_SECTIONS, { enabled: true, metrics: ['mood', 'sleep'] });
    expect(pluginSettings(patch, 'one')).toEqual({ ...NO_PLUGINS, bases: true });
    expect(pluginSettings(patch, 'two')).toEqual(ALL_PLUGINS);
    expect(patch).toMatchObject({ vaults: { one: { recognition: settings.vaults.one.recognition }, two: settings.vaults.two } });
    expect(savedCheckIns(patch, 'one').metrics).toEqual(['mood', 'sleep']);
  });
  it('validates persisted check-ins, including an explicitly empty selection', () => {
    expect(checkInSettings({ enabled: false, metrics: ['mood', 'unknown', 'mood', 3] })).toEqual({ enabled: false, metrics: ['mood'] });
    expect(checkInSettings({ metrics: [] }).metrics).toEqual([]);
    expect(checkInSettings(undefined).metrics).toEqual(['mood', 'energy', 'focus', 'soc', 'sleep']);
  });
  it('retains the saved epiBase choice independently for each vault and after a reload', () => {
    const settings = { vaults: { one: { complete: true, plugins: { bases: false } }, two: { complete: true, plugins: { bases: true } } } };
    expect(pluginSettings(settings, 'one').bases).toBe(false);
    expect(pluginSettings(settings, 'two').bases).toBe(true);
    const enabled = setPlugin(pluginSettings(settings, 'one'), 'bases', true);
    const patch = pluginPreferencesPatch(settings, 'one', enabled, DEFAULT_HOME_SECTIONS);
    expect(pluginSettings(JSON.parse(JSON.stringify(patch)) as typeof patch, 'one').bases).toBe(true);
    expect(effectivePlugins(enabled).periodic).toBe(false);
  });
});

it('migrates the menu bar from the previously effective timer and keeps later choices independent', () => {
  const read = (plugins: Record<string, boolean>) => pluginSettings({ vaults: { one: { complete: true, plugins } } }, 'one');
  expect(read({ timer: true, periodic: true }).menubar).toBe(true);
  expect(read({ timer: true, periodic: false }).menubar).toBe(false);
  expect(read({ timer: true, periodic: true, menubar: false }).menubar).toBe(false);
  expect(effectivePlugins(setPlugin(NO_PLUGINS, 'menubar', true))).toEqual({ ...NO_PLUGINS, menubar: true });
});

it('keeps Language opt-in on existing vaults, enforces its Periodic notes dependency, and persists per-vault LanguageSettings', () => {
  expect(pluginSettings({ vaults: { one: { complete: true, plugins: { periodic: true } } } }, 'one').language).toBe(false);
  expect(pluginSettings({ vaults: { one: { complete: true, plugins: { periodic: true, language: true } } } }, 'one').language).toBe(true);
  const enabled = setPlugin(NO_PLUGINS, 'language', true);
  expect(enabled).toEqual({ ...NO_PLUGINS, periodic: true, language: true });
  expect(effectivePlugins({ ...enabled, periodic: false }).language).toBe(false);

  const patch = pluginPreferencesPatch(
    { vaults: { two: { complete: true } } },
    'one',
    enabled,
    DEFAULT_HOME_SECTIONS,
    undefined,
    undefined,
    undefined,
    {
      languages: { english: true },
      folders: { english: '  Languages/English/  ' },
      dailyGoalMinutes: 30,
      dailyExercisesGoal: 2,
      autoCheckOnFinish: false,
    },
  );
  expect(savedLanguageSettings(patch, 'one')).toEqual({
    languages: { english: true },
    folders: { english: 'Languages/English' },
    dailyGoalMinutes: 30,
    dailyExercisesGoal: 2,
    autoCheckOnFinish: false,
  });
  expect(savedLanguageSettings(patch, 'two')).toEqual(DEFAULT_LANGUAGE_SETTINGS);
});

it('keeps vault search available on upgrade and remembers an explicit disable', () => {
  const prior = { vaults: { one: { complete: true, plugins: { language: true } } } };
  expect(pluginSettings(prior, 'one').search).toBe(true);
  const saved = pluginPreferencesPatch(prior, 'one', setPlugin(pluginSettings(prior, 'one'), 'search', false), DEFAULT_HOME_SECTIONS);
  expect(pluginSettings(saved, 'one').search).toBe(false);
  expect(pluginSettings(saved, 'two').search).toBe(true);
});

it.each(CORE_PLUGINS)('restores $name and its dependencies only in the configured vault', ({ id }) => {
  const enabled = setPlugin(NO_PLUGINS, id, true);
  const settings = pluginPreferencesPatch({ vaults: { other: { plugins: NO_PLUGINS } } }, 'demo', enabled, DEFAULT_HOME_SECTIONS);
  const reloaded = JSON.parse(JSON.stringify(settings)) as typeof settings;
  expect(effectivePlugins(pluginSettings(reloaded, 'demo'))).toEqual(enabled);
  expect(effectivePlugins(pluginSettings(reloaded, 'other'))).toEqual(NO_PLUGINS);
});

it('preserves independent workflows for every pair of plugin switches', () => {
  const dailyWorkflows = new Set<PluginId>(['cbt', 'checkins', 'habits', 'language', 'quests', 'statistics', 'timer']);
  for (const { id: first } of CORE_PLUGINS) {
    for (const { id: second } of CORE_PLUGINS) {
      // Start from a Markdown vault, opt into two workflows, then remove one.
      const configured = setPlugin(setPlugin(NO_PLUGINS, first, true), second, true);
      expect(Object.keys(configured).filter((key) => configured[key as PluginId]).sort()).toEqual(
        [...new Set([first, second, ...(dailyWorkflows.has(first) || dailyWorkflows.has(second) ? ['periodic'] : [])])].sort(),
      );
      const remaining = setPlugin(configured, first, false);
      expect(effectivePlugins(remaining)[second], `${second} after disabling ${first}`)
        .toBe(first !== second && (first !== 'periodic' || !dailyWorkflows.has(second)));
      expect(effectivePlugins(setPlugin(remaining, first, true))).toEqual(configured);
    }
  }
});

it('keeps Synthesis enabled on existing vaults, respects explicit disable, and persists per-vault SynthesisSettings', () => {
  expect(pluginSettings({}, '/new').synthesis).toBe(false);
  const existing = { vaults: { one: { complete: true, plugins: { periodic: true } } } };
  expect(pluginSettings(existing, 'one').synthesis).toBe(true);
  const disabled = pluginPreferencesPatch(
    existing,
    'one',
    setPlugin(pluginSettings(existing, 'one'), 'synthesis', false),
    DEFAULT_HOME_SECTIONS,
    undefined,
    undefined,
    undefined,
    undefined,
    { maxTokens: 9000, defaultPreset: 'evergreen', showCornerIcon: false },
  );
  expect(pluginSettings(disabled, 'one').synthesis).toBe(false);
  expect(savedSynthesisSettings(disabled, 'one')).toEqual({
    maxTokens: 9000,
    defaultPreset: 'evergreen',
    showCornerIcon: false,
  });
  expect(savedSynthesisSettings(disabled, 'two')).toEqual(DEFAULT_SYNTHESIS_SETTINGS);
  expect(normalizeSynthesisSettings({ maxTokens: 200, defaultPreset: 'invalid', showCornerIcon: false })).toEqual({
    maxTokens: 1000,
    defaultPreset: 'auto',
    showCornerIcon: false,
  });
});
