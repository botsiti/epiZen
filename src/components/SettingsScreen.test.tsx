import { act } from '@testing-library/react';
import { flushAll } from '../lib/saving';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PERIODIC, DEFAULT_PERIODIC_FEATURES } from '../lib/periodic';
import { podcastSettings } from '../lib/podcasts';
import { DEFAULT_SOURCES } from '../lib/librarySources';
import { DEFAULT_FILE_PREFERENCES } from '../lib/filePreferences';
import { SettingsScreen } from './SettingsScreen';

it('groups all periods in one section and retains drafts across periods and failed saves', async () => {
  const user = userEvent.setup(), onSave = vi.fn().mockRejectedValueOnce('Try again').mockResolvedValueOnce(undefined);
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }));
  const application = within(nav.getByRole('group', { name: 'Application' }));
  expect(application.getByRole('button', { name: 'Hotkeys' })).toBeVisible();
  expect(application.getByRole('button', { name: 'Appearance' })).toBeVisible();
  expect(within(nav.getByRole('group', { name: 'Core Plugins' })).getByRole('button', { name: 'Manage all' })).toBeVisible();
  expect(nav.getByRole('button', { name: 'Periodic notes' })).toHaveAttribute('aria-current', 'page');
  expect(nav.queryByRole('button', { name: 'Daily notes' })).toBeNull();
  await user.clear(screen.getByLabelText('Daily notes folder'));
  await user.type(screen.getByLabelText('Daily notes folder'), 'Days');
  await user.click(screen.getByRole('button', { name: 'Weekly' }));
  await user.clear(screen.getByLabelText('Weekly notes folder'));
  await user.type(screen.getByLabelText('Weekly notes folder'), 'Weeks');
  await user.click(screen.getByRole('button', { name: 'Monthly' }));
  await user.clear(screen.getByLabelText('Monthly notes folder'));
  await user.type(screen.getByLabelText('Monthly notes folder'), 'Months');
  await act(async () => { await flushAll(); });
  expect(screen.getByRole('alert')).toHaveTextContent('Try again');
  await user.click(screen.getByRole('button', { name: 'Daily' }));
  expect(screen.getByLabelText('Daily notes folder')).toHaveValue('Days');
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ periodic: { day: { ...DEFAULT_PERIODIC.day, folder: 'Days' }, week: { ...DEFAULT_PERIODIC.week, folder: 'Weeks' }, month: { ...DEFAULT_PERIODIC.month, folder: 'Months' } } }));
  await user.type(screen.getByLabelText('Search settings'), 'monthly');
  expect(nav.getByRole('button', { name: 'Periodic notes' })).toBeVisible();
});

it('filters the keyboard reference without submitting or changing preferences', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={podcastSettings(undefined)} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  await user.click(screen.getByTestId('settings-nav-hotkeys'));
  const reference = within(screen.getByRole('region', { name: 'Keyboard shortcuts' }));
  await user.type(reference.getByRole('searchbox'), 'collapse');
  expect(reference.getByText('⌃3')).toBeVisible();
  expect(reference.queryByText('⌘7')).not.toBeInTheDocument();
  await user.clear(reference.getByRole('searchbox'));
  await user.type(reference.getByRole('searchbox'), 'does not exist{Enter}');
  expect(reference.getByRole('status')).toHaveTextContent('No shortcuts match');
  expect(onSave).not.toHaveBeenCalled();
});

describe('podcast settings', () => {
  it('starts with show thumbnails, saves the preference alongside other settings, and reads it back', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(() => Promise.resolve());
    const props = { periodic: DEFAULT_PERIODIC, birthDate: '1998-03-21', podcasts: podcastSettings(undefined), folders: [], features: DEFAULT_PERIODIC_FEATURES, onSave };
    const view = render(<SettingsScreen {...props} />);
    await user.click(screen.getByTestId('settings-nav-library'));
    expect(screen.getByRole('combobox', { name: 'Artwork for new episodes' })).toHaveValue('show');
    await user.selectOptions(screen.getByTestId('settings-podcast-artwork'), 'episode');
    await act(async () => { await flushAll(); });
    await screen.findByText('Saved');
    expect(onSave).toHaveBeenCalledWith({ periodic: DEFAULT_PERIODIC, lifetimeYears: 80, birthDate: '1998-03-21', podcasts: { artwork: 'episode' }, features: DEFAULT_PERIODIC_FEATURES, sources: DEFAULT_SOURCES, fileDefaults: DEFAULT_FILE_PREFERENCES });
    view.unmount();
    render(<SettingsScreen {...props} podcasts={podcastSettings({ artwork: 'episode' })} />);
    await user.click(screen.getByTestId('settings-nav-library'));
    expect(screen.getByTestId('settings-podcast-artwork')).toHaveValue('episode');
    await user.click(screen.getByTestId('settings-nav-library'));
    await user.selectOptions(screen.getByTestId('settings-podcast-artwork'), 'show');
    await act(async () => { await flushAll(); });
    await screen.findByText('Saved');
    expect(onSave).toHaveBeenLastCalledWith({ periodic: DEFAULT_PERIODIC, lifetimeYears: 80, birthDate: '1998-03-21', podcasts: { artwork: 'show' }, features: DEFAULT_PERIODIC_FEATURES, sources: DEFAULT_SOURCES, fileDefaults: DEFAULT_FILE_PREFERENCES });
  });

  it('keeps the chosen artwork after a failed save and lets the user retry', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValueOnce(new Error('Settings could not be written')).mockResolvedValueOnce(undefined);
    render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={{ artwork: 'episode' }} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
    await user.click(screen.getByTestId('settings-nav-library'));
    await user.selectOptions(screen.getByTestId('settings-podcast-artwork'), 'show');
    await act(async () => { await flushAll(); });
    await screen.findByText('Error: Settings could not be written');
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByTestId('settings-podcast-artwork')).toHaveValue('show');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
    await screen.findByText('Saved');
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Error: Settings could not be written')).toBeNull();
  });
});

it('saves optional periodic features and keeps the choices after a failed save', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn().mockRejectedValueOnce(new Error('Could not save')).mockResolvedValueOnce(undefined);
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={podcastSettings(undefined)} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  await user.click(screen.getByRole('checkbox', { name: /Habits/ }));
  await user.click(screen.getByRole('checkbox', { name: /Thought records/ }));
  await act(async () => { await flushAll(); });
  await screen.findByText('Error: Could not save');
  expect(screen.getByRole('checkbox', { name: /Habits/ })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => { await flushAll(); });
  await screen.findByText('Saved');
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ features: { habits: false, thoughtRecords: false } }));
  expect(screen.queryByLabelText('Template')).not.toBeInTheDocument();
});

it('keeps drafts across sections and saves the selected sources and creation locations together', async () => {
  const user = userEvent.setup(), onSave = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={{ artwork: 'show' }} folders={['Inbox']} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  expect(screen.queryByLabelText('Birth date')).not.toBeInTheDocument();
  await user.type(screen.getByLabelText('Search settings'), 'music');
  expect(screen.getByTestId('settings-nav-library')).toBeVisible();
  expect(screen.queryByTestId('settings-nav-periodic')).not.toBeInTheDocument();
  await user.clear(screen.getByLabelText('Search settings'));
  await user.click(screen.getByTestId('settings-nav-home'));
  await user.type(screen.getByLabelText('Birth date'), '1995-01-02');
  await user.click(screen.getByTestId('settings-nav-library'));
  await user.selectOptions(screen.getByLabelText('Books source'), 'wikipedia-book');
  await user.selectOptions(screen.getByLabelText('Podcasts source'), 'wikipedia-podcast');
  await user.click(screen.getByTestId('settings-nav-files'));
  await user.selectOptions(screen.getByLabelText('Location for new notes'), 'folder');
  await user.type(screen.getByLabelText('Notes folder'), 'Inbox');
  await user.click(screen.getByTestId('settings-nav-hotkeys'));
  expect(screen.getByRole('region', { name: 'Keyboard shortcuts' })).toBeVisible();
  await user.click(screen.getByTestId('settings-nav-home'));
  expect(screen.getByLabelText('Birth date')).toHaveValue('1995-01-02');
  await act(async () => { await flushAll(); });
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ birthDate: '1995-01-02', sources: { ...DEFAULT_SOURCES, book: 'wikipedia-book', podcast: 'wikipedia-podcast' }, fileDefaults: { ...DEFAULT_FILE_PREFERENCES, notes: 'folder', noteFolder: 'Inbox' } }));
});

it('applies workspace and appearance edits independently while browsing sections', async () => {
  const user = userEvent.setup(), save = vi.fn().mockResolvedValue(undefined), appearance = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} folders={[]} birthDate="" podcasts={{ artwork: 'show' }}
    appearance={{ surface: 'solid', opacity: .72, motion: false }} onSaveAppearance={appearance} onSave={save} />);
  await user.click(screen.getByTestId('settings-nav-home'));
  await user.type(screen.getByLabelText('Birth date'), '1995-02-01');
  await user.click(screen.getByTestId('settings-nav-appearance'));
  await user.click(screen.getByRole('radio', { name: 'Liquid glass' }));
  await act(async () => { await flushAll(); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ birthDate: '1995-02-01' }));
  expect(appearance).toHaveBeenCalledOnce();
  await user.click(screen.getByTestId('settings-nav-library'));
  await user.click(screen.getByTestId('settings-nav-appearance'));
  expect(screen.getByRole('radio', { name: 'Liquid glass' })).toBeChecked();
  await act(async () => { await flushAll(); });
  expect(appearance).toHaveBeenCalledWith({ surface: 'glass', opacity: .72, motion: false });
});

it('keeps an unsaved Spike form while browsing settings and clears it on an explicit return to Core Plugins', async () => {
  const user = userEvent.setup();
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} features={DEFAULT_PERIODIC_FEATURES} folders={[]} birthDate="" podcasts={{ artwork: 'show' }}
    onSave={vi.fn()} spikeSettings={(back) => <><input aria-label="Spike draft" defaultValue="" /><button type="button" onClick={back}>Back to Core Plugins</button></>} />);
  await user.click(screen.getByTestId('settings-nav-spike'));
  await user.type(screen.getByLabelText('Spike draft'), 'notes/profile.md');
  await user.click(screen.getByTestId('settings-nav-hotkeys'));
  expect(screen.queryByRole('textbox', { name: 'Spike draft' })).toBeNull();
  await user.click(screen.getByTestId('settings-nav-spike'));
  expect(screen.getByLabelText('Spike draft')).toHaveValue('notes/profile.md');
  await user.click(screen.getByRole('button', { name: 'Back to Core Plugins' }));
  expect(screen.queryByLabelText('Spike draft')).toBeNull();
});

it('keeps controls enabled during in-flight autosave, shows status in the heading, and preserves mid-flight edits', async () => {
  const user = userEvent.setup();
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const firstSave = new Promise<void>((resolve) => { finishFirst = resolve; });
  const secondSave = new Promise<void>((resolve) => { finishSecond = resolve; });
  const onSave = vi.fn().mockReturnValueOnce(firstSave).mockReturnValueOnce(secondSave);
  render(<SettingsScreen periodic={DEFAULT_PERIODIC} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  await user.click(screen.getByTestId('settings-nav-editor'));
  const viewSelect = screen.getByLabelText('Default view for notes');
  const modeSelect = screen.getByLabelText('Default editing mode');
  await user.selectOptions(viewSelect, 'reading');
  const flushing = flushAll();
  const status = await screen.findByTestId('settings-save-status');
  expect(status.closest('.preferences-heading')).not.toBeNull();
  expect(status).toHaveTextContent('Saving…');
  expect(modeSelect).toBeEnabled();
  await user.selectOptions(modeSelect, 'source');
  finishFirst();
  await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  expect(modeSelect).toHaveValue('source');
  expect(status).toHaveTextContent('Saving…');
  await act(async () => { finishSecond(); await flushing; });
  expect(status).toHaveTextContent('Saved');
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ editor: { defaultView: 'reading', editingMode: 'source' } }));
});

it('defers autosave error when adding a blank task category until the user names or discards it', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<SettingsScreen rewardDocument={{ revision: 0 }} rewardDate="2026-11-18" periodic={DEFAULT_PERIODIC} birthDate="" podcasts={{ artwork: 'show' }} folders={[]} features={DEFAULT_PERIODIC_FEATURES} onSave={onSave} />);
  await user.click(screen.getByRole('button', { name: 'Add category' }));
  await act(async () => { await flushAll(); });
  expect(onSave).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await user.keyboard('{Escape}');
  await act(async () => { await flushAll(); });
  expect(onSave).not.toHaveBeenCalled();
});
