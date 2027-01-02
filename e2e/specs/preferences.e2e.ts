import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { snapshotVault, diffSnapshots } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { clickAs, clickInPage, prepareWindow, pressCommand, reloadWindow, screenshot, scrollIntoView, selectOption, setRightSidebar, showMonth } from '../support';

const root = join(dirname(vaultCopy()), 'preferences-vault');
async function section(name: string) {
  const target = $(`[data-testid="settings-nav-${name}"]`);
  if (!await target.isDisplayed()) await $('[aria-label="Browse settings sections"]').click();
  await target.click();
}
async function save() { await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved'); }

async function saveColorTheme(name: string) {
  const radio = 'input[name="color-theme"][aria-label="' + name + '"]';
  const label = '.theme-choices label:has(> ' + radio + ')';
  await scrollIntoView(label);
  await $(label).click();
  await expect($(radio)).toBeSelected();
  await $('.appearance-form .preferences-local-action [role="status"]').waitForDisplayed();
  await expect($('.appearance-form .preferences-local-action [role="status"]')).toHaveText('Appearance saved for the whole app.');
  await expect($('html')).toHaveAttribute('data-color-theme', name);
}

describe('focused preferences and file creation', () => {
  before(prepareWindow);
  it('keeps the same month through navigator layouts and narrows a tag search without visiting or editing a note', async () => {
    await $('[data-testid="sidebar-mode-classic"]').waitForDisplayed();
    const before = snapshotVault(root);
    const wasOpen = await $('[data-testid="right-sidebar-toggle"]').getAttribute('aria-pressed') === 'true';
    await setRightSidebar(false);
    const initialMonth = await $('[data-testid="calendar-month"]').getText();
    await showMonth('August 2026');
    const monthTop = () => browser.execute(() => document.querySelector('.calendar')!.getBoundingClientRect().top);
    const y = await monthTop();
    await $('[data-testid="sidebar-mode-single"]').click();
    await expect($('[data-testid="nav-list-pane"]')).toBeDisplayed();
    await expect($('[data-testid="calendar-month"]')).toHaveText('August 2026');
    expect(await monthTop()).toBe(y);
    await $('[data-testid="nav-back-to-tree"]').click();
    await expect($('[data-testid="calendar"]')).toBeDisplayed();
    const calendarFolder = '[data-testid="nav-folder-row"][data-path="Calendar"]';
    const yearFolder = '[data-testid="nav-folder-row"][data-path="Calendar/2026"]';
    await $(calendarFolder + ' .nav-row-chevron').click();
    await $(yearFolder + ' .nav-row-chevron').click();
    await expect($(yearFolder)).toHaveAttribute('aria-expanded', 'true');
    await pressCommand('3', { control: true, target: yearFolder });
    await expect($(calendarFolder)).toHaveAttribute('aria-expanded', 'false');
    await expect($(yearFolder)).not.toBeExisting();
    await $(calendarFolder + ' .nav-row-chevron').click();
    await expect($(yearFolder)).toHaveAttribute('aria-expanded', 'false');
    await screenshot('navigator-single-folders');
    await $('[data-testid="nav-return-list"]').click();
    await screenshot('navigator-single-month');

    await $('[data-testid="sidebar-mode-dual"]').click();
    await expect($('[data-navigator-mode="dual"]')).toBeDisplayed();
    await expect($('[data-testid="calendar-month"]')).toHaveText('August 2026');
    expect(await monthTop()).toBe(y);
    await $('.nav-filter-input').setValue('#Daily #daily/code');
    await $('.nav-card-tag[data-nav-tag="Daily"]').waitForDisplayed();
    await $('.nav-card-tag[data-nav-tag="Daily"]').click();
    await pressCommand('3', { control: true, target: '.nav-filter-input' });
    await expect($(calendarFolder)).toHaveAttribute('aria-expanded', 'false');
    await expect($('[aria-label="Remove #daily/code"]')).toBeDisplayed();
    await screenshot('navigator-dual-filter');
    await $('[aria-label="Remove #daily/code"]').click();
    await expect($('.nav-filter-input')).toHaveValue('');
    await $('[data-testid="sidebar-mode-classic"]').click();
    await showMonth(initialMonth);
    await setRightSidebar(wasOpen);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('finds a file by folder and filename with the vault search shortcut', async () => {
    await pressCommand('f', { shift: true });
    const dialog = $('.vault-search[aria-label="Search in all files"]');
    await dialog.$('input[type="search"]').setValue('path:Templates file:/^Weekly\\.md$/');
    const result = dialog.$('button[aria-label="Templates/Weekly.md"]');
    await expect(result).toBeDisplayed();
    await expect(dialog.$('.file-search-count')).toHaveText(expect.stringContaining('1 file'));
    await screenshot('159-vault-file-search');
    await result.click();
    await dialog.$('button[aria-label="Show files"]').click();
    await expect($('[role="tab"][data-active="true"]')).toHaveAttribute('data-title', 'Weekly');
  });

  it('scopes an explorer folder search and applies an additional filename filter', async () => {
    await clickAs('[data-testid="tree-folder"][data-path="Calendar"]', 'right');
    await $('[role="menuitem"]=Search in folder…').click();
    const dialog = $('.vault-search[aria-label="Search in “Calendar”"]');
    await dialog.$('input[type="search"]').setValue('file:"Custom Quests.md" OR path:Templates/');
    await expect(dialog.$('.file-search-count')).toHaveText(expect.stringContaining('1 file'));
    await expect(dialog.$('button[aria-label="Calendar/Custom Quests.md"]')).toBeDisplayed();
    await dialog.$('button[aria-label="Show files"]').click();
  });

  it('connects existing daily notes and persists library sources without changing Markdown', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await section('periodic');
    await screenshot('160-settings-daily');
    await $('[data-testid="daily-import"] summary').click();
    await $('button=Find daily notes').click();
    await expect($('.daily-import-preview')).toHaveText(expect.stringContaining('daily notes found'));
    await screenshot('161-settings-connect-notes');
    await $('.daily-import-preview').$('button*=Connect').click();
    await save();
    await expect($('[data-testid="settings-nav-periodic"]')).toBeDisplayed();
    await expect($('[data-testid="settings-nav-day"]')).not.toBeExisting();
    await $('[data-testid="settings-period-week"]').click();
    await expect($('[data-testid="settings-week-format"]')).toHaveValue('GGGG-[W]WW - DD.MM.YY');
    await screenshot('170-settings-weekly');
    await $('[data-testid="settings-period-month"]').click();
    await expect($('[data-testid="settings-month-format"]')).toHaveValue('MM.YY [RPG]');
    await screenshot('171-settings-monthly');
    await section('home');
    await $('[data-testid="settings-birth-date"]').setValue('1995-01-02');
    await screenshot('162-settings-home');
    await section('library');
    await selectOption('[data-testid="settings-source-book"]', 'wikipedia-book');
    await selectOption('[data-testid="settings-source-podcast"]', 'wikipedia-podcast');
    await selectOption('[data-testid="settings-source-album"]', 'wikipedia-album');
    await save();
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
    await screenshot('162-settings-library');
    await section('hotkeys');
    await $('[aria-label="Search settings"]').setValue('keyboard');
    await expect($('[data-testid="settings-nav-hotkeys"]')).toBeDisplayed();
    await expect($('[data-testid="settings-nav-home"]')).not.toBeExisting();
    await $('[aria-label="Search settings"]').setValue('');
    await $('[data-testid="keyboard-shortcuts"] input').setValue('sidebar');
    await expect($('[data-testid="keyboard-shortcuts"]')).toHaveText(expect.stringContaining('⌘7'));
    await screenshot('163-settings-hotkeys');
    await section('editingToolbar');
    await $('.tool-segment button:nth-child(2)').click();
    await $('[data-highlighter="lowlight"]').click();
    await $('.tool-colors [aria-label="Blue"]').click();
    await save();
    await screenshot('163a-editing-toolbar');
    await $('.tool-highlighter .tool-link').click();
    await expect($('[data-testid="keyboard-shortcuts"] input')).toHaveValue('highlighter');
    await expect($('[data-testid="keyboard-shortcuts"]')).toHaveText(expect.stringContaining('Highlighter · Blue'));
    await screenshot('163b-highlight-shortcuts');
    await reloadWindow();
    await $('[data-testid="open-settings"]').click(); await section('home');
    await expect($('[data-testid="settings-birth-date"]')).toHaveValue('1995-01-02');
    await section('editingToolbar');
    await expect($('.tool-segment button:nth-child(2)')).toHaveAttribute('aria-pressed', 'true');
    await expect($('[data-highlighter="lowlight"]')).toHaveAttribute('aria-pressed', 'true');
    await expect($('.tool-colors [aria-label="Blue"]')).toHaveAttribute('aria-pressed', 'true');
    await section('library');
    await expect($('[data-testid="settings-source-book"]')).toHaveAttribute('data-value', 'wikipedia-book');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await browser.setWindowSize(880, 760);
    await screenshot('164-settings-narrow');
    const overflow = await browser.execute(() => document.querySelector('.main')!.scrollWidth > document.querySelector('.main')!.clientWidth);
    expect(overflow).toBe(false);
    await browser.setWindowSize(720, 700);
    await screenshot('173-settings-minimum-window');
    expect(await browser.execute(() => document.querySelector('.main')!.scrollWidth > document.querySelector('.main')!.clientWidth)).toBe(false);
    await browser.setWindowSize(1280, 820);
    await $('[data-testid="open-library"]').click();
    await $('[data-testid="library-add"][data-kind="book"]').click();
    await $('[data-testid="add-search"]').setValue('life 3.0');
    await browser.waitUntil(() => browser.execute(() => document.querySelectorAll('[data-testid="add-result"]').length > 0));
    await expect($('[data-testid="add-hint"]')).toHaveText(expect.stringContaining('on Wikipedia.'));
    expect(await $$('[data-testid="add-result"][data-from="openlibrary"]').length).toBe(0);
    await screenshot('165-selected-source');
    await browser.keys(['Escape']);
  });
  it('keeps the vault, plugins, tabs and timer when switching from Nord to Matrix', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await section('timer');
    await expect($('[data-testid="focus-timer-settings"]')).toBeDisplayed();
    await expect($('[data-testid="pomodoro-stats"]')).toBeDisplayed();
    await $('[data-testid="pomo-duration-input"]').setValue('20');
    await $('[data-testid="pomo-interval-input"]').setValue('3');
    await $('[data-testid="pomo-test-notification"]').click();
    await expect($('[data-testid="break-toast"]')).toBeDisplayed();
    await screenshot('176-settings-focus-timer');
    await $('[data-testid="break-toast-dismiss"]').click();
    await $('[data-testid="timer-rest"]').click();
    await expect($('[data-testid="timer-pill"]')).toBeDisplayed();
    await section('appearance');
    const tabs = () => browser.execute(() => Array.from(document.querySelectorAll('[data-testid="workspace-tab"]'), (tab) => tab.getAttribute('data-title')));
    const originalTabs = await tabs();
    const vaultName = await $('[data-testid="sidebar-vault"]').getText();
    expect(vaultName.toLowerCase()).toBe('preferences-vault');
    for (const name of ['Nord', 'Matrix']) {
      await saveColorTheme(name);
      await expect($('[data-testid="sidebar-vault"]')).toHaveText(vaultName);
      await expect($('[data-testid="open-library"]')).toBeDisplayed();
      await expect($('[data-testid="timer-pill"]')).toBeDisplayed();
      expect(await tabs()).toEqual(originalTabs);
    }
    await section('timer');
    await $('[data-testid="timer-skip-rest"]').click();
    await reloadWindow();
    await expect($('html')).toHaveAttribute('data-color-theme', 'Matrix');
    await expect($('[data-testid="open-library"]')).toBeDisplayed();
    await $('[data-testid="open-settings"]').click(); await section('appearance');
    await expect($('input[name="color-theme"][aria-label="Matrix"]')).toBeSelected();
    await scrollIntoView('.theme-library');
    await screenshot('178-settings-color-themes');
    await scrollIntoView('.font-preferences');
    const zoom = $('.interface-zoom-value');
    await pressCommand('=');
    await expect(zoom).toHaveText('110%');
    await pressCommand('-');
    await expect(zoom).toHaveText('100%');
    await $('[aria-label="Increase font size"]').click();
    await expect($('[aria-label="Font size"]')).toHaveValue('17');
    await screenshot('178a-interface-and-fonts');
    await $('[aria-label="Reset font size"]').click();
    await expect($('[aria-label="Font size"]')).toHaveValue('16.5');
    await saveColorTheme('Epizen');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });
  it('uses daily categories for rewards and shows newly saved life spheres on Home', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click(); await section('quests');
    await $('[aria-label="Add sphere"]').click();
    await $('[aria-label="Sphere name · new sphere"]').setValue('Music');
    await screenshot('174-settings-life-spheres');
    await $('button*=Manage categories').click();
    await expect($('[data-testid="settings-period-day"]')).toHaveAttribute('aria-pressed', 'true');
    await clickInPage('[data-testid="task-category-list"] [aria-label="Add category"]');
    const newCategory = $('[aria-label="Category name · new category"]');
    await expect(newCategory).toBeFocused();
    await newCategory.setValue('piano');
    await expect($('[aria-label="Category name · piano"]')).toHaveValue('piano');
    await screenshot('175-settings-daily-categories');
    await section('quests');
    await $('.reward-category-list').$('button=piano').click();
    await $('[aria-label="XP per minute"]').setValue('7');
    const rewardSphere = '[aria-label="Reward sphere 1"]';
    await $(rewardSphere).click();
    const music = $('[role="listbox"]').$('span=Music');
    await music.waitForDisplayed();
    await music.click();
    await expect($(rewardSphere)).toHaveText('Music');
    await save();
    await $('[data-testid="sidebar-vault"]').click();
    await expect($('[data-testid="spheres"] [data-sphere="Music"] .sphere-xp')).toHaveText('0 XP');
    await $('[aria-label="Edit life spheres"]').click();
    await expect($('[data-testid="life-sphere-list"]')).toBeDisplayed();
    await reloadWindow();
    await $('[data-testid="open-settings"]').click(); await section('quests');
    await $('.reward-category-list').$('button=piano').click();
    await expect($('[aria-label="XP per minute"]')).toHaveValue('7');
    await expect($(rewardSphere)).toHaveText('Music');
    await scrollIntoView('.reward-workbench');
    await screenshot('174-settings-quest-rewards');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });
  it('navigates all settings sections in a compact pane and saves a draft from the shared toolbar', async () => {
    await browser.setWindowSize(720, 700);
    try {
      await $('[data-testid="open-settings"]').click();
      await $('[aria-label="Browse settings sections"]').click();
      await expect($('[aria-label="Browse settings sections"]')).toHaveAttribute('aria-expanded', 'true');
      await expect($('.settings-directory [aria-label="Application"]')).toBeDisplayed();
      await expect($('.settings-directory [aria-label="Core Plugins"]')).toBeDisplayed();
      await screenshot('176-settings-section-browser');
      await $('[aria-label="Search settings"]').setValue('sidebar shortcut');
      await section('plugins');
      await expect($('[data-testid="settings-nav-plugins"]')).toHaveAttribute('aria-current', 'page');
      await expect($('[aria-label="Browse settings sections"]')).toHaveAttribute('aria-expanded', 'false');
      await expect($('[aria-label="Graph sidebar shortcut"]')).toHaveAttribute('data-value', 'left');
      await scrollIntoView('[aria-label="Graph sidebar shortcut"]');
      await screenshot('176-settings-shortcut-placement');
      await section('home');
      await $('[data-testid="settings-lifetime-years"]').setValue('95');
      await $('[aria-label="Search settings"]').setValue('music');
      await section('library');
      await save();
      await $('[aria-label="Search settings"]').setValue('lifetime');
      await section('home');
      await expect($('[data-testid="settings-lifetime-years"]')).toHaveValue('95');
      await screenshot('177-settings-home-compact');
    } finally {
      await browser.setWindowSize(1280, 820);
    }
  });
  it('creates a visible folder, uses the saved note location, and refuses collisions', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="new-folder-button"]').click();
    await $('[data-testid="new-folder-name"]').setValue('Fresh ideas');
    await screenshot('166-new-folder');
    // The embedded driver synthesizes key events without WebKit's native form submission.
    await $('[data-testid="new-folder-create"]').click();
    await expect($('[data-testid="new-folder-name"]')).not.toBeExisting();
    expect(existsSync(join(root, 'Fresh ideas'))).toBe(true);
    await expect($('[data-testid="tree-folder"][data-path="Fresh ideas"]')).toBeDisplayed();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await $('[data-testid="open-settings"]').click(); await section('files');
    await selectOption('[aria-label="Location for new notes"]', 'folder');
    await $('label=Notes folder').$('input').setValue('Fresh ideas');
    await selectOption('[aria-label="New link paths"]', 'relative');
    await $('[aria-label="Use wikilinks"]').click();
    await save();
    await screenshot('167-settings-files');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await reloadWindow();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await $('[data-testid="open-settings"]').click(); await section('files');
    await expect($('[aria-label="New link paths"]')).toHaveAttribute('data-value', 'relative');
    await expect($('[aria-label="Use wikilinks"]')).not.toBeSelected();
    await $('[data-testid="new-note-button"]').click();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await expect($('[data-testid="new-note-folder"]')).toHaveValue('Fresh ideas');
    await $('[data-testid="new-note-name"]').setValue('First thought');
    await screenshot('168-new-note');
    await $('[data-testid="new-note-create"]').click();
    await $('[data-testid="editor"]').waitForDisplayed();
    expect(readFileSync(join(root, 'Fresh ideas/First thought.md'), 'utf8')).toBe('');
    await $('[data-testid="new-note-button"]').click();
    await $('[data-testid="new-note-name"]').setValue('First thought');
    await $('[data-testid="new-note-create"]').click();
    await expect($('[data-testid="new-note-error"]')).toHaveText(expect.stringContaining('already exists'));
    await expect($('[data-testid="new-note-name"]')).toHaveValue('First thought');
    await screenshot('169-note-collision');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual(['added: Fresh ideas/First thought.md']);
    // An unaffected consumer remains available after the rejected create.
    await $('[data-testid="open-library"]').click();
    await expect($('[data-testid="library"]')).toBeDisplayed();
  });

  it('creates and finds files inside the folder opened with right-click', async () => {
    const before = snapshotVault(root);
    const context = async (path: string) => {
      await clickAs('[data-testid="tree-folder"][data-path="' + path + '"]', 'right');
      await $('[data-testid="folder-menu"]').waitForDisplayed();
    };

    await context('Fresh ideas');
    await screenshot('178-folder-context-menu');
    await $('[role="menuitem"]=New folder…').click();
    await $('[data-testid="new-folder-name"]').setValue('Archive');
    await $('[data-testid="new-folder-create"]').click();
    await expect($('[data-testid="tree-folder"][data-path="Fresh ideas/Archive"]')).toBeDisplayed();
    expect(existsSync(join(root, 'Fresh ideas/Archive'))).toBe(true);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);

    await context('Fresh ideas/Archive');
    await $('[role="menuitem"]=New note…').click();
    await expect($('[data-testid="new-note-folder"]')).toHaveValue('Fresh ideas/Archive');
    await $('[data-testid="new-note-name"]').setValue('First thought in the archive');
    await $('[data-testid="new-note-create"]').click();
    await $('[data-testid="editor"]').waitForDisplayed();
    const note = 'Fresh ideas/Archive/First thought in the archive.md';
    expect(readFileSync(join(root, note), 'utf8')).toBe('');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${note}`]);

    await context('Fresh ideas/Archive');
    await $('[role="menuitem"]=Search in folder…').click();
    const panel = $('.vault-search[aria-label="Search in “Fresh ideas/Archive”"]');
    await panel.$('input[type="search"]').setValue('First thought');
    await expect(panel.$('button[aria-label="' + note + '"]')).toBeDisplayed();
    await panel.$('button[aria-label="Show files"]').click();
  });

  it('moves an open note by dropping it on the explorer and keeps editor shortcuts scoped', async () => {
    const before = snapshotVault(root);
    const folder = $('[data-testid="tree-folder"][data-path="Fresh ideas"]');
    if (await folder.getAttribute('data-open') !== 'true') await folder.click();
    const source = '[data-testid="tree-note"][data-path="Fresh ideas/First thought.md"]';
    await $(source).click();
    await expect($('[data-testid="note-editor"]')).toHaveAttribute('data-editing-mode', 'live');
    await expect($('[data-testid="preview"]')).not.toBeExisting();
    const target = '[data-testid="editor"] .cm-content';
    await $(target).waitForDisplayed();
    await $(target).click();
    await pressCommand('b', { target });
    // Keep the caret between the Markdown markers. Driver keys don't insert contenteditable text.
    await browser.execute(() => document.execCommand('insertText', false, 'A thought'));
    await pressCommand('s', { target });
    await expect($('[data-testid="save-state"]')).toHaveText('Saved');
    await pressCommand('e', { target });
    await clickAs(source, 'right');
    await $('[data-testid="note-menu"]').$('button=Move to folder…').click();
    await $('[role="dialog"] input[type="search"]').setValue('vault');
    await expect($('[role="dialog"]').$('button=Top of the vault')).toBeDisplayed();
    await screenshot('175-move-note');
    await browser.keys('Escape');
    await browser.execute((selector) => {
      const note = document.querySelector(selector), rootDrop = document.querySelector('[data-testid="tree-root-drop"]');
      if (!note || !rootDrop) throw new Error('The note or drop target is missing');
      const dataTransfer = new DataTransfer();
      const event = (type: string) => new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
      note.dispatchEvent(event('dragstart'));
      rootDrop.dispatchEvent(event('dragover'));
      rootDrop.dispatchEvent(event('drop'));
    }, source);
    await expect($('[data-testid="tree-note"][data-path="First thought.md"]')).toBeExisting();
    expect(readFileSync(join(root, 'First thought.md'), 'utf8')).toBe('**A thought**');
    expect(diffSnapshots(before, snapshotVault(root)).sort()).toEqual(['added: First thought.md', 'removed: Fresh ideas/First thought.md']);
    await expect($('[role="tab"][data-active="true"]')).toHaveAttribute('data-title', 'First thought');
    await pressCommand('t'); await pressCommand('t');
    await pressCommand('o', { control: true, shift: true });
    expect(await $$('[role="tab"][data-pinned="false"]').length).toBe(1);
  });
  it('keeps an iCloud block out of the vault when its destination is Calendar only', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await section('calendar');
    const only = $('[aria-label="Calendar only for iCloud · Home"]');
    await only.click();
    await save();
    await $('[data-testid="open-calendar"]').click();
    await $('[data-testid="cal-col"]').waitForExist();
    await browser.execute(() => {
      const col = document.querySelector('[data-testid="cal-col"]')!;
      const { top, height } = col.getBoundingClientRect();
      const position = { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true, clientY: top + height / 2 };
      col.dispatchEvent(new PointerEvent('pointerdown', position));
      window.dispatchEvent(new PointerEvent('pointerup', position));
    });
    const pop = $('[data-testid="block-popover"]');
    await pop.$('[data-testid="pick-new"]').setValue('Evening stretch');
    await selectOption('[data-testid="plan-calendar"]', 'home');
    await expect(pop).toHaveText(expect.stringContaining('Saves in Calendar only.'));
    await pop.$('[data-testid="block-save"]').click();
    await expect($('[data-testid="cal-plan"][title*="Evening stretch"]')).toBeDisplayed();
    await screenshot('calendar-only-icloud-block');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await $('[data-testid="open-settings"]').click(); await section('calendar');
    await expect(only).toBeSelected();
    await only.click(); await save();
  });

  it('copies selected calendar occurrences only when a daily note is created', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await section('calendar');
    const source = '[aria-label="Import from Google · Work"]';
    await $(source).click();
    await selectOption('[aria-label="Other event titles in Google · Work"]', 'sport');
    await $('.import-exclusions:not(.calendar-only-categories) summary').click();
    await $('[aria-label="Exclude routine"]').click();
    await save();
    await screenshot('calendar-daily-note-import');
    const empty = '[data-testid="calendar-day"]:not(.has-note):not(.is-outside)';
    for (let i = 0; i < 24 && !await $(empty).isExisting(); i++) await $('[data-testid="calendar-next"]').click();
    const date = await $(empty).getAttribute('data-date');
    if (!date) throw new Error('Expected a day without a note');
    await browser.execute(async (date) => {
      const api = (window as unknown as { __TAURI__: { core: { invoke: (cmd: string, args: unknown) => Promise<unknown> } } }).__TAURI__.core;
      const start = Date.parse(date + 'T12:00:00');
      for (const [calendar, title] of [['work', 'Weekly swim'], ['work', 'routine'], ['home', 'Other appointment']]) {
        await api.invoke('calendar_create', { event: { calendar, title, start, end: start + 3600000 } });
      }
    }, date);
    const cell = `[data-testid="calendar-day"][data-date="${date}"]`;
    await $(cell).click();
    const day = $('[data-testid="periodic"]');
    await expect(day).toBeDisplayed();
    const path = await day.getAttribute('data-path');
    if (!path) throw new Error('The created daily note did not open');
    const contents = readFileSync(join(root, path), 'utf8');
    expect(contents).toContain('- [ ] #daily/sport — Weekly swim');
    expect(contents).not.toContain('Other appointment');
    expect(contents).not.toContain('#daily/routine');
    await $(cell).click();
    expect(readFileSync(join(root, path), 'utf8')).toBe(contents);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`]);
    await $('[data-testid="open-calendar"]').click();
    const block = `[data-testid="cal-col"][data-date="${date}"] [data-testid="cal-plan"][title*="Weekly swim"]`;
    await $('[data-testid="cal-mode-week"]').click();
    for (let i = 0; i < 110 && !await $(`[data-testid="cal-col"][data-date="${date}"]`).isExisting(); i++) {
      const shown = await $('[data-testid="cal-view"]').getAttribute('data-start');
      await $(`[data-testid="cal-${shown && shown > date ? 'prev' : 'next'}"]`).click();
    }
    await $(block).waitForDisplayed();
    // Overlapping fixtures have narrow lanes. Activate the named block’s own title.
    await clickInPage(`${block} .cal-block-title`);
    await expect($('[data-testid="edit-task-text"]')).toHaveValue('Weekly swim');
    await $('[data-testid="edit-task"] input[type="checkbox"]').click();
    await $('[data-testid="edit-task"]').$('button=+15').click();
    await screenshot('calendar-imported-occurrence-task');
    await $('[data-testid="edit-task-close"]').click();
    await expect($(block)).toHaveText(expect.stringContaining('✓'));
    expect(readFileSync(join(root, path), 'utf8')).toContain('- [x] #daily/sport — Weekly swim [minutes::15]');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`]);
  });

});
