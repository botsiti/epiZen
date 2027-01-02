import { $, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { snapshotVault, diffSnapshots } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { openFolders, openNote, prepareWindow, reloadWindow, screenshot, scrollIntoView, showMonth } from '../support';

const root = join(dirname(vaultCopy()), 'starter-vault');

describe('vault setup and notes from other apps', () => {
  before(prepareWindow);

  it('opens an empty vault as Markdown and enables workflows explicitly without creating files', async () => {
    const before = snapshotVault(root);
    await expect($('[data-testid="markdown-home"]')).toBeDisplayed();
    await expect($('[data-testid="vault-setup"]')).not.toBeExisting();
    await screenshot('110-empty-markdown-vault');
    await $('[data-testid="open-settings"]').click();
    for (const name of ['Homepage', 'Periodic notes', 'Library', 'Check-ins']) await $(`[aria-label="Enable ${name}"]`).click();
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await screenshot('112-optional-homepage');
  });

  it('uses Obsidian daily naming for a missing date after a root-default setup', async () => {
    const config = join(root, '.obsidian');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'daily-notes.json'), JSON.stringify({ folder: 'Calendar', format: 'YYYY/[days ]YYYY/DD.MM.YYYY' }), { flag: 'wx' });
    const before = snapshotVault(root);
    await reloadWindow();
    // This vault is reused by the auto-create test. Leave today's date free
    // even on January 2, when a fixed fixture could occupy that exact day.
    const year = await browser.execute(() => new Date().getFullYear() + 1);
    await showMonth(`January ${year}`);
    await $(`[data-testid="calendar-day"][data-date="${year}-01-02"]`).click();
    const path = `Calendar/${year}/days ${year}/02.01.${year}.md`;
    await expect($('[data-testid="periodic"]')).toHaveAttribute('data-path', path);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`]);
  });

  it('reuses mixed old names, preserves prose and uses the new pattern only for new notes', async () => {
    const folder = 'Calendar/2025/days';
    mkdirSync(join(root, folder), { recursive: true });
    const imported = [
      { path: `${folder}/22.05.2025.md`, text: '# A day from another app\n\nKeep every one of these words.\n' },
      { path: `${folder}/May 23, 2025.md`, text: '---\ndate: 2025-05-23\n---\nMy earlier journal.\n' },
      { path: `${folder}/A special Saturday.md`, text: '---\nperiod: day\ndate: 2025-05-24\n---\n### Tasks\n' },
    ];
    for (const note of imported) writeFileSync(join(root, note.path), note.text, { flag: 'wx' });
    const before = snapshotVault(root);
    await reloadWindow();
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-periodic"]').click();
    await $('[aria-label="Daily notes folder"]').setValue(folder);
    await $('[data-testid="settings-day-format"]').setValue('[Day ]DD.MM.YYYY');
    await scrollIntoView('[data-testid="settings-day"]');
    await screenshot('115-future-name-preferences');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await showMonth('May 2025');
    await $('[data-testid="calendar-day"][data-date="2025-05-22"]').click();
    await expect($('[data-testid="note"]')).toHaveAttribute('data-path', imported[0]!.path);
    await expect($('[data-testid="note"]')).toHaveText(expect.stringContaining('Keep every one of these words.'));
    await screenshot('113-imported-prose');
    await $('[data-testid="calendar-day"][data-date="2025-05-23"]').click();
    await expect($('[data-testid="note"]')).toHaveAttribute('data-path', imported[1]!.path);
    await $('[data-testid="calendar-day"][data-date="2025-05-24"]').click();
    await expect($('[data-testid="note"]')).toHaveAttribute('data-path', imported[2]!.path);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await $('[data-testid="calendar-day"][data-date="2025-05-25"]').click();
    const created = `${folder}/Day 25.05.2025.md`;
    await expect($('[data-testid="periodic"]')).toHaveAttribute('data-path', created);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${created}`]);
    await screenshot('114-future-note-dashboard');
    // Library navigation still works after recognizing imported notes.
    await $('[data-testid="open-library"]').click();
    await expect($('[data-testid="library"]')).toBeDisplayed();
    await openFolders('Calendar', 'Calendar/2025', folder);
    await openNote(imported[0]!.path);
    expect(readFileSync(join(root, imported[0]!.path), 'utf8')).toBe(imported[0]!.text);
  });

  it('offers a choice for duplicate dates and links a note whose name has no date', async () => {
    const duplicate = 'Calendar/2025/days/2025-05-22.md';
    const undated = 'Calendar/2025/days/An older entry.md';
    writeFileSync(join(root, duplicate), '# Another version\n', { flag: 'wx' });
    writeFileSync(join(root, undated), '# An older entry\n\nMy original words.\n', { flag: 'wx' });
    const before = snapshotVault(root);
    await reloadWindow();
    await showMonth('May 2025');
    await $('[data-testid="calendar-day"][data-date="2025-05-22"]').click();
    await $('[data-testid="settings"]').waitForDisplayed();
    await $('summary*=Review existing notes').click();
    await scrollIntoView('[data-testid="periodic-recognition"]');
    await screenshot('116-duplicate-date-choice');
    // Native option clicks do not reach an unfocused macOS test window (as in the podcast journey).
    await browser.execute((path) => {
      const select = document.querySelector<HTMLSelectElement>('[aria-label="Calendar note for day:2025-05-22"]');
      if (!select) throw new Error('The duplicate-date choice is missing');
      select.value = path;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, duplicate);
    await expect($('[aria-label="Calendar note for day:2025-05-22"]')).toHaveValue(duplicate);
    await $('summary=Link an older note or correct its date').click();
    await $('[data-testid="periodic-recognition"] input[list]').setValue(undated);
    await $('[data-testid="periodic-link-date"]').setValue('2025-05-21');
    await $('[data-testid="periodic-recognition"] summary').click();
    await $('[data-testid="periodic-recognition"] summary').click();
    await $('button=Apply link').click();
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await $('[data-testid="calendar-day"][data-date="2025-05-22"]').click();
    await expect($('[data-testid="note"]')).toHaveAttribute('data-path', duplicate);
    await $('[data-testid="calendar-day"][data-date="2025-05-21"]').click();
    await expect($('[data-testid="note"]')).toHaveAttribute('data-path', undated);
    await expect($('[data-testid="note"]')).toHaveText(expect.stringContaining('My original words.'));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('creates only today when automatic daily notes are enabled and leaves Settings in front', async () => {
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-periodic"]').click();
    const toggle = $('[data-testid="settings-auto-daily"]');
    await expect(toggle).not.toBeSelected();
    const before = snapshotVault(root);
    const date = await browser.execute(() => {
      const now = new Date();
      return [now.getDate(), now.getMonth() + 1, now.getFullYear()].map(n => String(n).padStart(2, '0')).join('.');
    });
    const path = `Calendar/2025/days/Day ${date}.md`;
    await toggle.click();
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await browser.waitUntil(() => existsSync(join(root, path)), { timeoutMsg: 'Today was not created in the configured folder' });
    await expect(toggle).toBeSelected();
    await expect($('[data-testid="settings"]')).toBeDisplayed();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`]);
    await screenshot('117-auto-daily');
    await reloadWindow();
    await expect($('[data-testid="settings"]')).toBeDisplayed();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`]);
  });
});
