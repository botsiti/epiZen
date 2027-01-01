import { act } from '@testing-library/react';
import { flushAll } from '../../lib/saving';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { SettingsScreen, type SettingsDraft } from './SettingsScreen';
import { DEFAULT_PERIODIC, DEFAULT_PERIODIC_FEATURES } from '../../lib/periodic';
import { ALL_PLUGINS, NO_PLUGINS, DEFAULT_HOME_SECTIONS, CORE_PLUGINS } from '../../lib/plugins';

it('configures plugins and selected check-ins, keeps failed drafts, and saves per-vault choices together', async () => {
  const user = userEvent.setup(), save = vi.fn().mockRejectedValue('Settings are busy');
  render(<SettingsScreen plugins={NO_PLUGINS} homeSections={DEFAULT_HOME_SECTIONS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  expect(screen.getByTestId('plugin-settings')).toBeVisible();
  expect(screen.getByLabelText('Core Plugins', { selector: 'header' })).toHaveTextContent('Core Plugins');
  await user.click(screen.getByRole('switch', { name: 'Enable Check-ins' }));
  expect(screen.getByRole('switch', { name: 'Enable Periodic notes' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Configure Check-ins' }));
  for (const name of ['Energy', 'Focus', 'Social']) await user.click(screen.getByRole('checkbox', { name: new RegExp(`^${name}`) }));
  await user.click(screen.getByRole('switch', { name: 'Enable epiBase' }));
  await act(async () => { await flushAll(); });
  expect(screen.getByRole('alert')).toHaveTextContent('Settings are busy');
  expect(screen.getByRole('switch', { name: 'Enable epiBase' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /^Focus/ })).not.toBeChecked();
  save.mockResolvedValue(undefined);
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
  const saved = save.mock.lastCall![0] as SettingsDraft;
  expect(saved.plugins).toEqual({ ...NO_PLUGINS, bases: true, periodic: true, checkins: true });
  expect(saved.features.checkIns).toEqual({ enabled: true, metrics: ['mood', 'sleep'] });
});
it('opens configuration for every plugin and preserves appearance drafts when visiting setup', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  for (const plugin of CORE_PLUGINS) expect(screen.getByRole('button', { name: `Configure ${plugin.name}` })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Configure Habits' }));
  await user.click(screen.getByRole('combobox', { name: 'Habits layout' }));
  await user.click(screen.getByRole('option', { name: 'Compact' }));
  await user.click(screen.getByRole('combobox', { name: 'Habits default view' }));
  await user.click(screen.getByRole('option', { name: 'History' }));
  await user.click(screen.getByRole('checkbox', { name: 'Today’s progress' }));
  await user.click(screen.getByRole('button', { name: 'Configure Periodic notes' }));
  await user.click(screen.getByRole('button', { name: 'Folders, dates & templates' }));
  expect(screen.getByRole('heading', { name: 'Periodic notes' })).toBeVisible();
  await act(async () => { await flushAll(); });
  const saved = save.mock.lastCall![0] as SettingsDraft;
  expect(saved.pluginDisplay?.habits).toEqual({ placement: 'left', density: 'compact', defaultView: 'History', sections: { today: false } });
});
it('keeps independent homepage sections and exposes paused dependencies without deleting preferences', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  await user.click(screen.getByRole('button', { name: 'Configure Homepage' }));
  await user.click(screen.getByRole('checkbox', { name: 'Memento mori' }));
  await user.click(screen.getByRole('switch', { name: 'Enable Periodic notes' }));
  expect(screen.getAllByText(/Paused · enable Periodic/)).not.toHaveLength(0);
  expect(screen.getByRole('switch', { name: 'Enable CBT' })).toBeChecked();
  await user.type(screen.getByRole('searchbox', { name: 'Find a plugin' }), 'habit');
  const panel = within(screen.getByTestId('plugin-settings'));
  expect(panel.getByRole('switch', { name: 'Enable Habits' })).toBeVisible();
  expect(panel.queryByRole('switch', { name: 'Enable Library' })).toBeNull();
  await act(async () => { await flushAll(); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ homeSections: { ...DEFAULT_HOME_SECTIONS, memento: false }, plugins: { ...ALL_PLUGINS, periodic: false } }));
});

it('edits life spheres and task rules from the quest plugin and keeps the draft across pages and a failed save', async () => {
  const user = userEvent.setup(), save = vi.fn().mockRejectedValue(new Error('XP settings are busy'));
  render(<SettingsScreen rewardDocument={{ revision: 0 }} rewardDate="2026-11-18" plugins={NO_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  await user.click(screen.getByRole('button', { name: 'Configure Quests' }));
  await user.click(screen.getByRole('button', { name: 'Life spheres & XP' }));
  await user.click(screen.getByRole('switch', { name: 'Enable Quests' }));
  await user.click(screen.getByRole('button', { name: 'Add sphere' }));
  const sphereInput = screen.getByRole('textbox', { name: 'Sphere name · new sphere' });
  expect(sphereInput).toHaveFocus();
  await user.type(sphereInput, 'Music');
  expect(screen.queryByLabelText('Task tag')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Manage categories/ }));
  expect(screen.getByTestId('settings-period-day')).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Add category' }));
  await user.type(screen.getByRole('textbox', { name: 'Category name · new category' }), 'piano');
  fireEvent.change(screen.getByLabelText('Color for piano'), { target: { value: '#ad6293' } });
  await user.click(screen.getByTestId('settings-nav-quests'));
  await user.click(screen.getByRole('button', { name: 'piano' }));
  await user.clear(screen.getByLabelText('XP per minute'));
  await user.type(screen.getByLabelText('XP per minute'), '3');
  await user.click(screen.getByRole('combobox', { name: 'Reward sphere 1' }));
  await user.click(screen.getByRole('option', { name: 'Music' }));
  await user.clear(screen.getByLabelText('rare quest XP'));
  await user.type(screen.getByLabelText('rare quest XP'), '375');
  await user.click(screen.getByTestId('settings-nav-library'));
  await user.click(screen.getByRole('switch', { name: 'Enable Library' }));
  await user.click(screen.getByTestId('settings-nav-home'));
  expect(screen.queryByText('Library sources')).not.toBeInTheDocument();
  await user.click(screen.getByRole('checkbox', { name: 'Recent library' }));
  await act(async () => { await flushAll(); });
  expect(screen.getByRole('alert')).toHaveTextContent('XP settings are busy');
  save.mockResolvedValue(undefined);
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
  const saved = save.mock.lastCall![0] as SettingsDraft;
  expect(saved.plugins).toMatchObject({ quests: true, periodic: true, library: true });
  expect(saved.homeSections?.library).toBe(false);
  const prefs = saved.rewards!.value, piano = prefs.categories.find((entry) => entry.tag === 'piano')!, music = prefs.areas.find((entry) => entry.name === 'Music')!;
  expect(piano.color).toBe('#ad6293');
  expect(prefs.questRewards.presets.rare).toBe(375);
  expect(prefs.policies[0]!.categories[piano.id]).toMatchObject({ rateHundredths: 300, shares: [{ area: music.id, basisPoints: 10000 }] });
});

it('manages daily categories with Quests off and returns name errors to the Daily list', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen rewardDocument={{ revision: 0 }} rewardDate="2026-11-18" observedTags={['swimming']} plugins={NO_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  await user.click(screen.getByTestId('settings-nav-periodic'));
  await user.click(screen.getByRole('button', { name: 'Add category' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('textbox', { name: 'Category name · new category' })).not.toBeInTheDocument();
  const swimming = screen.getByRole('textbox', { name: 'Category name · swimming' });
  await user.clear(swimming);
  await user.type(swimming, 'business');
  await user.click(screen.getByTestId('settings-nav-home'));
  await act(async () => { await flushAll(); });
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('already belongs');
  expect(screen.getByTestId('task-category-list')).toBeVisible();
  const renamed = screen.getAllByRole('textbox', { name: 'Category name · business' }).at(-1)!;
  await user.clear(renamed); await user.type(renamed, 'Lap swim');
  await act(async () => { await flushAll(); });
  const settings = save.mock.lastCall![0] as SettingsDraft;
  expect(settings.plugins?.quests).toBe(false);
  expect(settings.rewards?.value.categories).toContainEqual(expect.objectContaining({ name: 'lap-swim', tag: 'lap-swim', aliases: ['swimming'] }));
});

it('filters plugins by switch state and finds a section from the settings toolbar using the keyboard', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen plugins={{ ...NO_PLUGINS, library: true }} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  await user.click(screen.getByRole('button', { name: 'Enabled' }));
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  expect(screen.getByRole('switch', { name: 'Enable Library' })).toBeChecked();
  await user.click(screen.getByRole('switch', { name: 'Enable Library' }));
  expect(screen.getByText('No matching plugins.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Disabled' }));
  expect(screen.getByRole('switch', { name: 'Enable Library' })).not.toBeChecked();
  await user.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'music{Enter}');
  expect(screen.getByRole('heading', { name: 'Library' })).toBeVisible();
  expect(screen.getByLabelText('Search settings')).toHaveValue('');
  await act(async () => { await flushAll(); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ plugins: NO_PLUGINS }));
});

it('saves a calendar zone chosen inside the plugin with the rest of the settings draft', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen calendarTimeZone="UTC" plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} folders={[]} birthDate="" podcasts={{ artwork: 'show' }} onSave={save} />);
  await user.click(screen.getByRole('button', { name: 'Configure Calendar' }));
  await user.click(screen.getByRole('button', { name: 'Calendar time zone' }));
  await user.type(screen.getByLabelText('Search time zones'), 'Tokyo{Enter}');
  expect(save).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText('Search settings'), 'library{Enter}');
  expect(screen.getByRole('heading', { name: 'Library' })).toBeVisible();
  await act(async () => { await flushAll(); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ calendarTimeZone: 'Asia/Tokyo' }));
});

it('keeps the catalog and its draft usable when an individual plugin settings page fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  let broken = true;
  function LanguageSettings() { if (broken) throw new Error('Fixture settings failure'); return <p>Connection ready</p>; }
  try {
    render(<SettingsScreen languageReview={<LanguageSettings />} plugins={{ ...NO_PLUGINS, periodic: true, language: true }} periodic={DEFAULT_PERIODIC}
      features={DEFAULT_PERIODIC_FEATURES} folders={[]} birthDate="" podcasts={{ artwork: 'show' }} onSave={save} />);
    await user.click(screen.getByRole('switch', { name: 'Enable Menu bar' }));
    await user.click(screen.getByTestId('settings-nav-language'));
    expect(screen.getByRole('alert')).toHaveTextContent('Language settings couldn’t be shown');
    broken = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Connection ready')).toBeVisible();
    await user.click(screen.getByTestId('settings-nav-plugins'));
    await act(async () => { await flushAll(); });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ plugins: { ...NO_PLUGINS, periodic: true, language: true, menubar: true } }));
  } finally { log.mockRestore(); }
});

it('opens a catalog module directly from the directory and keeps edits in the shared draft', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  const modules = within(screen.getByRole('group', { name: 'Core Plugins' }));
  for (const plugin of CORE_PLUGINS) expect(modules.getByRole('button', { name: plugin.name })).toBeVisible();
  await user.type(screen.getByLabelText('Search settings'), 'timezone{Enter}');
  expect(screen.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await user.click(screen.getByRole('combobox', { name: 'Calendar layout' }));
  await user.click(screen.getByRole('option', { name: 'Compact' }));
  await user.click(screen.getByTestId('settings-nav-plugins'));
  await user.click(screen.getByLabelText('Configure Calendar'));
  expect(screen.getByRole('combobox', { name: 'Calendar layout' })).toHaveAttribute('data-value', 'compact');
  await act(async () => { await flushAll(); });
  expect((save.mock.lastCall![0] as SettingsDraft).pluginDisplay?.calendar.density).toBe('compact');
});

it('finds a section by multiple words and moves focus between the directory and its controls', async () => {
  const user = userEvent.setup();
  render(<SettingsScreen plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES}
    taskCategories={['routine']} folders={[]} birthDate="" podcasts={{ artwork: 'show' }} onSave={vi.fn()} />);
  const search = screen.getByLabelText('Search settings');
  await user.type(search, 'hide routine');
  await user.tab();
  expect(screen.getByTestId('settings-nav-periodic')).toHaveFocus();
  await user.keyboard('{ArrowUp}');
  expect(search).toHaveFocus();
  await user.tab();
  await user.keyboard('{Escape}');
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  await user.type(search, 'routine hide{Enter}');
  expect(screen.getByTestId('settings-nav-periodic')).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('heading', { name: 'Periodic notes' }).parentElement).toHaveFocus();
  await user.tab();
  expect(screen.getByLabelText('Enable Periodic notes')).toHaveFocus();
  expect(screen.getByLabelText('Hide routine from daily tasks')).not.toBeChecked();
});

it('places a sidebar shortcut from the catalog independently of configuration and enablement', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES}
    folders={[]} birthDate="" podcasts={{ artwork: 'show' }} onSave={save} />);
  await user.click(screen.getByRole('combobox', { name: 'Graph sidebar shortcut' }));
  await user.click(screen.getByRole('option', { name: 'Hidden' }));
  expect(screen.getByLabelText('Configure Graph')).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByLabelText('Enable Graph')).toBeChecked();
  await user.click(screen.getByTestId('settings-nav-graph'));
  expect(screen.getByRole('combobox', { name: 'Graph sidebar shortcut' })).toHaveAttribute('data-value', 'hidden');
  await act(async () => { await flushAll(); });
  expect((save.mock.lastCall![0] as SettingsDraft).pluginDisplay?.graph.placement).toBe('hidden');
});

it('links from Edit task categories to Settings -> Calendar and finds Calendar via category mapping keywords', async () => {
  const user = userEvent.setup();
  render(
    <SettingsScreen
      initialSection="periodic"
      plugins={ALL_PLUGINS}
      periodic={DEFAULT_PERIODIC}
      features={DEFAULT_PERIODIC_FEATURES}
      taskCategories={['code', 'sport']}
      rewardDocument={{ revision: 0 }}
      rewardDate="2026-12-26"
      folders={[]}
      birthDate=""
      podcasts={{ artwork: 'show' }}
      onSave={vi.fn().mockResolvedValue(undefined)}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Assign default calendars in Calendar settings →' }));
  expect(screen.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  expect(screen.getByTestId('category-calendar-preferences')).toBeVisible();

  const search = screen.getByLabelText('Search settings');
  await user.type(search, 'category calendars{Enter}');
  expect(screen.getByTestId('settings-nav-calendar')).toHaveAttribute('aria-current', 'page');
});

it('keeps a just-added category when an earlier reward save finishes and advances only on its own acknowledgment', async () => {
  const user = userEvent.setup();
  let resolve!: () => void;
  const first = new Promise<void>(done => { resolve = done; });
  const save = vi.fn<(settings: SettingsDraft) => Promise<void>>().mockReturnValueOnce(first).mockResolvedValue(undefined);
  const props = { initialSection: 'quests' as const, rewardDate: '2026-12-27', plugins: ALL_PLUGINS, periodic: DEFAULT_PERIODIC,
    features: DEFAULT_PERIODIC_FEATURES, birthDate: '', podcasts: { artwork: 'show' as const }, folders: [], onSave: save };
  const rendered = render(<SettingsScreen {...props} rewardDocument={{ revision: 0 }} />);
  await user.click(screen.getByRole('button', { name: 'Add sphere' }));
  fireEvent.change(screen.getByLabelText('Sphere name · new sphere'), { target: { value: 'Music' } });
  let flushing!: Promise<string[]>;
  act(() => { flushing = flushAll(); });
  expect(save).toHaveBeenCalledTimes(1);
  const saved = save.mock.calls[0]![0].rewards!;
  await user.click(screen.getByRole('button', { name: /Manage categories/ }));
  await user.click(screen.getByRole('button', { name: 'Add category' }));
  const added = screen.getByLabelText('Category name · new category');
  rendered.rerender(<SettingsScreen {...props} rewardDocument={{ revision: 1, value: saved.value }} />);
  await act(async () => { resolve(); await flushing; });
  expect(added).toBeInTheDocument();
  expect(added).toHaveFocus();
  fireEvent.change(added, { target: { value: 'piano' } });
  await act(async () => { await flushAll(); });
  const next = save.mock.lastCall![0].rewards!;
  expect(next.revision).toBe(1);
  expect(next.value.areas.some(area => area.name === 'Music')).toBe(true);
  expect(next.value.categories.some(category => category.tag === 'piano')).toBe(true);
});

it('previews, reorders, adds and removes toolbar items, then saves a custom highlighter and opens its hotkeys', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen initialSection="editingToolbar" plugins={ALL_PLUGINS} periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} onSave={save} />);
  const click = (name: string) => user.click(screen.getByRole('button', { name }));
  await click('Always visible');
  await click('Compact');
  await click('Blue');
  await click('Lowlight');
  fireEvent.change(screen.getByLabelText('Customize Blue'), { target: { value: '#123456' } });
  await click('Italic');
  await click('Remove');
  await user.click(screen.getByText('Add buttons'));
  await click('Heading 2');
  await click('Move earlier');
  await click('Color hotkeys →');
  expect(screen.getByPlaceholderText('Find a command or key…')).toHaveValue('highlighter');
  expect(screen.getByText('Highlighter · Blue')).toBeVisible();
  await act(async () => { await flushAll(); });
  const result = (save.mock.lastCall![0] as SettingsDraft).pluginDisplay!.editingToolbar;
  expect(result).toMatchObject({ density: 'compact', pinned: true, style: 'lowlight', primary: 'Blue', colors: { Blue: '#123456' } });
  expect(result.tools).not.toContain('italic');
  expect(result.tools.at(-2)).toBe('h2');
});
