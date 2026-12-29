import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PERIODIC, DEFAULT_PERIODIC_FEATURES, DEFAULT_RECOGNITION } from '../../lib/periodic';
import { ALL_PLUGINS, DEFAULT_LANGUAGE_SETTINGS, NO_PLUGINS } from '../../lib/plugins';
import { flushAll } from '../../lib/saving';
import { SettingsScreen, type SettingsDraft } from './SettingsScreen';

it('waits for a request before reading the vault for imports or date review and keeps a pending link on collapse', async () => {
  const user = userEvent.setup();
  const path = 'Calendar/2026-07-14.md';
  const texts = new Map([[path, '# A day']]);
  const read = vi.spyOn(texts, 'get');
  const onSave = vi.fn();
  render(<SettingsScreen initialSection="periodic" periodic={{ ...DEFAULT_PERIODIC, day: { ...DEFAULT_PERIODIC.day, folder: 'Calendar' } }}
    features={DEFAULT_PERIODIC_FEATURES} recognition={DEFAULT_RECOGNITION} folders={['Calendar']}
    files={[{ path, kind: 'note' }]} texts={texts} birthDate="" podcasts={{ artwork: 'show' }} onSave={onSave} />);

  await user.click(screen.getByText('Connect existing daily notes'));
  expect(read).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Find daily notes' }));
  expect(screen.getByText('1 daily note found')).toBeVisible();
  expect(read).toHaveBeenCalledWith(path);
  const review = screen.getByText('Review existing notes');
  await user.click(review);
  await user.click(await screen.findByText('Link an older note or correct its date'));
  await user.type(screen.getByLabelText('Existing note'), 'Calendar/2026');
  await user.click(review);
  await user.click(review);
  expect(screen.getByLabelText('Existing note')).toHaveValue('Calendar/2026');
  expect(onSave).not.toHaveBeenCalled();
});

describe('Language plugin settings', () => {
  it('configures Language options inline, offers vault folders in the datalist, and saves normalized values', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);
    render(
      <SettingsScreen
        plugins={NO_PLUGINS}
        language={DEFAULT_LANGUAGE_SETTINGS}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={['English', 'Study/English']}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole('switch', { name: 'Enable Language' }));
    expect(screen.getByRole('switch', { name: 'Enable Periodic notes' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Configure Language' }));
    expect(screen.getByText('Languages to learn')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'English' })).toBeChecked();

    const folderInput = screen.getByLabelText('English vault folder');
    expect(folderInput).toHaveValue('English');
    const listId = folderInput.getAttribute('list');
    expect(listId).toBeTruthy();
    expect(document.getElementById(listId!)?.querySelectorAll('option')).toHaveLength(2);

    await user.clear(folderInput);
    await user.type(folderInput, 'Study/English/');

    const goalMinutes = screen.getByLabelText('Daily practice goal (minutes)');
    await user.clear(goalMinutes);
    await user.type(goalMinutes, '35');

    const goalExercises = screen.getByLabelText('Daily exercises goal');
    await user.clear(goalExercises);
    await user.type(goalExercises, '3');

    await user.click(screen.getByRole('checkbox', { name: 'Auto-check on Finish' }));
    await user.click(screen.getByRole('combobox', { name: 'Language default view' }));
    await user.click(screen.getByRole('option', { name: 'Writing' }));

    await act(async () => {
      await flushAll();
    });

    const saved = onSave.mock.lastCall?.[0];
    expect(saved?.plugins).toEqual({ ...NO_PLUGINS, periodic: true, language: true });
    expect(saved?.pluginDisplay?.language.defaultView).toBe('Writing');
    expect(saved?.language).toEqual({
      languages: { english: true },
      folders: { english: 'Study/English' },
      dailyGoalMinutes: 35,
      dailyExercisesGoal: 3,
      autoCheckOnFinish: false,
    });
  });

  it('rejects traversal or hidden Language folders with role="alert", preserves the draft, and finds Language via search', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);
    render(
      <SettingsScreen
        plugins={ALL_PLUGINS}
        language={DEFAULT_LANGUAGE_SETTINGS}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={['English']}
        onSave={onSave}
      />,
    );

    await user.type(screen.getByLabelText('Search settings'), 'cefr{Enter}');
    expect(screen.getByRole('heading', { name: 'Language' })).toBeVisible();

    const folderInput = screen.getByLabelText('English vault folder');
    await user.clear(folderInput);
    await user.type(folderInput, '../escape');

    await act(async () => {
      await flushAll();
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(folderInput).toHaveValue('../escape');

    await user.clear(folderInput);
    await user.type(folderInput, '.hidden/English');

    await act(async () => {
      await flushAll();
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(folderInput).toHaveValue('.hidden/English');

    await user.clear(folderInput);
    await user.type(folderInput, 'Languages/English');

    await act(async () => {
      await flushAll();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.lastCall?.[0]?.language?.folders.english).toBe('Languages/English');
  });
});

describe('Capture YouTube metadata setting', () => {
  it('defaults to enabled, is searchable by youtube, and persists toggling off', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);
    render(
      <SettingsScreen
        plugins={ALL_PLUGINS}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={[]}
        onSave={onSave}
      />,
    );

    await user.type(screen.getByLabelText('Search settings'), 'youtube{Enter}');
    const toggle = screen.getByRole('switch', { name: 'Fetch YouTube titles and thumbnails for captures' });
    expect(toggle).toBeChecked();

    await user.click(toggle);
    expect(toggle).not.toBeChecked();

    await act(async () => {
      await flushAll();
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.lastCall?.[0]?.capture).toEqual({ fetchYoutubeMetadata: false });
  });
});
