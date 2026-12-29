import { $, $$, browser, expect } from '@wdio/globals';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { snapshotVault, diffSnapshots } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { prepareWindow, reloadWindow, screenshot } from '../support';

const parent = dirname(vaultCopy());
const vault = join(parent, 'business-vault');
const fixtures = join(parent, 'project-fixtures');
const original = snapshotVault(vault);
const source = snapshotVault(join(fixtures, 'Atlas'));
const tab = (section: string) => $('[data-testid="project-tab-' + section + '"]');
const submit = () => $('.biz-sheet footer .is-primary');
const noChange = () => {
  expect(diffSnapshots(original, snapshotVault(vault))).toEqual([]);
  expect(diffSnapshots(source, snapshotVault(join(fixtures, 'Atlas')))).toEqual([]);
};

describe('Life and Business on the same Mac', () => {
  before(prepareWindow);

  it('links separate projects in place and preserves the Life workspace and the project brief across a restart', async () => {
    await $('[data-testid="workspace-business"]').click();
    await expect($('[data-testid="project-empty"]')).toBeDisplayed();
    await screenshot('260-business-empty');
    await $('[data-testid="new-project"]').click();
    await $('[data-testid="link-folders"]').click();
    await expect($$('[data-testid="project-card"]')).toBeElementsArrayOfSize(2);
    await screenshot('261-business-projects');
    await $('[aria-label="Open Atlas"]').click();
    await expect($$('[data-testid="project-instruction"]')).toBeElementsArrayOfSize(2);
    await $('.biz-title').$('button=Edit').click();
    await $('.biz-fields textarea').setValue('Make a local research app.');
    await submit().click();
    await expect($('.biz-brief')).toHaveText(expect.stringContaining('Make a local research app.'));
    await screenshot('262-business-overview');
    await $('[data-testid="workspace-life"]').click();
    await expect($('.biz')).not.toBeExisting();
    await expect($('.sidebar')).toBeDisplayed();
    await reloadWindow();
    await $('[data-testid="workspace-business"]').click();
    await $('[aria-label="Open Atlas"]').click();
    await expect($('.biz-brief')).toHaveText(expect.stringContaining('Make a local research app.'));
    noChange();
  });

  it('previews a question without granting ongoing agent access and links a separate file', async () => {
    await tab('context').click();
    await $('[aria-label="Read AGENTS.md"]').click();
    await expect($('.biz-preview')).toHaveText('Use the test vault. Do not execute project commands.');
    await screenshot('263-project-instructions');
    await $('.biz-sheet footer').$('button=Ask…').click();
    await $('.biz-sheet textarea').setValue('What is next?');
    await submit().click();
    await expect($$('.biz-reference')).toBeElementsArrayOfSize(2);
    await expect(submit()).toHaveText('Send to Codex');
    await screenshot('264-project-question');
    await submit().click();
    await expect($('[data-testid="project-answer"]')).toHaveText('The project brief sets the next step.');
    await $('.biz-sheet footer').$('button=Done').click();
    await expect($('.biz-subtitle')).toHaveText(expect.stringContaining('Private'));
    await tab('sources').click();
    await $('.biz-heading .biz-btn').click();
    await $('[data-testid="link-files"]').click();
    await expect($$('.biz-location')).toBeElementsArrayOfSize(2);
    await screenshot('265-project-sources');
    await tab('context').click();
    await expect($('[aria-label="Read Outline.md"]')).toBeDisplayed();
    noChange();
  });

  it('copies a reviewed skill with references and refuses a conflicting second copy', async () => {
    const target = join(fixtures, 'Studio');
    const before = snapshotVault(target);
    await tab('plugins').click();
    await expect($('[data-testid="project-plugin"]')).toHaveText(expect.stringContaining('studio'));
    await screenshot('266-project-plugins');
    await tab('skills').click();
    await expect($('[aria-label="Copy report"]')).toBeDisplayed();
    await screenshot('267-project-skills');
    await $('[aria-label="Copy report"]').click();
    await $('.biz-nav[title="Studio"]').click();
    await $('.biz-clipboard .biz-link').click();
    await submit().click();
    await expect($$('.biz-file-list code')).toBeElementsArrayOfSize(2);
    await screenshot('268-project-copy');
    expect(existsSync(join(target, '.agents'))).toBe(false);
    await submit().click();
    await expect($('.biz-alert')).toHaveText(expect.stringContaining('Copied to Studio'));
    const added = ['.agents/skills/report/SKILL.md', '.agents/skills/report/references/example.md'];
    expect(diffSnapshots(before, snapshotVault(target)).sort()).toEqual(added.map(path => 'added: ' + path));
    for (const file of added) expect(readFileSync(join(target, file))).toEqual(readFileSync(join(fixtures, 'Atlas', file)));
    const once = snapshotVault(target);
    await $('.biz-nav[title="Atlas"]').click();
    await tab('skills').click();
    await $('[aria-label="Copy report"]').click();
    await $('.biz-nav[title="Studio"]').click();
    await $('.biz-clipboard .biz-link').click();
    await submit().click();
    await expect($('.biz-sheet [role=alert]')).toHaveText(expect.stringContaining('Nothing was replaced'));
    expect(diffSnapshots(once, snapshotVault(target))).toEqual([]);
    await $('.biz-sheet [aria-label="Close"]').click();
    await $('[aria-label="Clear copied item"]').click();
    await $('[data-testid="global-projects"]').click();
    await expect($('[aria-label="Read global-check"]')).toBeDisplayed();
    await browser.setWindowSize(720, 512);
    await screenshot('269-project-global-compact');
    expect(await browser.execute(() => {
      const area = document.querySelector('.biz-scroll')!;
      return area.scrollWidth <= area.clientWidth;
    })).toBe(true);
    await browser.setWindowSize(1280, 820);
    noChange();
  });
});
