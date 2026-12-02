import { $, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { vaultCopy } from '../paths';
import { prepareWindow, screenshot } from '../support';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';

const parent = realpathSync(dirname(vaultCopy()));
const work = join(parent, 'Field Notes');
const original = join(parent, 'Reading Room');
const renamed = join(parent, 'Reading Archive');
const note = 'Switch check.md';
const panel = () => $('[data-testid="vault-manager"]');

async function fileMenu(command: string) {
  await browser.execute((id) => {
    const tauri = (window as unknown as { __TAURI__: { event: { emit: (name: string, payload: string) => Promise<void> } } }).__TAURI__;
    return tauri.event.emit('epizen://menu', id);
  }, command);
}

describe('vault manager', () => {
  before(prepareWindow);

  it('shows the File menu destinations, flushes edits into the old vault, and renames a recent folder', async () => {
    writeFileSync(join(work, note), 'First vault\n', { flag: 'wx' });
    writeFileSync(join(original, note), 'Second vault\n', { flag: 'wx' });
    const before = snapshotVault(original);
    await fileMenu('new-vault');
    await expect(panel().$('h2=Create a vault')).toBeDisplayed();
    await expect(panel().$('label=Folder name')).toBeDisplayed();
    await panel().$('button=Cancel').click();
    await expect(panel().$('button*=Reading Room')).toBeDisplayed();
    await screenshot('120-vault-manager');
    await panel().$('[aria-label="Close vaults"]').click();

    // Load the newly added fixture, then type immediately before switching.
    await browser.refresh();
    await prepareWindow();
    await $(`[data-testid="tree-note"][data-path="${note}"]`).click();
    await $('[data-testid="editor"] .cm-content').waitForDisplayed();
    await browser.execute(() => {
      document.querySelector<HTMLElement>('[data-testid="editor"] .cm-content')?.focus();
      document.execCommand('selectAll');
      document.execCommand('insertText', false, 'Saved into the first vault.\n');
    });
    await fileMenu(`recent-vault:${original}`);
    await expect($('[data-testid="sidebar-vault"]')).toHaveText('Reading Room');
    expect(readFileSync(join(work, note), 'utf8')).toContain('Saved into the first vault.');
    expect(diffSnapshots(before, snapshotVault(original))).toEqual([]);

    await fileMenu('open-vault');
    await panel().$('button=Rename…').click();
    await panel().$('input').setValue('Reading Archive');
    await screenshot('121-rename-vault');
    await panel().$('button=Rename Folder').click();
    await expect($('[data-testid="sidebar-vault"]')).toHaveText('Reading Archive');
    expect(existsSync(original)).toBe(false);
    expect(diffSnapshots(before, snapshotVault(renamed))).toEqual([]);

    await fileMenu(`recent-vault:${work}`);
    await expect($('[data-testid="sidebar-vault"]')).toHaveText('Field Notes');
    await expect($('[data-path="Switch check.md"]:is([data-testid="note"],[data-testid="note-editor"])')).toBeDisplayed();
  });
});
