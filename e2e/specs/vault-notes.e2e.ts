import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';
import { DEMO_VAULT, vaultCopy } from '../paths';
import {
  clickAs,
  clickCanvas,
  clickInPage,
  closeOtherTabs,
  foldersOf,
  followLink,
  frontTab,
  nextFrame,
  openFolders,
  openNote,
  openPanel,
  pinTab,
  pointAtNode,
  prepareWindow,
  pressCommand,
  replaceEditorText,
  revealTreeRow,
  screenshot,
  scrollIntoView,
  setRightSidebar,
  showMonth,
  showReviewYear,
  tabTitles,
  typeInEditor,
  waitForNote,
  workspaceTabs,
} from '../support';

async function editFilename(value: string, field = 'note-title-input', submit = true) {
  const selector = `[data-testid="${field}"]`;
  await $(selector).waitForDisplayed();
  await browser.execute((css, name) => {
    const node = document.querySelector<HTMLElement>(css)!;
    node.focus({ preventScroll: true });
    window.getSelection()!.selectAllChildren(node);
    document.execCommand('insertText', false, name);
  }, selector, value);
  if (submit) await browser.execute((css) => {
    document.querySelector(css)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  }, selector);
}

const DAYS = 'Calendar/2026/days 2026';
const title = () => $('[data-testid="note-title"]');
const ALBUM = 'Rating/music/Glasshouse Weather.md';
const FILM = 'Rating/kino/The Lighthouse Accountant.md';
let deletedFileActionNote: string | undefined;
const INBOX = 'Inbox idea.md';
const DAY = `${DAYS}/14.08.2026.md`;

/**
 * The tabs a step starts from, whatever the steps before it left: these notes, nothing pinned, the
 * first in the tab in front and each next one opened with ⌘-click, so they stand in this order.
 */
async function startWithTabs(paths: string[], front = 0) {
  await closeOtherTabs();
  for (const [i, path] of paths.entries()) {
    await openFolders(...foldersOf(path));
    if (i === 0) await openNote(path);
    else await clickAs(`[data-testid="tree-note"][data-path="${path}"]`, 'meta');
    await waitForNote(path);
  }
  expect(await tabTitles()).toEqual(paths.map((path) => path.replace(/^.*\//, '').replace(/\.md$/, '')));
  await workspaceTabs()[front]?.click();
  await waitForNote(paths[front] ?? '');
}

describe('the demo vault (notes, workspace and graph)', () => {
  before(async () => {
    await prepareWindow();
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('opens on the home screen', async () => {
    await expect($('[data-testid="vault-name"]')).toHaveText('demo-vault');
    await expect($('[data-testid="home"]')).toHaveText(expect.stringContaining('119 notes · 12 folders · 46 images'));
    await expect($('[data-testid="today-create"]')).toBeDisplayed();
    await expect($('[data-testid="recent-library"]')).toBeDisplayed();
    expect(await $$('[data-testid="recent-library"] [data-testid="media-kind-badge"]').length).toBe(10);
    expect(await $$('[data-testid="recent-library"] [data-testid="cover-card"]').length).toBeLessThanOrEqual(10);
    // Life XP is the demo's 60 days (12,296 XP) plus its quests, less what open quests have lost
    // by today's date, so it moves with the clock; src/lib/home.test.ts and quests.test.ts pin the sums.
    await expect($('[data-testid="hero-title"]')).toHaveText(expect.stringMatching(/^Level \d+$/));
    await expect($('[data-testid="hero-stats"]')).toHaveText(expect.stringContaining('Life XP'));
    await expect($('[data-testid="memento"]')).toHaveText(expect.stringContaining('Add your birth date in Homepage settings'));
    await expect($('[data-testid="tree-folder"][data-path="Templates"]')).not.toBeExisting();
    await screenshot('03-home');
    await scrollIntoView('[data-testid="spheres"]');
    const sphere = $('[data-testid="spheres"] [data-sphere="Personal Growth"] button');
    await sphere.click();
    await expect(sphere).toHaveAttribute('aria-pressed', 'true');
    await expect($('.sphere-milestone')).toHaveText(expect.stringContaining('XP to Lv'));
    await scrollIntoView('[data-testid="spheres"]');
    await nextFrame();
    await screenshot('34-home-spheres');
    const chart = $('[data-testid="spheres"] .sphere-views');
    await chart.$('button=Progress').click();
    await expect(sphere).toHaveAttribute('aria-pressed', 'true');
    await expect($('.sphere-rings')).toHaveAttribute('aria-label', expect.stringContaining('Personal Growth progress'));
    await expect(sphere.$('.sphere-percent')).toHaveText(expect.stringContaining('%'));
    await scrollIntoView('[data-testid="spheres"]');
    await nextFrame();
    await screenshot('34-home-spheres-progress');
    await chart.$('button=Balance').click();
    await expect(sphere).toHaveAttribute('aria-pressed', 'true');
    await expect($('.sphere-map')).toHaveAttribute('aria-label', expect.stringContaining('shared scale'));
    await scrollIntoView('[data-testid="recent-library"]');
    await nextFrame();
    await screenshot('36-home-shelves');
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
  });

  it('edits the note title in place and leaves the vault unchanged on Escape', async () => {
    const before = snapshotVault(vaultCopy());
    await openNote('00. Home 2026.md');
    await nextFrame();
    const position = () => browser.execute(() => [window.scrollY, document.querySelector('.main')!.scrollTop]);
    const original = await position();
    await editFilename('Tentative title', 'note-title-input', false);
    await expect($('[data-testid="note-title-input"]')).toBeFocused();
    await expect($('[role="dialog"]')).not.toBeExisting();
    await expect(title()).toHaveText('Tentative title');
    expect(await position()).toEqual(original);
    await screenshot('03-rename-note');
    await browser.keys('Escape');
    await expect(title()).toHaveText('00. Home 2026');
    expect(await position()).toEqual(original);
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('folds a note outline and jumps to a nested heading without editing the note', async () => {
    const before = snapshotVault(vaultCopy());
    await openNote('00. Home 2026.md');
    await setRightSidebar(true);
    const toggle = $('[data-testid="right-sidebar-outline-toggle"]');
    await toggle.click();
    const rating = $('[data-testid="outline-heading"][data-line="7"]');
    await expect(rating).toHaveText('Rating');
    await $('.note-outline [aria-label="Collapse 2026"]').click();
    await expect(rating).not.toBeExisting();
    await $('.note-outline [aria-label="Expand 2026"]').click();
    await rating.click();
    await expect(rating).toHaveAttribute('aria-current', 'location');
    await screenshot('03-note-outline');
    await toggle.click();
    await setRightSidebar(false);
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('opens a fixed calendar year from Home with the yearly library, activity and monthly notes', async () => {
    const before = snapshotVault(vaultCopy());
    const tabs = await tabTitles();
    await clickAs('[data-testid="open-year"]', 'meta');
    await $('[data-testid="year-dashboard"]').waitForDisplayed();
    await showReviewYear(2026, 'review');
    await expect(frontTab()).toHaveAttribute('data-title', '2026 · Year in review');
    await expect($('.year-totals').$('button*=Days written').$('strong')).toHaveText('60');
    expect(await $$('[data-testid="summary-month"]').length).toBe(12);
    expect(await $$('.activity-dot').length).toBe(365);
    await expect($('.activity-dot[data-date="2026-12-31"]')).toBeExisting();
    await screenshot('03-year-overview');
    await $('.year-index').$('button=Statistics').click();
    await nextFrame();
    const more = $('#year-statistics button.year-more-focus');
    await expect(more).toHaveText(expect.stringContaining('View more'));
    const averages = $('#year-statistics .year-averages');
    await expect(averages.$('thead')).toHaveText(expect.stringContaining('Jan'));
    const table = await browser.execute(() => {
      const body = document.querySelector('#year-statistics .year-averages tbody')!;
      return {
        columns: Array.from(body.querySelectorAll('tr'), row => row.querySelectorAll('td').length),
        values: Array.from(body.querySelectorAll('td[data-status]'), cell => cell.textContent),
      };
    });
    expect(table.columns.length).toBeGreaterThan(1);
    expect(table.columns.every(count => count === 13)).toBe(true);
    expect(table.values).toContainEqual(expect.stringMatching(/\d/));
    await screenshot('03-year-statistics');
    await more.click();
    const ranking = $('dialog.year-ranking');
    await expect(ranking).toBeDisplayed();
    expect(await ranking.$$('.year-ranking-list li').length).toBeGreaterThan(1);
    const first = ranking.$('.year-ranking-list li');
    await expect(first).toHaveText(expect.stringMatching(/\d+[hm]/));
    await expect(first).toHaveText(expect.stringMatching(/\d[\d.,]*%/));
    await screenshot('03-year-focus-ranking');
    await ranking.$('button[aria-label="Close focus ranking"]').click();
    await expect(ranking).not.toBeDisplayed();
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
    await scrollIntoView('.year-index');
    await $('.year-index').$('button*=Library').click();
    await nextFrame();
    await expect($(`.year-library [data-path="${ALBUM}"]`)).toBeDisplayed();
    await screenshot('03-year-library');
    await browser.setWindowSize(800, 820);
    await scrollIntoView('.year-heading');
    expect(await browser.execute(() => document.querySelector('.app')!.scrollWidth <= window.innerWidth)).toBe(true);
    await screenshot('03-year-narrow');
    await browser.setWindowSize(720, 700);
    await nextFrame();
    expect(await browser.execute(() => document.querySelector('.app')!.scrollWidth <= window.innerWidth)).toBe(true);
    await screenshot('03-year-minimum-width');
    await browser.setWindowSize(1280, 820);
    await frontTab().$('[data-testid="tab-close"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
    expect(await tabTitles()).toEqual(tabs);
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
  });

  it('opens an album from its cover on the home screen', async () => {
    const cover = $('[data-testid="recent-library"] [data-testid="cover-card"]');
    const name = await cover.$('.cover-title').getText();
    await cover.click();
    await expect(title()).toHaveText(name);
  });

  it('opens a note in the editor and leaves it as it was when nothing is typed', async () => {
    await openFolders(...foldersOf(DAY));
    await openNote(`${DAYS}/14.08.2026.md`);
    await $('[data-testid="edit-note"]').click();
    // Waiting on the editor's text would scroll it into view, past the title.
    await $('[data-testid="note-editor"]').waitForDisplayed();
    await expect($('[data-testid="note-editor"]')).toHaveAttribute('data-editing-mode', 'live');
    await expect($('[data-testid="preview"]')).not.toBeExisting();
    // Reading the preview's text scrolls it into view; show the editor as it opens.
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
    await screenshot('11-editor');
    await $('[data-testid="edit-done"]').click();
    await $('[data-testid="periodic"]').waitForDisplayed();
  });

  it('creates a new note and saves what is typed into it', async () => {
    // From the home screen a new note goes to the top of the vault.
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="new-note-button"]').click();
    await $('[data-testid="new-note-name"]').setValue('Inbox idea');
    await expect($('[data-testid="new-note-folder"]')).toHaveValue('');
    await screenshot('12-new-note');
    await $('[data-testid="new-note-create"]').click();
    await $('[data-testid="editor"] .cm-content').waitForDisplayed();
    await $('.format-edge').moveTo();
    await $('[aria-label="Highlight colors"]').click();
    const mint = $('.format-palette button[aria-label="Highlight · Mint"]');
    await mint.click();
    const saved = () => readFileSync(join(vaultCopy(), 'Inbox idea.md'), 'utf8');
    await browser.waitUntil(() => saved() === '<span style="background:#affad1"></span>', {
      timeout: 5000, timeoutMsg: 'the toolbar did not save the selected highlight color',
    });
    await expect($('[data-testid="editor"] .cm-content')).not.toHaveText(expect.stringContaining('<span'));
    await $('.format-edge').moveTo();
    await $('[aria-label="Highlight colors"]').click();
    await mint.click();
    // Saving an unchanged document must leave autosave ready for the next edit.
    await browser.waitUntil(() => saved() === '');
    await expect($('[data-testid="save-state"]')).toHaveText('Saved');
    await pressCommand('s', { target: '[data-testid="editor"] .cm-content' });
    // Highlights appear as soon as their closing markup is typed.
    const highlights = '==A quiet thought== and <mark style="background: #FFF3A3A6;">a warm highlight</mark> and <font color="#00b050">green words</font>\n<span style="background:#b1ffff">Знать наизусть</span> — ф<sup></sup>акт, <u>действие</u>\n\n';
    const draft = highlights + 'Hello from Epizen, see [[Someday maybe]] and [[Glass';
    await typeInEditor(draft);
    await browser.waitUntil(() => saved() === draft, {
      timeout: 5000, timeoutMsg: 'typing after Command-S did not autosave to Inbox idea.md',
    });
    const preview = $('[data-testid="editor"] .cm-content');
    await expect(preview.$$('mark')[0]).toHaveText('A quiet thought');
    await expect(preview.$$('mark')[1]).toHaveText('a warm highlight');
    await expect(preview.$('span.cm-note-study')).toHaveText('green words');
    await expect(preview.$$('mark')[2]).toHaveText('Знать наизусть');
    await expect(preview.$('u')).toHaveText('действие');
    await expect(preview).toHaveText(expect.stringContaining('факт'));
    await screenshot('13a-live-highlights');
    const suggestion = $('.cm-tooltip-autocomplete li');
    await suggestion.waitForDisplayed();
    await expect(suggestion).toHaveText(expect.stringContaining('Glasshouse Weather'));
    await screenshot('13-link-autocomplete');
    // CodeMirror picks a suggestion on mousedown, which this driver's click doesn't send.
    await browser.execute(() => {
      document.querySelector('.cm-tooltip-autocomplete li')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    const typed = highlights + 'Hello from Epizen, see [[Someday maybe]] and [[Glasshouse Weather]]';
    await browser.waitUntil(() => saved() === typed, { timeout: 5000, timeoutMsg: 'the link was never completed and saved' });
    await expect($('[data-testid="save-state"]')).toHaveText('Saved');
    await expect(preview).toHaveText(expect.stringContaining('Hello from Epizen'));

    // Deliver image bytes to WebKit without touching the computer's clipboard.
    const png = readFileSync(join(process.cwd(), 'test/fixtures/lookup/cover-1.png'));
    await browser.execute((payload) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(payload), c => c.charCodeAt(0))], 'screenshot.png', { type: 'image/png' }));
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', { value: transfer });
      document.querySelector('.cm-content')!.dispatchEvent(paste);
    }, png.toString('base64'));
    const image = '.cm-content .note-image-controls img';
    await browser.waitUntil(() => browser.execute(css => document.querySelector<HTMLImageElement>(css)?.naturalWidth === 240, image));
    await browser.waitUntil(() => saved().includes('![[_attachments/pasted-'));
    const attachment = join(vaultCopy(), /!\[\[(_attachments\/pasted-[\w-]+\.png)\]\]/.exec(saved())![1]!);
    expect(readFileSync(attachment).equals(png)).toBe(true);
    await scrollIntoView(image);
    await $('[data-testid="image-resize-handle"]').click();
    await screenshot('13b-pasted-image');
    await $('.note-image-menu').$('button=50%').click();
    await browser.waitUntil(() => saved().includes('|120]]'));
    await $('[data-testid="image-resize-handle"]').click();
    await $('.note-image-menu').$('button=Remove image').click();
    await browser.waitUntil(() => !existsSync(attachment) && !saved().includes('pasted-'));

    // CodeMirror must hit the correct line even below two rendered block widgets.
    const passage = 'Noticed the first crocuses.';
    const sample = `---\nproject: Garden\n---\n\n> [!note] Keep in mind\n> Friday at the studio.\n\n${passage}\nBack to the studio.`;
    await replaceEditorText(sample);
    await browser.waitUntil(() => saved() === sample);
    await $('.cm-lp-properties').waitForDisplayed();
    await $('.cm-callout-card').waitForDisplayed();
    await nextFrame();
    await browser.execute((target) => {
      const line = Array.from(document.querySelectorAll('.cm-line')).find(el => el.textContent === target)!;
      const box = line.getBoundingClientRect();
      const options = { bubbles: true, cancelable: true, button: 0, detail: 3, clientX: box.x + 54, clientY: box.y + 13, view: window };
      line.dispatchEvent(new MouseEvent('mousedown', { ...options, buttons: 1 }));
      line.dispatchEvent(new MouseEvent('mouseup', options));
    }, passage);
    expect(await browser.execute(() => window.getSelection()?.toString().trim())).toBe(passage);
    const highlightKey = (digit: string) => browser.execute((key) => {
      document.querySelector('.cm-content')!.dispatchEvent(new KeyboardEvent('keydown', {
        key, code: 'Digit' + key, altKey: true, bubbles: true, cancelable: true,
      }));
    }, digit);
    await highlightKey('3');
    await browser.waitUntil(() => saved() === sample.replace(passage, `<span style="background:#abcfff">${passage}</span>`));
    await expect(preview.$('mark')).toHaveText(passage);
    await screenshot('13b-highlighter-sentence');
    await highlightKey('0');
    await browser.waitUntil(() => saved() === sample);
    await replaceEditorText(typed);
    await browser.waitUntil(() => saved() === typed);
    await revealTreeRow('[data-testid="tree-note"][data-path="Inbox idea.md"]');
    await $('[data-testid="edit-done"]').click();
    await expect($('[data-testid="note"] .note-body mark')).toHaveText('A quiet thought');
    await expect($('[data-testid="note"] .note-body u')).toHaveText('действие');
  });

  it('explains a link to a note that does not exist, and creates nothing', async () => {
    const before = snapshotVault(vaultCopy());
    await followLink('Someday maybe');
    const missing = $('[data-testid="missing-note"]');
    try {
      await expect(missing.$('p')).toHaveText('No note has this name.');
      expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
      await screenshot('17-missing-note');
    } finally {
      await missing.$('button').click();
    }
  });

  it('lists the notes that link to a note in the right sidebar, not under the note', async () => {
    await followLink('Glasshouse Weather');
    await expect(title()).toHaveText('Glasshouse Weather');
    await expect($('main [data-testid="backlinks"]')).not.toBeExisting();
    await expect($('[data-testid="right-sidebar"]')).not.toBeExisting();
    await $('[data-testid="right-sidebar-toggle"]').click();
    const sidebar = $('[data-testid="right-sidebar"]');
    await expect(sidebar).toHaveAttribute('data-note', ALBUM);
    const backlinks = sidebar.$('[data-testid="backlinks"]');
    await expect(backlinks).toHaveText(expect.stringContaining('Inbox idea'));
    await expect(backlinks).toHaveText(expect.stringContaining('08.26 RPG'));
    await expect($('[data-testid="right-sidebar-toggle"]')).toHaveAttribute('aria-pressed', 'true');
    await screenshot('18-backlinks');
    // ⌥⌘B closes it again.
    await pressCommand('b', { alt: true });
    await expect(sidebar).not.toBeExisting();
  });

  it('reveals a file from a hidden sidebar and opens a vault search result from the keyboard', async () => {
    const before = snapshotVault(vaultCopy());
    await startWithTabs([ALBUM]);
    await pressCommand('3', { control: true });
    await pressCommand('7');
    await expect($('.sidebar')).not.toBeExisting();
    await pressCommand('r', { shift: true });
    await expect($(`[role="tree"] [data-path="${ALBUM}"]`)).toBeFocused();
    await pressCommand('f', { shift: true });
    const finder = $('.vault-search[aria-label="Search in all files"]');
    try {
      await finder.$('input[type="search"]').setValue('Lighthouse Accountant');
      await finder.$(`button[aria-label="${FILM}"]`).waitForDisplayed();
      await nextFrame();
      await screenshot('file-search-results');
      await finder.$(`button[aria-label="${FILM}"]`).click();
    } finally {
      if (await finder.isExisting()) await finder.$('button[aria-label="Show files"]').click();
    }
    await waitForNote(FILM);
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
  });

  it('workspace shortcuts: collapses folders, toggles sidebars and opens useful destinations', async () => {
    const before = snapshotVault(vaultCopy());
    await startWithTabs([ALBUM, FILM]);
    await setRightSidebar(false);
    await pressCommand('3', { control: true });
    expect(await $$('[data-testid="tree-folder"][data-open="true"]').length).toBe(0);
    await waitForNote(ALBUM);
    await openFolders(...foldersOf(ALBUM));
    await pressCommand('7');
    await expect($('.sidebar')).not.toBeExisting();
    await expect($('[data-testid="left-sidebar-toggle"]')).toHaveAttribute('aria-pressed', 'false');
    await pressCommand('9');
    await expect($('[data-testid="right-sidebar"]')).toHaveAttribute('data-note', ALBUM);
    await waitForNote(ALBUM);
    await screenshot('76-shortcuts-sidebars');
    await pressCommand('3', { control: true });
    await pressCommand('7');
    await expect($('.sidebar')).toBeDisplayed();
    expect(await $$('[data-testid="tree-folder"][data-open="true"]').length).toBe(0);
    await openFolders('Rating');
    await expect($('[data-testid="tree-folder"][data-path="Rating/music"]')).toHaveAttribute('data-open', 'false');
    await pressCommand('9');
    await pressCommand('9', { alt: true });
    await waitForNote(FILM);
    await pressCommand('1', { alt: true });
    await waitForNote(ALBUM);
    await pressCommand('n');
    await expect($('h1')).toHaveText('New note');
    // Opening the form alone does not create a note.
    await pressCommand('h', { shift: true });
    await $('[data-testid="home"]').waitForDisplayed();
    await pressCommand('l', { shift: true });
    await $('[data-testid="library"]').waitForDisplayed();
    await pressCommand(',');
    await $('[data-testid="settings"]').waitForDisplayed();
    await $('[data-testid="settings-nav-hotkeys"]').click();
    await scrollIntoView('[data-testid="keyboard-shortcuts"]');
    const filter = $('[data-testid="keyboard-shortcuts"] input');
    await filter.setValue('sidebar');
    await expect($('[data-testid="keyboard-shortcuts"]')).toHaveText(expect.stringContaining('⌘7'));
    await expect($('[data-testid="keyboard-shortcuts"]')).toHaveText(expect.stringContaining('⌘9'));
    await screenshot('77-shortcuts-reference');
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
    await pressCommand('h', { shift: true });
    await closeOtherTabs();
  });

  it('opens a note in a new tab with ⌘-click or a middle click, each tab with its own history', async () => {
    await startWithTabs([ALBUM]);
    await clickAs(`[data-testid="tree-note"][data-path="${INBOX}"]`, 'meta');
    await expect(title()).toHaveText('Inbox idea');
    expect(await tabTitles()).toEqual(['Glasshouse Weather', 'Inbox idea']);
    await expect(frontTab()).toHaveAttribute('data-title', 'Inbox idea');
    // A new tab starts its own history.
    await expect($('[data-testid="tab-back"]')).toBeDisabled();
    // A day of the sidebar's calendar, and a note with the middle button, each right of the tab in front.
    await showMonth('August 2026');
    await clickAs('[data-testid="calendar-day"][data-date="2026-08-14"]', 'meta');
    await expect(title()).toHaveText('14.08.2026');
    await workspaceTabs()[1]?.click();
    await expect(title()).toHaveText('Inbox idea');
    await openFolders(...foldersOf(FILM));
    await clickAs(`[data-testid="tree-note"][data-path="${FILM}"]`, 'middle');
    await waitForNote(FILM);
    expect(await tabTitles()).toEqual(['Glasshouse Weather', 'Inbox idea', 'The Lighthouse Accountant', '14.08.2026']);
    await screenshot('70-tabs-second-tab');
    // The first tab still shows what it showed.
    await workspaceTabs()[0]?.click();
    await expect(title()).toHaveText('Glasshouse Weather');
    // A plain click opens in the tab in front, which can go back to what it showed, and forward again.
    await workspaceTabs()[1]?.click();
    await openFolders(...foldersOf(ALBUM));
    await openNote(ALBUM);
    await expect(frontTab()).toHaveAttribute('data-title', 'Glasshouse Weather');
    await $('[data-testid="tab-back"]').click();
    await expect(title()).toHaveText('Inbox idea');
    await expect($('[data-testid="tab-back"]')).toBeDisabled();
    await $('[data-testid="tab-forward"]').click();
    await expect(title()).toHaveText('Glasshouse Weather');
    await expect($('[data-testid="tab-forward"]')).toBeDisabled();
    expect(await tabTitles()).toEqual(['Glasshouse Weather', 'Glasshouse Weather', 'The Lighthouse Accountant', '14.08.2026']);
  });

  it('pins a tab: it moves left with a pin, ⌘W leaves it, and a plain link click in it opens a new tab', async () => {
    await startWithTabs([ALBUM, FILM, INBOX], 2);
    await clickAs('[data-testid="workspace-tab"][data-title="Inbox idea"]', 'right');
    await $('[data-testid="tab-menu"]').waitForDisplayed();
    await expect($('[data-testid="tab-menu-pin"]')).toHaveText('Pin');
    await $('[data-testid="tab-menu-pin"]').click();
    await expect($('[data-testid="tab-menu"]')).not.toBeExisting();
    expect(await tabTitles()).toEqual(['Inbox idea', 'Glasshouse Weather', 'The Lighthouse Accountant']);
    const pinned = workspaceTabs()[0];
    await expect(pinned).toHaveAttribute('data-pinned', 'true');
    await expect(pinned?.$('[data-testid="tab-pin"]')).toBeDisplayed();
    await expect(pinned?.$('[data-testid="tab-close"]')).not.toBeExisting();
    await expect(frontTab()).toHaveAttribute('data-title', 'Inbox idea');

    await pressCommand('w');
    expect(await tabTitles()).toHaveLength(3);
    await expect(title()).toHaveText('Inbox idea');

    await followLink('Someday maybe');
    await $('[data-testid="missing-note"]').waitForDisplayed();
    expect(await tabTitles()).toEqual(['Inbox idea', 'Someday maybe', 'Glasshouse Weather', 'The Lighthouse Accountant']);
    await expect(frontTab()).toHaveAttribute('data-pinned', 'false');
    await workspaceTabs()[0]?.click();
    await expect(title()).toHaveText('Inbox idea');
    await screenshot('71-tabs-pinned');
  });

  it('closes tabs with ⌘W, the ×, a middle click and the menu, and unpins one', async () => {
    await startWithTabs([INBOX, ALBUM, FILM, DAY], 1);
    await pinTab('Inbox idea');
    await expect(frontTab()).toHaveAttribute('data-title', 'Glasshouse Weather');
    await pressCommand('w');
    // The tab to the right of the one closed comes forward.
    expect(await tabTitles()).toEqual(['Inbox idea', 'The Lighthouse Accountant', '14.08.2026']);
    await expect(frontTab()).toHaveAttribute('data-title', 'The Lighthouse Accountant');
    await frontTab().$('[data-testid="tab-close"]').click();
    await expect(frontTab()).toHaveAttribute('data-title', '14.08.2026');
    await expect(title()).toHaveText('14.08.2026');
    // ⌘T opens a new tab on the home screen.
    await pressCommand('t');
    await $('[data-testid="home"]').waitForDisplayed();
    expect(await tabTitles()).toEqual(['Inbox idea', '14.08.2026', 'Home']);
    await clickAs('[data-testid="workspace-tab"][data-title="14.08.2026"]', 'middle');
    expect(await tabTitles()).toEqual(['Inbox idea', 'Home']);
    await expect(frontTab()).toHaveAttribute('data-title', 'Home');
    await screenshot('72-tabs-closed');

    await workspaceTabs()[0]?.$('[data-testid="tab-pin"]').click();
    await expect(workspaceTabs()[0]).toHaveAttribute('data-pinned', 'false');
    await clickAs('[data-testid="workspace-tab"][data-title="Inbox idea"]', 'right');
    await expect($('[data-testid="tab-menu-pin"]')).toHaveText('Pin');
    await $('[data-testid="tab-menu-close"]').click();
    expect(await tabTitles()).toEqual(['Home']);
    // Closing the last tab leaves a new one on the home screen.
    const last = (await frontTab().getAttribute('data-tab-id')) ?? '';
    await pressCommand('w');
    expect(await tabTitles()).toEqual(['Home']);
    await expect(frontTab()).not.toHaveAttribute('data-tab-id', last);
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('shows the backlinks of the note in front in the right sidebar, and opens one in a new tab', async () => {
    await startWithTabs([ALBUM]);
    await setRightSidebar(true);
    await openPanel('backlinks');
    const sidebar = $('[data-testid="right-sidebar"]');
    await expect(sidebar).toHaveAttribute('data-note', ALBUM);
    const inbox = sidebar.$(`[data-testid="backlink"][data-path="${INBOX}"]`);
    await expect(inbox).toHaveText(expect.stringContaining('Glasshouse Weather'));
    await screenshot('73-right-sidebar-backlinks');

    // ⌘-click opens it in a new tab, and the sidebar follows the note in front.
    await clickAs(`[data-testid="backlink"][data-path="${INBOX}"]`, 'meta');
    await expect(title()).toHaveText('Inbox idea');
    expect(await tabTitles()).toEqual(['Glasshouse Weather', 'Inbox idea']);
    await expect(sidebar).toHaveAttribute('data-note', INBOX);
    await expect(sidebar.$('[data-testid="backlinks"]')).toHaveAttribute('data-count', '0');
    await expect(sidebar.$('[data-testid="backlinks"]')).toHaveText('No links to this note yet.');

    // A panel folds away and opens again.
    const toggle = sidebar.$('[data-testid="panel-toggle"][data-panel="backlinks"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar.$('[data-testid="backlinks"]')).not.toBeExisting();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // A tab that isn't a note says so quietly.
    await pressCommand('t');
    await expect(sidebar).toHaveAttribute('data-note', '');
    await expect(sidebar).toHaveText(expect.stringContaining('Open a note to see what links to it.'));
    await pressCommand('w');
    await workspaceTabs()[0]?.click();
    await expect(sidebar).toHaveAttribute('data-note', ALBUM);
  });

  it('draws the local graph of the note in front, and opens a neighbour from it in a new tab', async () => {
    await startWithTabs([ALBUM]);
    await setRightSidebar(true);
    await openPanel('graph');
    const local = '[data-testid="right-sidebar"] [data-testid="local-graph"]';
    await browser.waitUntil(async () => (await $(local).getAttribute('data-settled')) === 'true', {
      timeout: 20_000,
      timeoutMsg: 'the local graph never settled',
    });
    await expect($(local)).toHaveAttribute('data-center', ALBUM);
    expect(Number(await $(local).getAttribute('data-nodes'))).toBeGreaterThanOrEqual(3);
    const neighbour = await pointAtNode(local, (path) => path !== ALBUM);
    await nextFrame();
    await screenshot('74-right-sidebar-local-graph');

    await clickCanvas(local, neighbour, { meta: true });
    await expect(title()).toHaveText(neighbour.path.replace(/^.*\//, '').replace(/\.md$/, ''));
    expect(await tabTitles()).toHaveLength(2);
    await expect($('[data-testid="right-sidebar"]')).toHaveAttribute('data-note', neighbour.path);

    // Back to one tab and no sidebar, as the steps after this expect.
    await pressCommand('w');
    expect(await tabTitles()).toEqual(['Glasshouse Weather']);
    await setRightSidebar(false);
  });

  it('draws every note and link in the graph, and lights a note and its neighbours up', async () => {
    await $('[data-testid="open-graph"]').click();
    const graph = $('[data-testid="graph"]');
    await browser.waitUntil(async () => (await graph.getAttribute('data-settled')) === 'true', {
      timeout: 20_000,
      timeoutMsg: 'the layout never settled',
    });
    await $('[aria-label="Graph settings"]').click();
    const inspector = $('.graph-inspector[role="dialog"]');
    await inspector.$('[role="tab"]=Groups').click();
    await inspector.$('button=Add group').click();
    await inspector.$('[aria-label="Group 1 query"]').setValue('path:Rating');
    await screenshot('19-graph-groups');
    await inspector.$('button=Restore defaults').click();
    await inspector.$('[aria-label="Close graph settings"]').click();
    const allNodes = await graph.getAttribute('data-nodes');
    const allLinks = await graph.getAttribute('data-links');
    await $('[aria-label="Play time-lapse"]').click();
    await expect($('[aria-label="Time-lapse position"]')).toBeDisplayed();
    await $('[aria-label="Pause time-lapse"]').click();
    await $('[aria-label="Close time-lapse"]').click();
    await expect($('[aria-label="Time-lapse position"]')).not.toBeExisting();
    await browser.waitUntil(async () => (await graph.getAttribute('data-settled')) === 'true'
      && (await graph.getAttribute('data-nodes')) === allNodes
      && (await graph.getAttribute('data-links')) === allLinks, {
      timeout: 20_000,
      timeoutMsg: 'the complete graph did not return after closing time-lapse',
    });
    await nextFrame();
    expect(await browser.execute(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="graph"] .graph-canvas');
      if (!canvas) return false;
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
      if (!pixels) return false;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
      return false;
    })).toBe(true);
    await screenshot('19-graph');
    await $('[data-testid="graph-search"]').setValue('Glasshouse');
    await expect(graph).toHaveAttribute('data-focus', 'Rating/music/Glasshouse Weather.md');
    await nextFrame();
    await screenshot('20-graph-focus');
    await $('[data-testid="graph-open"]').click();
    await expect(title()).toHaveText('Glasshouse Weather');
  });

  it('renames a linked note and updates backlinks while another note is being edited', async () => {
    const before = snapshotVault(vaultCopy());
    const index = 'Rating/music/00. Music 2026 MOC.md';
    const references = [index, `${DAYS}/10.08.2026.md`, 'Calendar/2026/months 2026/08.26 RPG.md'];
    const originals = references.map((path) => readFileSync(join(vaultCopy(), path), 'utf8'));
    await openFolders(...foldersOf(index));
    await openNote(index);
    await $('[data-testid="edit-note"]').click();
    await $('[data-testid="editor"] .cm-content').waitForDisplayed();
    await revealTreeRow(`[data-testid="tree-note"][data-path="${ALBUM}"]`);
    await browser.execute((path) => {
      const row = [...document.querySelectorAll<HTMLElement>('[data-testid="tree-note"]')].find((item) => item.dataset.path === path);
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 300 }));
    }, ALBUM);
    await $('[role="menuitem"]=Rename…').click();
    await editFilename('Backlink rename check', 'tree-rename');
    // Sidebar rename flushes the editor and remounts it with the rewritten links.
    await browser.waitUntil(() => browser.execute(() =>
      !document.querySelector('[aria-modal="true"]') && !document.querySelector<HTMLElement>('.main')?.inert
      && !!document.querySelector('[data-testid="tree-note"][data-path="Rating/music/Backlink rename check.md"]')
      && !!document.querySelector('[data-testid="note-editor"] .cm-content')));
    for (const [i, path] of references.entries()) {
      expect(readFileSync(join(vaultCopy(), path), 'utf8')).toBe(originals[i]!.replaceAll('[[Glasshouse Weather', '[[Backlink rename check'));
    }
    await $('[data-testid="edit-done"]').click();
    await expect($('[data-testid="note"] [data-wikilink="Backlink rename check"]')).not.toHaveElementClass('is-missing');
    // The background macOS window can suspend WebDriver's animated-scroll wait.
    await browser.execute(() => document.querySelector('[data-testid="note"] [data-wikilink="Backlink rename check"]')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await screenshot('117-backlinks-renamed');
    await clickInPage('[data-testid="note"] [data-wikilink="Backlink rename check"]');
    await waitForNote('Rating/music/Backlink rename check.md');
    // Media titles edit in place. Enter renames the file through the same
    // guarded operation as the context menu above.
    await expect($('[data-testid="media-title"]')).toHaveText('Backlink rename check');
    await $('[data-testid="media-title"]').click();
    await $('[data-testid="media-title-input"]').setValue('Glasshouse Weather');
    await browser.execute(() => {
      const field = document.querySelector<HTMLTextAreaElement>('[data-testid="media-title-input"]');
      if (!field) throw new Error('Missing inline media title');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    });
    await waitForNote(ALBUM);
    expect(diffSnapshots(before, snapshotVault(vaultCopy()))).toEqual([]);
  });

  it('duplicates, renames and trashes a note safely from filename actions', async () => {
    await openFolders(...foldersOf(ALBUM));
    await openNote(ALBUM);
    const before = snapshotVault(vaultCopy());
    const original = readFileSync(join(vaultCopy(), ALBUM), 'utf8');
    const context = async (path: string) => {
      await revealTreeRow(`[data-testid="tree-note"][data-path="${path}"]`);
      await browser.execute((notePath) => {
        const row = [...document.querySelectorAll<HTMLElement>('[data-testid="tree-note"]')].find((item) => item.dataset.path === notePath);
        if (!row) throw new Error('Missing note row');
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 300 }));
      }, path);
      await $('[data-testid="note-menu"]').waitForDisplayed();
    };
    await context(ALBUM);
    await screenshot('116-file-actions');
    await $('[role="menuitem"]=Duplicate').click();
    await $('[data-testid="note-action-name"]').setValue('Filename action copy');
    await $('[data-testid="note-action-confirm"]').click();
    const duplicate = 'Rating/music/Filename action copy.md';
    await waitForNote(duplicate);
    expect(readFileSync(join(vaultCopy(), duplicate), 'utf8')).toBe(original);
    await $('[data-testid="edit-note"]').click();
    await $('[data-testid="editor"] .cm-content').waitForDisplayed();
    const edited = original + '\nFilename action draft survives rename.\n';
    await replaceEditorText(edited);
    await $('[aria-label="Rename Filename action copy"]').click();
    await editFilename('Glasshouse Weather');
    await expect($('.inline-rename-error')).toHaveText(expect.stringContaining('already exists'));
    await expect($('[data-testid="note-title-input"]')).toHaveText('Glasshouse Weather');
    await expect($('[data-testid="note-title-input"]')).toBeFocused();
    expect(readFileSync(join(vaultCopy(), ALBUM), 'utf8')).toBe(original);
    await editFilename('Filename action renamed');
    const renamed = 'Rating/music/Filename action renamed.md';
    await $('[data-testid="note-editor"][data-path="Rating/music/Filename action renamed.md"]').waitForDisplayed();
    expect(existsSync(join(vaultCopy(), duplicate))).toBe(false);
    expect(readFileSync(join(vaultCopy(), renamed), 'utf8')).toBe(edited);
    await expect(frontTab()).toHaveText(expect.stringContaining('Filename action renamed'));
    await context(renamed);
    await $('[role="menuitem"]=Delete…').click();
    await $('[data-testid="note-action-confirm"]').click();
    await browser.waitUntil(() => !existsSync(join(vaultCopy(), renamed)));
    const after = snapshotVault(vaultCopy());
    const added = [...after.keys()].filter((path) => !before.has(path));
    expect(added).toHaveLength(1);
    deletedFileActionNote = added[0];
    expect(deletedFileActionNote).toMatch(/^\.trash\/epizen-[^/]+\/Filename action renamed\.md$/);
    expect(readFileSync(join(vaultCopy(), deletedFileActionNote!), 'utf8')).toBe(edited);
    after.delete(deletedFileActionNote!);
    expect(diffSnapshots(before, after)).toEqual([]);
  });

  it('changed nothing in the vault copy but the new note and trashed filename-action copy', () => {
    expect(diffSnapshots(snapshotVault(DEMO_VAULT), snapshotVault(vaultCopy()))).toEqual(
      [
        ...(deletedFileActionNote ? [`added: ${deletedFileActionNote}`] : []),
        'added: Inbox idea.md',
      ].sort(),
    );
  });
});
