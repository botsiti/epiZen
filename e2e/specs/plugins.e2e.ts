import { $, browser, expect } from '@wdio/globals';
import { CORE_PLUGINS } from '../../src/lib/pluginCatalog';
import type { StoredWorkspace } from '../../src/lib/tabs';
import { dirname, join } from 'node:path';
import { snapshotVault, diffSnapshots } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { openFolders, openNote, prepareWindow, reloadWindow, screenshot, scrollIntoView, selectOption, showReviewYear, showTab } from '../support';
const root = join(dirname(vaultCopy()), 'plugins-vault');
const DAY = 'Journal/24.11.2026.md';
async function save() { await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved'); }
async function toggle(name: string) { await $(`[aria-label="Enable ${name}"]`).click(); }

// A mounted workspace can still be one complete viewport below the window.
// Check hit testing before a WebDriver click can scroll the targets into view.
async function checkBusinessSwitch(capture: string) {
  await $('[data-testid="workspace-business"]').click();
  await $('[data-testid="new-project"]').waitForExist();
  await browser.waitUntil(() => browser.execute(() => {
    const workspace = document.querySelector('[data-testid="business-workspace"]')?.getBoundingClientRect();
    return workspace?.top === 0 && workspace.bottom === window.innerHeight && ['workspace-life', 'new-project'].every(id => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
  }), { timeoutMsg: 'Business did not cover the viewport with a clickable Life switch and project action' });
  await screenshot(capture);
  await $('[data-testid="workspace-life"]').click();
  await expect($('[data-testid="settings"]')).toBeDisplayed();
}

describe('a Markdown core with optional workflows', () => {
  before(prepareWindow);
  it('starts without workflows and enables only selected plugins without changing notes', async () => {
    const before = snapshotVault(root);
    await expect($('[data-testid="markdown-home"]')).toBeDisplayed();
    for (const id of ['calendar', 'open-library', 'open-habits', 'open-statistics', 'open-graph']) await expect($(`[data-testid="${id}"]`)).not.toBeExisting();
    await screenshot('200-markdown-core');
    await openFolders('Journal'); await openNote(DAY);
    await expect($('[data-testid="periodic"]')).not.toBeExisting();
    await $('[data-testid="open-settings"]').click();
    await expect($('.preferences-heading h2')).toHaveText('Core Plugins');
    const entries = $$('.plugin-item[data-plugin]');
    await expect(entries).toBeElementsArrayOfSize(CORE_PLUGINS.length);
    const ids = await browser.execute(() => Array.from(document.querySelectorAll<HTMLElement>('.plugin-item[data-plugin]'), item => item.dataset.plugin));
    expect(ids.sort()).toEqual(CORE_PLUGINS.map(plugin => plugin.id).sort());
    await screenshot('201-plugin-catalog');
    for (const name of ['Homepage', 'Periodic notes', 'Check-ins', 'Habits', 'CBT', 'Statistics']) await toggle(name);
    await $('[aria-label="Configure Check-ins"]').click();
    for (const name of ['Energy', 'Focus', 'Social']) await $(`.plugin-checks input[aria-label="${name}"]`).click();
    await scrollIntoView('[data-plugin="checkins"]');
    await screenshot('202-check-in-preferences');
    await save();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await openFolders('Journal'); await openNote(DAY); await showTab('Overview');
    await expect($('[data-testid="check-in"] [data-metric="mood"]')).toBeDisplayed();
    await expect($('[data-testid="check-in"] [data-metric="sleep"]')).toBeDisplayed();
    for (const key of ['energy', 'focus', 'soc']) await expect($(`[data-testid="check-in"] [data-metric="${key}"]`)).not.toBeExisting();
    await expect($('[data-testid="tab"][data-tab="CBT"]')).toBeDisplayed();
    await expect($('[data-testid="tab"][data-tab="Stream"]')).not.toBeExisting();
    await screenshot('203-custom-daily-note');
  });
  it('hides disabled CBT, habits and check-ins, preserving historical averages and all Markdown', async () => {
    const before = snapshotVault(root);
    await showTab('CBT');
    await $('[data-testid="open-settings"]').click();
    for (const name of ['CBT', 'Habits', 'Check-ins']) await toggle(name);
    await save();
    await openFolders('Journal'); await openNote(DAY);
    await expect($('[data-testid="tab"][data-tab="Overview"]')).toHaveAttribute('aria-selected', 'true');
    for (const name of ['CBT', 'Habits']) await expect($(`[data-testid="tab"][data-tab="${name}"]`)).not.toBeExisting();
    await expect($('[data-testid="check-in"]')).not.toBeExisting();
    await expect($('[data-testid="open-habits"]')).not.toBeExisting();
    await screenshot('204-daily-without-optional-blocks');
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-summaries"]').click();
    await showReviewYear(2026);
    const november = $('[data-month="2026-11"]');
    await expect(november.$('[data-metric="focus"]')).toHaveText('Focus3.67');
    await expect(november.$('[data-metric="energy"]')).not.toBeExisting();
    await expect($('[data-month="2026-12"] [data-metric="focus"]')).not.toBeExisting();
    await scrollIntoView('[data-month="2026-11"]');
    await screenshot('205-sparse-month-statistics');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await reloadWindow();
    await $('[data-testid="open-settings"]').click();
    await expect($('[aria-label="Enable CBT"]')).not.toBeSelected();
    await toggle('Periodic notes'); await save();
    await expect($('[data-testid="calendar"]')).not.toBeExisting();
    await openFolders('Journal'); await openNote(DAY);
    await expect($('[data-testid="periodic"]')).not.toBeExisting();
    await screenshot('206-periodic-as-markdown');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });
  it('saves per-plugin display choices, applies them to screens and retains them after reload', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await toggle('Habits');
    await $('[aria-label="Configure Habits"]').click();
    await selectOption('[aria-label="Habits layout"]', 'compact');
    await selectOption('[aria-label="Habits default view"]', 'History');
    await $('label=Today’s progress').$('input').click();
    await screenshot('225-plugin-habits-display');
    await $('[aria-label="Configure Statistics"]').click();
    await selectOption('[aria-label="Statistics default view"]', 'Yearly');
    await $('label=Focus activity map').$('input').click();
    await $('[aria-label="Configure Periodic notes"]').click();
    await selectOption('[aria-label="Periodic notes default view"]', 'Tasks');
    await save();
    await $('[data-testid="open-habits"]').click();
    await expect($('[data-testid="open-habits"]')).toHaveAttribute('aria-current', 'page');
    await expect($('[data-plugin-display="habits"]')).toHaveAttribute('data-density', 'compact');
    await expect($('[aria-label="Habit collection"]').$('button*=History')).toHaveAttribute('aria-pressed', 'true');
    await expect($('.habits-today')).not.toBeExisting();
    await screenshot('226-plugin-habits-compact');
    await $('[data-testid="open-statistics"]').click();
    await expect($('[aria-label="Focus period"]').$('button=Yearly')).toHaveAttribute('class', expect.stringContaining('is-on'));
    await openFolders('Journal'); await openNote(DAY);
    await expect($('[data-testid="tab"][data-tab="Tasks"]')).toHaveAttribute('aria-selected', 'true');
    await reloadWindow();
    await $('[data-testid="open-settings"]').click();
    await $('[aria-label="Configure Habits"]').click();
    await expect($('[aria-label="Habits layout"]')).toHaveAttribute('data-value', 'compact');
    await expect($('[aria-label="Habits default view"]')).toHaveAttribute('data-value', 'History');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });
  it('manages a tracked habit in its plugin settings and keeps the same definition through disable and reload', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="settings-nav-habits"]').click();
    await $('button=Add habit').click();
    await $('[aria-label="Habit name"]').setValue('Take a midday walk');
    await $('button=Save habit').click();
    await $('[aria-label="Archive Take a midday walk"]').waitForDisplayed();
    await screenshot('227-habit-plugin-routine');
    const created = snapshotVault(root);
    expect(diffSnapshots(before, created)).toEqual([expect.stringMatching(/^added: Habits\/Take a midday walk-.*\.md$/)]);
    await toggle('Habits'); await save();
    await expect($('[data-testid="open-habits"]')).not.toBeExisting();
    await reloadWindow();
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-habits"]').click();
    await toggle('Habits'); await save();
    await expect($('[aria-label="Archive Take a midday walk"]')).toBeDisplayed();
    expect(diffSnapshots(created, snapshotVault(root))).toEqual([]);
    await $('[data-testid="open-habits"]').click();
    await $('[aria-label="Habit collection"]').$('button*=Active').click();
    await expect($('.habits-list')).toHaveText(expect.stringContaining('Take a midday walk'));
  });

  it('uses Calendar and Periodic notes independently and restores their integration after reload', async () => {
    const before = snapshotVault(root);
    async function configure(calendar: boolean, periodic: boolean) {
      await $('[data-testid="open-settings"]').click();
      await $('[data-testid="settings-nav-plugins"]').click();
      for (const [name, value] of [['Calendar', calendar], ['Periodic notes', periodic]] as const) {
        const input = $(`[aria-label="Enable ${name}"]`);
        if ((await input.isSelected()) !== value) await input.click();
      }
      await save();
    }
    await configure(true, false);
    await $('[data-testid="open-calendar"]').click();
    await $('[data-testid="cal-mode-day"]').click();
    await expect($('[data-testid="cal-view"]')).toBeDisplayed();
    await expect($('[data-testid="cal-open-day"]')).not.toBeExisting();
    await expect($('[data-testid="cal-new-task"]')).not.toBeExisting();
    await expect($('[data-testid="cal-day-tasks"]')).not.toBeExisting();
    await screenshot('calendar-without-periodic-notes');
    await browser.waitUntil(() => browser.execute(async () => {
      const { core } = (window as unknown as { __TAURI__: { core: { invoke: (cmd: string) => Promise<{ workspace?: StoredWorkspace }> } } }).__TAURI__;
      const { workspace } = await core.invoke('get_settings');
      return workspace?.tabs[workspace.active]?.view.kind === 'calendar';
    }), { timeoutMsg: 'Calendar was not persisted as the active tab before reloading' });
    await reloadWindow();
    await expect($('[data-testid="cal-view"]')).toBeDisplayed();
    await openFolders('Journal'); await openNote(DAY);
    await expect($('[data-testid="periodic"]')).not.toBeExisting();

    await configure(false, true);
    await expect($('[data-testid="open-calendar"]')).not.toBeExisting();
    await openFolders('Journal'); await openNote(DAY); await showTab('Tasks');
    await expect($('[data-testid="periodic"]')).toBeDisplayed();
    await configure(true, true);
    await $('[data-testid="open-calendar"]').click();
    await $('[data-testid="cal-mode-day"]').click();
    await expect($('[data-testid="cal-open-day"]')).toBeDisplayed();
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('persists whole-app glass and restores solid appearance', async () => {
    await browser.execute(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true, cancelable: true })));
    await $('[data-testid="settings-nav-appearance"]').click();
    await $('[aria-label="Liquid glass"]').click();
    await $('button=Test aurora').click();
    await $('button=Still').click();
    await $('.appearance-form .preferences-local-action [role="status"]').waitForDisplayed();
    await browser.waitUntil(async () => browser.execute(() => document.documentElement.dataset.appearance === 'glass'));
    await browser.waitUntil(() => browser.execute(() => document.querySelector<HTMLCanvasElement>('.workspace-wallpaper canvas')?.width === 64));
    await screenshot('228-app-appearance');
    await reloadWindow();
    await expect($('html')).toHaveAttribute('data-appearance', 'glass');
    await $('[data-testid="settings-nav-appearance"]').click();
    await expect($('button=Test aurora')).toHaveAttribute('aria-pressed', 'true');
    await checkBusinessSwitch('228-business-wallpaper');
    await $('button=Window material').click();
    await browser.waitUntil(() => browser.execute(() => !document.querySelector('.workspace-wallpaper')));
    await checkBusinessSwitch('228-business-glass');
    await $('[aria-label="Solid"]').click();
    await $('.appearance-form .preferences-local-action [role="status"]').waitForDisplayed();
    await browser.waitUntil(async () => browser.execute(() => document.documentElement.dataset.appearance === 'solid'));
    const ambient = $('[aria-label="Animated ambient background"]');
    await ambient.click();
    await expect($('html')).toHaveAttribute('data-ambient', 'true');
    await checkBusinessSwitch('228-business-ambient');
    await ambient.click();
    await expect($('html')).toHaveAttribute('data-ambient', 'false');
  });
});
