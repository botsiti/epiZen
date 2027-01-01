import { formatDate, today as localToday } from '../../src/lib/dates';
import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';
import { DEMO_VAULT, FIXTURES, vaultCopy } from '../paths';
import {
  clickAs,
  clickInPage,
  closeTool,
  filterBy,
  foldersOf,
  openFolders,
  openNote,
  openTool,
  prepareWindow,
  pressCommand,
  replaceEditorText,
  screenshot,
  scrollIntoView,
  selectOption,
  showLibraryAs,
  showMonth,
  showTab,
  waitForNote,
  workspaceTabs,
} from '../support';

const root = join(dirname(vaultCopy()), 'library-calendar-vault');
const DAYS = 'Calendar/2026/days 2026';
const TODAY = (() => {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
})();
async function openTray() {
  await browser.execute(() => {
    const tauri = (window as unknown as { __TAURI__: { core: { invoke: (command: string) => Promise<void> } } }).__TAURI__;
    return tauri.core.invoke('tray_test_show');
  });
  await browser.waitUntil(async () => (await browser.getWindowHandles()).includes('tray'));
  await browser.switchToWindow('tray');
  await $('[data-testid="tray"]').waitForDisplayed();
}
async function expectCalendarEventCount(count: number) {
  await $('[data-testid="cal-activity"]').click();
  await expect($('[data-testid="cal-planned"]')).toHaveText(`${count} events in Calendar`);
  await $('button[aria-label="Close weekly activity"]').click();
}

const title = () => $('[data-testid="note-title"]');
let deletedLibraryNote: string | undefined;
const DAY = `${DAYS}/14.08.2026.md`;
const EPISODE = 'Rating/podcasts/Jensen Huang - NVIDIA – The $4 Trillion Company & the AI Revolution.md';
const EPISODE_COVER = 'Rating/podcasts/_attachments/jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.png';
const EPISODE_NOTE =
  '---\nAuthor: Lex Fridman Podcast\nRating: 77\nYear: 2026\nGenre:\n  - technology\nListened: 2026-09-21\n---\n[[00. Podcast 2026]]\n\n![[jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.png|240]]\n';
const ANTICS = 'Rating/music/Antics.md';
const ANTICS_NOTE = '---\nArtist: Interpol\nYear:\nlistened: 2026-10-07\ngenre:\nrating: 77\nfavorite tracks:\n---\n[[00. Music 2026 MOC|music 2026]]\n';
const IKIRU = 'Rating/kino/Ikiru.md';
const IKIRU_NOTE = '---\nDirector:\nYear: 1952\nWatched: 2026-10-07\nGenre:\nRating: 90\n---\n[[00. Kino 2026]]\n';

const additions = new Map<string, string>();
function expectedLibraryNote(path: string, expected: string) {
  if (!additions.has(path)) {
    const actual = readFileSync(join(root, path), 'utf8');
    const stamp = /^addedAt: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d)$/m.exec(actual)?.[1];
    if (!stamp || !Number.isFinite(Date.parse(stamp))) throw new Error(`Missing or invalid addedAt in ${path}`);
    additions.set(path, stamp);
  }
  return expected.replace('\n---\n', `\naddedAt: ${additions.get(path)}\n---\n`);
}

async function visitCovers(selector: string) {
  await browser.execute(async (css) => {
    const pane = document.querySelector<HTMLElement>('.main')!;
    const initial = pane.scrollTop;
    const painted = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    for (const row of document.querySelectorAll(css)) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom > pane.getBoundingClientRect().bottom || rect.top < pane.getBoundingClientRect().top) {
        row.scrollIntoView({ block: 'center', behavior: 'instant' });
        await painted();
      }
    }
    pane.scrollTo({ top: initial, behavior: 'instant' });
    await painted();
  }, selector);
}

async function addByHand(kind: 'album' | 'film', fields: { title: string; maker?: string; year?: string; rating: string }) {
  await $('[data-testid="open-library"]').click();
  await $(`[data-testid="library-add"][data-kind="${kind}"]`).click();
  await $('[data-testid="add-manual"]').click();
  await $('[data-testid="add-form"]').waitForDisplayed();
  await $('[data-testid="add-title"]').setValue(fields.title);
  if (fields.maker) await $('[data-testid="add-maker"]').setValue(fields.maker);
  if (fields.year) await $('[data-testid="add-year"]').setValue(fields.year);
  await $('[data-testid="add-date"]').click();
  await $('[data-testid="add-date"]').setValue('2026-10-07');
  await $('[data-testid="add-rating"]').click();
  await expect($('[data-testid="date-picker"]')).not.toBeExisting();
  await $('[data-testid="add-rating"]').setValue(fields.rating);
  await $('[data-testid="add-save"]').click();
  await $(`[data-testid="media-page"][data-path="Rating/${kind === 'album' ? 'music' : 'kino'}/${fields.title}.md"]`).waitForDisplayed();
}

describe('the demo vault (library, calendar and tray)', () => {
  before(async () => {
    await prepareWindow();
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('shows a film and a YouTube video', async () => {
    await openFolders('Rating', 'Rating/kino', 'Rating/youtube');
    await openNote('Rating/kino/The Lighthouse Accountant.md');
    await $('[data-testid="vault-image"]').waitForDisplayed();
    await screenshot('08-film');

    await openNote('Rating/youtube/How I Plan a Week in Plain Text.md');
    await $('[data-testid="vault-image"]').waitForDisplayed();
    await screenshot('09-youtube');
  });

  it('opens the library on All: the latest of every album, film, book and podcast together as covers, narrowed by kind', async () => {
    await $('[data-testid="open-library"]').click();
    const library = $('[data-testid="library"]');
    await library.waitForDisplayed();
    await expect(library).toHaveAttribute('data-tab', 'all');
    await expect(library).toHaveAttribute('data-layout', 'covers');
    await expect($('[data-testid="hero-title"]')).toHaveText('Library');
    // 20 albums, 4 films, 6 books and 4 podcasts; videos are read as pages, not shelved.
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="library"] [role="tab"]')].map((tab) => tab.textContent))).toEqual(['All', 'Albums', 'Films', 'Books', 'Podcasts']);
    await expect($('[data-testid="library-total"]')).toHaveText('34');
    // The covers are the latest 15, the latest first; the list has them all.
    expect(await $$('[data-testid="library-card"]').length).toBe(15);
    expect(await $$('[data-testid="library-card-kind"]').length).toBe(15);
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="library-card"]')].every((card) => card.querySelector('[data-testid="media-kind-badge"]')?.getAttribute('data-kind') === card.getAttribute('data-kind')))).toBe(true);
    await expect($('[data-testid="library-card"]')).toHaveAttribute('data-path', 'Rating/music/Monastery Wi-Fi.md');
    await expect($('[data-testid="library-count"]')).toHaveText('The latest 15 of 34');
    await expect($('[data-testid="library-see-all"]')).toHaveText('See all 34 in the list');
    // An Add for every kind, on every tab.
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="library-add"]')].map((button) => button.getAttribute('data-kind')))).toEqual(['album', 'film', 'book', 'podcast']);
    // Covers load as they come near the screen: the first row's, at least.
    // The driver's action-based scroll can wait indefinitely for an inactive window's frames.
    await browser.execute(() => document.querySelector('[data-testid="library-card"]')?.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await visitCovers('[data-testid="library-card"]');
    await browser.waitUntil(async () => (await $$('.library-cover-image[data-testid="vault-image"]').length) >= 6, { timeoutMsg: 'the covers never loaded' });
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
    await screenshot('80-library-all');

    await filterBy('[data-testid="kind-chip"][data-kind="film"]');
    await filterBy('[data-testid="kind-chip"][data-kind="book"]');
    await closeTool('library-filter');
    expect(await $$('[data-testid="library-card"]').length).toBe(10);
    expect(new Set(await browser.execute(() => [...document.querySelectorAll('[data-testid="library-card"]')].map((card) => card.getAttribute('data-kind'))))).toEqual(new Set(['film', 'book']));
    await expect($('[data-testid="filter-kinds"] .pill-value')).toHaveText('Films, Books');
    await expect($('[data-testid="library-count"]')).toHaveText('10 results');
    await visitCovers('[data-testid="library-card"]');
    await browser.waitUntil(async () => (await $$('.library-cover-image[data-testid="vault-image"]').length) === 10, { timeoutMsg: 'the film and book covers never loaded' });
    await screenshot('81-library-all-kinds');
    await filterBy('[data-testid="filter-clear"]');
    await closeTool('library-filter');
    expect(await $$('[data-testid="library-card"]').length).toBe(15);
  });

  it('shows the library: a tab per kind with its counts, its covers, its genres and a calendar of covers', async () => {
    const library = $('[data-testid="library"]');
    await showTab('Albums');
    await expect(library).toHaveAttribute('data-tab', 'album');
    expect(await $$('[data-testid="tab"]').length).toBe(5);
    // The latest 15 of the 20.
    expect(await $$('[data-testid="library-card"]').length).toBe(15);
    await expect($('[data-testid="library-total"]')).toHaveText('20');
    await expect($('[data-testid="library-average"]')).toHaveText('77');
    await visitCovers('[data-testid="library-card"]');
    await browser.waitUntil(async () => (await $$('.library-cover-image[data-testid="vault-image"]').length) >= 12, { timeoutMsg: 'the covers never loaded' });
    await screenshot('48-library-albums');

    await filterBy('[data-testid="genre-chip"][data-genre="ambient"]');
    expect(await $$('[data-testid="library-card"]').length).toBe(5);
    await filterBy('[data-testid="genre-chip"][data-genre=""]');
    await closeTool('library-filter');
    expect(await $$('[data-testid="library-card"]').length).toBe(15);
    await expect($('[data-testid="library-card"]')).toHaveAttribute('data-path', 'Rating/music/Monastery Wi-Fi.md');

    // The calendar opens on the latest month with something in it.
    await $('[data-testid="library-calendar-open"]').click();
    await expect($('[data-testid="cover-calendar-month"]')).toHaveText('September 2026');
    expect(await $$('[data-testid="cover-day"] .cover-day-cover').length).toBe(9);
    await screenshot('48-library-calendar');
    await browser.keys(['Escape']);
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));

    await showTab('Films');
    await expect(library).toHaveAttribute('data-tab', 'film');
    expect(await $$('[data-testid="library-card"]').length).toBe(4);
    await visitCovers('[data-testid="library-card"]');
    await browser.waitUntil(async () => (await $$('.library-cover-image[data-testid="vault-image"]').length) === 4, { timeoutMsg: 'the posters never loaded' });
    await screenshot('49-library-films');
    await showTab('Books');
    expect(await $$('[data-testid="library-card"]').length).toBe(6);
    await visitCovers('[data-testid="library-card"]');
    await browser.waitUntil(async () => (await $$('.library-cover-image[data-testid="vault-image"]').length) === 6, { timeoutMsg: 'the book covers never loaded' });
    await screenshot('50-library-books');
    await showTab('Podcasts');
    expect(await $$('[data-testid="library-card"]').length).toBe(4);
    // Videos open as pages, but the library is what is rated and added: no tab for them.
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="library"] [role="tab"]')].map((tab) => tab.textContent))).toEqual(['All', 'Albums', 'Films', 'Books', 'Podcasts']);
    await showTab('Albums');
  });

  it("shows the library as a list from Covers or List, after a base's table: sorted, filtered, searched, its columns picked, kept in the settings", async () => {
    const heads = () => browser.execute(() => [...document.querySelectorAll('[data-testid="list-head"]')].map((head) => head.getAttribute('aria-label') ?? head.textContent));
    const kinds = () => browser.execute(() => [...new Set([...document.querySelectorAll('[data-testid="library-row"]')].map((row) => row.getAttribute('data-kind')))]);
    const firstRow = () => $('[data-testid="library-row"]');
    const settings = join(dirname(root), 'config', 'settings.json');
    const kept = (key: string) => (JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>)[key];
    await showTab('All');
    await openTool('library-view-menu');
    await expect($('[data-testid="library-view"][data-view="covers"]')).toHaveAttribute('aria-checked', 'true');
    await screenshot('97-library-view-menu');
    await $('[data-testid="library-view"][data-view="list"]').click();
    await $('[data-testid="library-list"]').waitForDisplayed();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-layout', 'list');
    await expect($('[data-testid="library-view-menu-menu"]')).not.toBeExisting();
    expect(await $$('[data-testid="library-card"]').length).toBe(0);
    expect(await $$('[data-testid="library-row"]').length).toBe(10);
    await expect($('[data-testid="library-count"]')).toHaveText('Showing 10 of 34');
    expect(await heads()).toEqual(['Cover', 'Title', 'By', 'Year', 'Kind', 'Genres', 'Rating', 'Date']);
    // Kept in the app's settings, beside the vault copy, never in the vault.
    await browser.waitUntil(() => kept('libraryLayout') === 'list', { timeout: 5000, timeoutMsg: 'the list was never kept in the settings' });
    // Its covers small, loading as they come near the screen.
    await visitCovers('[data-testid="library-row"]');
    await browser.waitUntil(async () => (await $$('[data-testid="library-row"] [data-testid="vault-image"]').length) >= 8, { timeoutMsg: "the rows' covers never loaded" });
    await expect(firstRow()).toHaveAttribute('data-path', 'Rating/music/Monastery Wi-Fi.md');
    await screenshot('98-library-list');

    // Sort, and the headers with it.
    await openTool('library-sort');
    await $('[data-testid="sort"][data-sort="rating"]').click();
    await closeTool('library-sort');
    await expect($('[data-testid="list-head"][data-column="rating"]')).toHaveAttribute('aria-sort', 'descending');
    await expect(firstRow()).toHaveAttribute('data-path', 'Rating/music/Seven Bells for Nobody.md');
    await $('[data-testid="list-sort"][data-sort="title"]').click();
    await expect($('[data-testid="list-head"][data-column="title"]')).toHaveAttribute('aria-sort', 'ascending');
    await $('[data-testid="list-sort"][data-sort="recent"]').click();
    await expect($('[data-testid="list-head"][data-column="date"]')).toHaveAttribute('aria-sort', 'descending');

    // Filter: the kinds and the genres, as for the covers.
    await filterBy('[data-testid="kind-chip"][data-kind="book"]');
    await closeTool('library-filter');
    expect(await kinds()).toEqual(['book']);
    expect(await $$('[data-testid="library-row"]').length).toBe(6);
    await filterBy('[data-testid="filter-clear"]');
    await closeTool('library-filter');
    expect(await $$('[data-testid="library-row"]').length).toBe(10);

    // Search: titles, makers and genres.
    await $('[data-testid="library-search-open"]').click();
    await $('[data-testid="library-search"]').setValue('tbilisi');
    await browser.waitUntil(async () => (await $$('[data-testid="library-row"]').length) === 2, { timeoutMsg: 'the search never narrowed the list' });
    expect(new Set(await kinds())).toEqual(new Set(['album', 'book']));
    await expect($('[data-testid="library-count"]')).toHaveText('2 results');
    await $('[data-testid="library-search-clear"]').click();
    await browser.waitUntil(async () => (await $$('[data-testid="library-row"]').length) === 10, { timeoutMsg: 'the search was never cleared' });

    // Properties: the columns, kept in the settings.
    await openTool('library-columns');
    await $('[data-testid="column"][data-column="genres"]').click();
    expect(await heads()).toEqual(['Cover', 'Title', 'By', 'Year', 'Kind', 'Rating', 'Date']);
    await browser.waitUntil(() => JSON.stringify(kept('libraryHidden')) === '["genres"]', { timeout: 5000, timeoutMsg: 'the hidden column was never kept in the settings' });
    await $('[data-testid="column"][data-column="genres"]').click();
    expect(await heads()).toEqual(['Cover', 'Title', 'By', 'Year', 'Kind', 'Genres', 'Rating', 'Date']);
    await closeTool('library-columns');

    // A kind's tab names its own columns, and the list stays the list there.
    await showTab('Films');
    expect(await $$('[data-testid="library-row"]').length).toBe(4);
    expect(await heads()).toEqual(['Cover', 'Title', 'Director', 'Year', 'Genres', 'Rating', 'Watched']);
    await visitCovers('[data-testid="library-row"]');
    await browser.waitUntil(async () => (await $$('[data-testid="library-row"] [data-testid="vault-image"]').length) === 4, { timeoutMsg: 'the posters never loaded' });
    await openTool('library-columns');
    await screenshot('99-library-list-films');
    await closeTool('library-columns');

    // A row opens the note's page.
    const film = (await firstRow().getAttribute('data-path')) ?? '';
    await firstRow().$('[data-testid="row-open"]').click();
    await $(`[data-testid="media-page"][data-path="${film}"]`).waitForDisplayed();
    await $('[data-testid="tab-back"]').click();
    await $('[data-testid="library-list"]').waitForDisplayed();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'film');

    // Back to the covers, from the same menu.
    await showLibraryAs('covers');
    await $('[data-testid="library-grid"]').waitForDisplayed();
    await browser.waitUntil(() => kept('libraryLayout') === 'covers', { timeout: 5000, timeoutMsg: 'the covers were never kept in the settings' });
    await showTab('Albums');
  });

  it("opens an album as its page, and setting its rating writes that one line", async () => {
    const path = 'Rating/music/Glasshouse Weather.md';
    // Older than the latest 15 the covers show: it is in the list.
    await expect($(`[data-testid="library-card"][data-path="${path}"]`)).not.toBeExisting();
    await showLibraryAs('list');
    while (!(await $(`[data-testid="library-row"][data-path="${path}"]`).isExisting()) && await $('[data-testid="library-show-more"]').isExisting()) await $('[data-testid="library-show-more"]').click();
    await $(`[data-testid="library-row"][data-path="${path}"]`).click();
    await $(`[data-testid="media-page"][data-path="${path}"]`).waitForDisplayed();
    await expect(title()).toHaveText('Glasshouse Weather');
    await expect($('[data-testid="rating-ring"]')).toHaveAttribute('data-value', '88');
    await expect($('[data-testid="media-tracks"]')).toHaveText(expect.stringContaining('Greenhouse Effect'));
    const cover = $('[data-testid="media-page"] [data-testid="vault-image"]');
    await browser.waitUntil(async () => Number(await cover.getProperty('naturalWidth')) > 0, { timeoutMsg: 'the cover never loaded' });
    await screenshot('51-media-page');

    const file = join(root, path);
    const before = readFileSync(file, 'utf8');
    await $('[data-testid="rating-field"]').setValue('91');
    // Leaving the field sets it, as a click elsewhere would.
    await browser.execute(() => (document.activeElement as HTMLElement | null)?.blur());
    const rated = before.replace('\nrating: 88\n', '\nrating: 91\n');
    expect(rated).not.toBe(before);
    await browser.waitUntil(() => readFileSync(file, 'utf8') === rated, { timeout: 5000, timeoutMsg: 'the rating never reached the note' });
    await expect($('[data-testid="rating-ring"]')).toHaveAttribute('data-value', '91');
  });

  it('writes what was thought of the album right on its page, under its link and cover', async () => {
    const path = 'Rating/music/Glasshouse Weather.md';
    const file = join(root, path);
    const before = readFileSync(file, 'utf8');
    // The text starts after the cover's paragraph; the lines above it stay as they are.
    const head = before.slice(0, before.indexOf('\n\n', before.indexOf('![[')) + 2);
    const typed = 'Better on headphones. The second side is the one, see [[Quiet Machinery]].';
    await $('[data-testid="thoughts-write"]').click();
    await $('[data-testid="media-text"] [data-testid="editor"] .cm-content').waitForDisplayed();
    await replaceEditorText(typed, '[data-testid="media-text"] .cm-content');
    await browser.waitUntil(() => readFileSync(file, 'utf8') === head + typed, { timeout: 5000, timeoutMsg: 'what was written never reached the note' });
    await expect($('[data-testid="thoughts-state"]')).toHaveText('Saved');
    await screenshot('95-media-thoughts-writing');
    await $('[data-testid="thoughts-done"]').click();
    await expect($('[data-testid="thoughts-text"]')).toHaveText(expect.stringContaining('Better on headphones.'));
    await expect($('[data-testid="media-text"] [data-testid="editor"]')).not.toBeExisting();
    await screenshot('96-media-thoughts');
  });

  it('adds an album found by a lookup: its note in the vault\'s format, and its cover beside it', async () => {
    // The e2e build answers lookups from test/fixtures/lookup/, so nothing here goes on the network.
    await $('[data-testid="media-library"]').click();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'album');
    const openedOn = formatDate(localToday(), 'YYYY-MM-DD');
    await $('[data-testid="library-add"][data-kind="album"]').click();
    await $('[data-testid="add-search"]').setValue('dog man star');
    await browser.waitUntil(async () => (await $$('[data-testid="add-result"]').length) === 6, { timeoutMsg: 'no results came' });
    await browser.waitUntil(async () => (await $$('[data-testid="lookup-cover"]').length) === 6, { timeoutMsg: 'the result covers never loaded' });
    await expect($('[data-testid="add-result"]')).toHaveText(expect.stringContaining('Suede'));
    await screenshot('52-media-add');

    await $('[data-testid="add-result"][data-id="da15737e-3eb3-31e4-97f0-fe46299f75fb"]').click();
    await $('[data-testid="add-form"]').waitForDisplayed();
    await expect($('[data-testid="add-date"]')).toHaveValue(openedOn);
    await expect($('[data-testid="add-mode-date"]')).toHaveAttribute('aria-pressed', 'true');
    await $('[data-testid="add-mode-only"]').click();
    await expect($('[data-testid="add-mode-only"]')).toHaveAttribute('aria-pressed', 'true');
    await expect($('[data-testid="add-date"]')).toHaveValue('');
    await expect($('[data-testid="add-title"]')).toHaveValue('Dog Man Star');
    await expect($('[data-testid="add-maker"]')).toHaveValue('Suede');
    await expect($('[data-testid="add-year"]')).toHaveValue('1994');
    await $('[data-testid="add-genre"]').setValue('ambie');
    const suggestedAmbient = $('[aria-label="Suggested genres"]').$('button=ambient');
    await suggestedAmbient.waitForDisplayed();
    await suggestedAmbient.click();
    await $('[title="Remove ambient"]').click();
    // Typed, not picked: the field still takes a date. Pressing the rating closes its calendar.
    await $('[data-testid="add-date"]').click();
    await $('[data-testid="add-date"]').setValue('2026-10-07');
    await $('[data-testid="add-rating"]').click();
    await expect($('[data-testid="date-picker"]')).not.toBeExisting();
    await $('[data-testid="add-rating"]').setValue('86');
    await expect($('.add-score [role="slider"]')).toHaveAttribute('aria-valuenow', '86');
    await expect($('.add-tracks textarea')).not.toBeDisplayed();
    await screenshot('52a-album-rating');
    await $('.add-tracks summary').click();
    await expect($('.add-tracks textarea')).toBeDisplayed();
    await $('[data-testid="add-form"] [data-testid="lookup-cover"]').waitForDisplayed();
    await screenshot('53-media-add-form');
    await $('[data-testid="add-save"]').click();

    const path = 'Rating/music/Dog Man Star.md';
    await $(`[data-testid="media-page"][data-path="${path}"]`).waitForDisplayed();
    expect(readFileSync(join(root, path), 'utf8')).toBe(
      expectedLibraryNote(path, '---\nArtist: Suede\nYear: 1994\nlistened: 2026-10-07\ngenre:\n  - britpop\n  - glam rock\n  - art rock\nrating: 86\nfavorite tracks:\ntracks:\n  - Introducing the Band\n  - We Are the Pigs\n  - Heroine\n  - The Wild Ones\n  - Daddy\'s Speeding\n  - The Power\n  - New Generation\n  - This Hollywood Life\n  - The 2 of Us\n  - Black or Blue\n  - The Asphalt World\n  - Still Life\n---\n[[00. Music 2026 MOC|music 2026]]\n\n![[dog-man-star.png|240]]\n'),
    );
    await expect($('[data-testid="media-tracks"] [aria-label="Favorite Still Life"]')).toBeDisplayed();
    await screenshot('53-album-auto-tracks');
    // The recorded cover is a PNG, so it was saved as .png though asked for as .jpg.
    const saved = readFileSync(join(root, 'Rating/music/_attachments/dog-man-star.png'));
    expect(['cover-1.png', 'cover-2.png', 'cover-3.png'].some((name) => readFileSync(join(FIXTURES, name)).equals(saved))).toBe(true);
    await expect($('[data-testid="rating-ring"]')).toHaveAttribute('data-value', '86');
    await $('[aria-label="Edit genres"]').click();
    await $('input[placeholder="Type a value and press Enter"]').setValue('ambie');
    await $('[aria-label="Suggested genres"]').$('button=ambient').waitForDisplayed();
    await $('[aria-label="Suggested genres"]').$('button=ambient').click();
    await $('[aria-label="Remove ambient"]').click();
    await $('.library-dialog').$('button=Done').click();
  });

  it("adds a podcast episode: the show, its episodes narrowed by typing, the day picked in the calendar, the note in the vault's format", async () => {
    // From the albums' tab: every tab has an Add for every kind.
    await $('[data-testid="media-library"]').click();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'album');
    await $('[data-testid="library-add"][data-kind="podcast"]').click();
    await $('[data-testid="add-search"]').setValue('lex fridman');
    await browser.waitUntil(async () => (await $$('[data-testid="add-result"]').length) === 4, { timeoutMsg: 'no shows came' });
    await $('[data-testid="add-result"][data-id="1434243584"]').click();
    await browser.waitUntil(async () => (await $$('[data-testid="add-episode"]').length) === 16, { timeoutMsg: 'no episodes came' });
    await expect($('[data-testid="add-show-title"]')).toHaveText('Lex Fridman Podcast');
    await expect($('[data-testid="add-episode"]')).toHaveText(expect.stringContaining('26 October 2026 · 3 h 43 min'));
    await screenshot('82-podcast-episodes');

    await $('[data-testid="episode-filter"]').setValue('jensen');
    await browser.waitUntil(async () => (await $$('[data-testid="add-episode"]').length) === 1, { timeoutMsg: 'typing never narrowed the episodes' });
    await $('[data-testid="add-episode"][data-id="1000756806357"]').click();
    await $('[data-testid="add-form"]').waitForDisplayed();
    await expect($('[data-testid="add-title"]')).toHaveValue('Jensen Huang: NVIDIA – The $4 Trillion Company & the AI Revolution');
    await expect($('[data-testid="add-maker"]')).toHaveValue('Lex Fridman Podcast');
    await expect($('[data-testid="add-year"]')).toHaveValue('2026');
    await expect($('[data-testid="add-back"]')).toHaveText('← Episodes');

    // The date: typed, then a month back and a day with a click, then a day on with the keys.
    // The calendar is removed and recreated after each pick; don't retain its old WebDriver element.
    const picker = () => $('[data-testid="date-picker"]');
    await $('[data-testid="add-date"]').click();
    await picker().waitForDisplayed();
    await $('[data-testid="add-date"]').setValue('2026-10-07');
    await expect($('[data-testid="date-picker-month"]')).toHaveText('October 2026');
    await expect($('[data-testid="date-picker-day"][data-date="2026-10-07"]')).toHaveAttribute('aria-pressed', 'true');
    await $('[data-testid="date-picker-prev"]').click();
    await expect($('[data-testid="date-picker-month"]')).toHaveText('September 2026');
    await screenshot('83-date-picker');
    await $('[data-testid="date-picker-day"][data-date="2026-09-20"]').click();
    await expect(picker()).not.toBeExisting();
    await expect($('[data-testid="add-date"]')).toHaveValue('2026-09-20');
    await $('[data-testid="add-date"]').click();
    await picker().waitForDisplayed();
    await browser.keys(['ArrowDown']);
    await browser.waitUntil(async () => (await browser.execute(() => document.activeElement?.getAttribute('data-date'))) === '2026-09-20', { timeoutMsg: 'the keys never reached the calendar' });
    await browser.keys(['ArrowRight']);
    await browser.waitUntil(async () => (await browser.execute(() => document.activeElement?.getAttribute('data-date'))) === '2026-09-21', { timeoutMsg: 'the focus never moved to the next day' });
    await browser.keys(['Enter']);
    await expect(picker()).not.toBeExisting();
    await expect($('[data-testid="add-date"]')).toHaveValue('2026-09-21');
    // Escape closes an open calendar, and only it: the form stays.
    await $('[data-testid="add-date"]').click();
    await picker().waitForDisplayed();
    await browser.keys(['Escape']);
    await expect(picker()).not.toBeExisting();
    await expect($('[data-testid="add-form"]')).toBeDisplayed();

    await $('[data-testid="add-rating"]').setValue('77');
    await $('[data-testid="add-form"] [data-testid="lookup-cover"]').waitForDisplayed();
    await $('[data-testid="add-save"]').click();
    await $(`[data-testid="media-page"][data-path="${EPISODE}"]`).waitForDisplayed();
    const file = join(root, EPISODE);
    expect(readFileSync(file, 'utf8')).toBe(expectedLibraryNote(EPISODE, EPISODE_NOTE));
    const saved = readFileSync(join(root, EPISODE_COVER));
    expect(['cover-1.png', 'cover-2.png', 'cover-3.png'].some((name) => readFileSync(join(FIXTURES, name)).equals(saved))).toBe(true);

    // On its page the compact relog popover logs another date and Activity removal reconciles the scalar back.
    await expect($('[data-testid="media-date-summary"]')).toHaveText('2026-09-21');
    await $('[data-testid="media-relog-trigger"]').click();
    await $('[data-testid="media-relog-popover"]').waitForDisplayed();
    await $('[data-testid="media-log-past-date"]').click();
    await $('[data-testid="media-log-past-date"]').setValue('2026-09-21');
    await $('[data-testid="date-picker-day"][data-date="2026-09-22"]').click();
    await expect(picker()).not.toBeExisting();
    await expect($('[data-testid="media-relog-popover"]')).toBeDisplayed();
    await expect($('[data-testid="media-log-past-date"]')).toHaveValue('2026-09-22');
    expect(readFileSync(file, 'utf8')).toBe(expectedLibraryNote(EPISODE, EPISODE_NOTE));
    await screenshot('84-podcast-episode');
    await $('[data-testid="media-log-past-submit"]').click();
    await browser.waitUntil(() => readFileSync(file, 'utf8').includes('Listened: 2026-09-22'), { timeout: 5000, timeoutMsg: 'the logged day never reached the note' });
    await expect($('[data-testid="media-date-summary"]')).toHaveText('2026-09-22');
    await $('[data-testid="media-activity-delete"]').click();
    await browser.waitUntil(() => readFileSync(file, 'utf8').includes('Listened: 2026-09-21'), { timeout: 5000, timeoutMsg: 'removing the newer activity row never reconciled the scalar back' });
  });

  it('adds a film found on Wikipedia: its director, year and genre from Wikidata, its poster as the cover', async () => {
    // The e2e build answers Wikipedia and Wikidata from test/fixtures/lookup/ too.
    await $('[data-testid="open-library"]').click();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'all');
    const openedOn = formatDate(localToday(), 'YYYY-MM-DD');
    await $('[data-testid="library-add"][data-kind="film"]').click();
    await $('[data-testid="add-search"]').setValue('american fiction');
    // Wikipedia's answer also has a genre, a soundtrack, a list and a disambiguation page: only the films show.
    await browser.waitUntil(async () => (await $$('[data-testid="add-result"]').length) === 3, { timeoutMsg: 'no films came' });
    await browser.waitUntil(async () => (await $$('[data-testid="lookup-cover"]').length) === 3, { timeoutMsg: 'the posters never loaded' });
    await expect($('[data-testid="add-result"]')).toHaveText(expect.stringContaining('2023 film by Cord Jefferson'));
    await expect($('[data-testid="add-hint"]')).toHaveText('3 found on Wikipedia.');
    await screenshot('86-film-search');

    await $('[data-testid="add-result"][data-id="wikipedia:72713326"]').click();
    await $('[data-testid="add-form"]').waitForDisplayed();
    await expect($('[data-testid="add-date"]')).toHaveValue(openedOn);
    await expect($('[data-testid="add-title"]')).toHaveValue('American Fiction');
    await expect($('[data-testid="add-maker"]')).toHaveValue('Cord Jefferson');
    await expect($('[data-testid="add-year"]')).toHaveValue('2023');
    await expect($('[data-testid="add-form"]')).toHaveText(expect.stringContaining('drama'));
    await $('[data-testid="add-date"]').click();
    await $('[data-testid="add-date"]').setValue('2026-10-07');
    await $('[data-testid="add-rating"]').click();
    await expect($('[data-testid="date-picker"]')).not.toBeExisting();
    await $('[data-testid="add-rating"]').setValue('80');
    await $('[data-testid="add-form"] [data-testid="lookup-cover"]').waitForDisplayed();
    await screenshot('87-film-form');
    await $('[data-testid="add-save"]').click();

    const path = 'Rating/kino/American Fiction.md';
    await $(`[data-testid="media-page"][data-path="${path}"]`).waitForDisplayed();
    expect(readFileSync(join(root, path), 'utf8')).toBe(
      expectedLibraryNote(path, '---\nDirector: Cord Jefferson\nYear: 2023\nWatched: 2026-10-07\nGenre:\n  - drama\nRating: 80\n---\n[[00. Kino 2026]]\n\n![[american-fiction.png|200]]\n'),
    );
    const saved = readFileSync(join(root, 'Rating/kino/_attachments/american-fiction.png'));
    expect(['cover-1.png', 'cover-2.png', 'cover-3.png'].some((name) => readFileSync(join(FIXTURES, name)).equals(saved))).toBe(true);
  });

  it('finds a book on Wikipedia and Open Library together, each card saying where it is from, a book both have once', async () => {
    await $('[data-testid="open-library"]').click();
    const openedOn = formatDate(localToday(), 'YYYY-MM-DD');
    await $('[data-testid="library-add"][data-kind="book"]').click();
    await $('[data-testid="add-search"]').setValue('life 3.0');
    await browser.waitUntil(async () => (await $$('[data-testid="add-result"]').length) === 5, { timeoutMsg: 'the books never came' });
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="add-result-from"]')].map((tag) => tag.textContent))).toEqual([
      'Wikipedia',
      'Open Library',
      'Open Library',
      'Open Library',
      'Open Library',
    ]);
    await expect($('[data-testid="add-result"]')).toHaveText(expect.stringContaining('2017 book by Max Tegmark on artificial intelligence'));
    await expect($('[data-testid="add-hint"]')).toHaveText('5 found on Wikipedia and Open Library.');
    await $('[data-testid="add-result"] [data-testid="lookup-cover"]').waitForDisplayed();
    await screenshot('88-book-search');
    await $('[data-testid="add-result"]').click();
    await expect($('[data-testid="add-date"]')).toHaveValue(openedOn);
    await expect($('[data-testid="add-started"]')).toHaveValue('');
    await $('[data-testid="add-back"]').click();
    await browser.keys(['Escape']);
    await expect($('[data-testid="media-add"]')).not.toBeExisting();
  });

  it("shows everything listened to, watched and finished in All's calendar, several covers on a day, narrowed by kind", async () => {
    await $('[data-testid="open-library"]').click();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'all');
    // The calendar is under the covers; the album was opened from the list.
    await showLibraryAs('covers');
    await $('[data-testid="library-calendar-open"]').click();
    // September, from the year's strip: the 21st has an album, the new episode and a film.
    await $$('[data-testid="year-month"]')[8]?.click();
    await expect($('[data-testid="cover-calendar-month"]')).toHaveText('September 2026');
    const day21 = $('[data-testid="cover-day"][data-day="21"]');
    await expect(day21).toHaveAttribute('data-count', '3');
    expect(await day21.$$('[data-testid="cover-day-cover"]').length).toBe(3);
    await expect($('[data-testid="cover-day"][data-day="3"]')).toHaveAttribute('data-count', '2');
    await browser.waitUntil(async () => (await $$('.cover-day-image[data-testid="vault-image"]').length) >= 17, { timeoutMsg: 'the calendar covers never loaded' });
    await screenshot('85-library-all-calendar');
    await browser.keys(['Escape']);

    await filterBy('[data-testid="kind-chip"][data-kind="podcast"]');
    await closeTool('library-filter');
    await $('[data-testid="library-calendar-open"]').click();
    await expect(day21).toHaveAttribute('data-count', '1');
    expect(await $$('[data-testid="cover-day"][data-count]').length).toBe(3);
    await browser.keys(['Escape']);
    await filterBy('[data-testid="kind-chip"][data-kind="podcast"]');
    await closeTool('library-filter');
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
  });

  it('finds covers for the notes without one, from the library: the sure ones ticked, each saved with what its note leaves empty', async () => {
    // Two notes as the vault's own are, without a cover: an album and a film, entered by hand.
    await addByHand('album', { title: 'Antics', maker: 'Interpol', rating: '77' });
    expect(readFileSync(join(root, ANTICS), 'utf8')).toBe(expectedLibraryNote(ANTICS, ANTICS_NOTE));
    await expect($('[data-testid="find-cover-open"]')).toHaveText('Find cover');
    await addByHand('film', { title: 'Ikiru', year: '1952', rating: '90' });
    expect(readFileSync(join(root, IKIRU), 'utf8')).toBe(expectedLibraryNote(IKIRU, IKIRU_NOTE));

    await $('[data-testid="open-library"]').click();
    await expect($('[data-testid="library"]')).toHaveAttribute('data-tab', 'all');
    await expect($('[data-testid="library-missing"]')).toHaveText('2 without a cover · Find covers');
    await $('[data-testid="find-covers-open"]').click();
    await $('[data-testid="find-covers"]').waitForDisplayed();
    // The e2e build answers from test/fixtures/covers/: Wikipedia for the album, Wikipedia and Wikidata for the film.
    await browser.waitUntil(async () => (await $$('[data-testid="covers-row"][data-status="found"]').length) === 2, { timeoutMsg: 'the covers were never found' });
    await browser.waitUntil(async () => (await $$('[data-testid="covers-row"] [data-testid="lookup-cover"]').length) === 2, { timeoutMsg: 'the found covers never loaded' });
    const rows = () =>
      browser.execute(
        (): Record<string, (string | null | undefined)[]> =>
          Object.fromEntries(
            [...document.querySelectorAll('[data-testid="covers-row"]')].map((row) => [
              row.getAttribute('data-path') ?? '',
              [row.getAttribute('data-ticked'), row.querySelector('[data-testid="covers-found"]')?.textContent, row.querySelector('.covers-why')?.textContent],
            ]),
          ),
      );
    expect(await rows()).toEqual({
      [ANTICS]: ['true', 'Antics · Interpol · 2004', 'Sure · Wikipedia · fills Year'],
      [IKIRU]: ['true', 'Ikiru · Akira Kurosawa · 1952', 'Sure · fills Director, Genre'],
    });
    await expect($('[data-testid="covers-hint"]')).toHaveText('Searched all 2 · 2 found, 2 sure. Review the ticked covers before saving.');
    await screenshot('89-find-covers');

    // The film's is left for its page: unticked, it isn't saved.
    await $(`[data-testid="covers-row"][data-path="${IKIRU}"] [data-testid="covers-tick"]`).click();
    await expect($('[data-testid="covers-save"]')).toHaveText('Save 1 cover');
    await $('[data-testid="covers-save"]').click();
    await expect($('[data-testid="covers-hint"]')).toHaveText('Saved 1 cover.');
    await expect($(`[data-testid="covers-row"][data-path="${ANTICS}"]`)).toHaveAttribute('data-status', 'saved');
    await screenshot('90-find-covers-saved');
    expect(readFileSync(join(root, ANTICS), 'utf8')).toBe(
      expectedLibraryNote(ANTICS, '---\nArtist: Interpol\nYear: 2004\nlistened: 2026-10-07\ngenre:\nrating: 77\nfavorite tracks:\n---\n[[00. Music 2026 MOC|music 2026]]\n\n![[antics.png|240]]\n'),
    );
    const saved = readFileSync(join(root, 'Rating/music/_attachments/antics.png'));
    expect(['cover-1.png', 'cover-2.png', 'cover-3.png'].some((name) => readFileSync(join(FIXTURES, name)).equals(saved))).toBe(true);
    expect(readFileSync(join(root, IKIRU), 'utf8')).toBe(expectedLibraryNote(IKIRU, IKIRU_NOTE));
    await $('[data-testid="covers-done"]').click();
    await expect($('[data-testid="find-covers"]')).not.toBeExisting();
    await expect($('[data-testid="library-missing"]')).toHaveText('1 without a cover · Find covers');
  });

  it('finds a cover for one note on its page, then changes it: a new image beside the old one, the embed pointed at it', async () => {
    await $(`[data-testid="library-card"][data-path="${IKIRU}"]`).click();
    await $(`[data-testid="media-page"][data-path="${IKIRU}"]`).waitForDisplayed();
    await $('[data-testid="find-cover-open"]').click();
    await $('[data-testid="find-cover"]').waitForDisplayed();
    await browser.waitUntil(async () => (await $$('[data-testid="cover-choice"] [data-testid="lookup-cover"]').length) === 1, { timeoutMsg: 'no cover was offered' });
    await expect($('[data-testid="cover-choice"]')).toHaveAttribute('aria-pressed', 'true');
    await expect($('[data-testid="cover-choice"]')).toHaveText(expect.stringContaining('Best match'));
    await expect($('[data-testid="cover-where"]')).toHaveText('Saves the cover in Rating/kino/_attachments and fills Director, Genre.');
    await screenshot('91-find-cover');
    await $('[data-testid="cover-save"]').click();
    await expect($('[data-testid="find-cover"]')).not.toBeExisting();
    const file = join(root, IKIRU);
    const found = expectedLibraryNote(IKIRU, IKIRU_NOTE).replace('Director:\n', 'Director: Akira Kurosawa\n').replace('Genre:\n', 'Genre:\n  - drama\n').replace(/\n$/, '\n\n![[ikiru.png|200]]\n');
    await browser.waitUntil(() => readFileSync(file, 'utf8') === found, { timeout: 5000, timeoutMsg: 'the cover never reached the note' });
    const cover = $('[data-testid="media-page"] [data-testid="vault-image"]');
    await browser.waitUntil(async () => Number(await cover.getProperty('naturalWidth')) > 0, { timeoutMsg: 'the cover never showed' });
    await screenshot('92-media-page-found-cover');

    // "Change cover" shows over a cover when it is pointed at.
    await $('.media-cover-slot').moveTo();
    await expect($('[data-testid="find-cover-open"]')).toHaveText('Change cover');
    await $('[data-testid="find-cover-open"]').click();
    await expect($('[role="dialog"][aria-label="Change the cover"]')).toBeDisplayed();
    await browser.waitUntil(async () => (await $$('[data-testid="cover-choice"] [data-testid="lookup-cover"]').length) === 1, { timeoutMsg: 'no cover was offered' });
    await screenshot('93-change-cover');
    await $('[data-testid="cover-save"]').click();
    await expect($('[data-testid="find-cover"]')).not.toBeExisting();
    await browser.waitUntil(() => readFileSync(file, 'utf8') === found.replace('![[ikiru.png|200]]', '![[ikiru-2.png|200]]'), { timeout: 5000, timeoutMsg: 'the change never reached the note' });
    // The old image stays.
    expect(readFileSync(join(root, 'Rating/kino/_attachments/ikiru.png')).length).toBeGreaterThan(0);
  });

  it('shows a week and a day of Apple Calendar in the calendar', async () => {
    await $('[data-testid="open-calendar"]').click();
    const calendar = $('[data-testid="cal-view"]');
    await calendar.waitForDisplayed();
    // The calendar opens on this week; the demo's days are in August.
    for (let i = 0; i < 60 && (await calendar.getAttribute('data-start')) !== '2026-08-10'; i += 1) {
      const shown = (await calendar.getAttribute('data-start')) ?? '';
      await $(`[data-testid="cal-${shown > '2026-08-10' ? 'prev' : 'next'}"]`).click();
    }
    await expect(calendar).toHaveAttribute('data-start', '2026-08-10');
    await expect($('[data-testid="cal-title"]')).toHaveText('10 – 16 August');
    expect(await $$('[data-testid="cal-col"]').length).toBe(7);
    // The e2e build's Apple Calendar is in memory: an appointment on the 14th, and a holiday all that day.
    expect(await $$('[data-testid="cal-plan"]').length).toBe(1);
    await expect($('[data-testid="cal-col"][data-date="2026-08-14"] [data-testid="cal-plan"]')).toHaveText(expect.stringContaining('Dentist'));
    await expect($('[data-testid="cal-col"][data-date="2026-08-14"] [data-testid="cal-plan"]')).toHaveText(expect.stringContaining('check-up'));
    await expect($('[data-testid="cal-allday"]')).toHaveText(expect.stringContaining('Summer holiday'));
    // The time logged is the notes' minutes; the time blocks under their tasks aren't drawn.
    await expect($('[data-testid="cal-col"][data-date="2026-08-14"]')).not.toHaveText(expect.stringContaining('refactor the settings screen'));
    await expectCalendarEventCount(2);
    await browser.waitUntil(() => browser.execute(() => {
      const pane = document.querySelector('.main');
      const frame = document.querySelector('[data-testid="cal-view"]');
      const title = document.querySelector('[data-testid="cal-title"]');
      const timer = document.querySelector('[data-testid="timer"]');
      const today = document.querySelector('[data-testid="cal-today"]');
      const late = document.querySelector('[data-testid="cal-fold-late"]');
      if (!pane || !frame || !late || !timer || !today || !title) return false;
      const bounds = pane.getBoundingClientRect();
      const gap = bounds.bottom - late.getBoundingClientRect().bottom;
      return Math.abs(frame.getBoundingClientRect().width - bounds.width) <= 2
        && [title, timer, today].every((control) => control.getBoundingClientRect().top >= bounds.top)
        && Math.abs(gap) <= 2 && pane.scrollHeight <= pane.clientHeight + 1;
    }), { timeoutMsg: 'Calendar must fill its pane with the title, navigation, timer and late-hours control visible' });
    await screenshot('44-calendar-week');
    const fit = $('[data-testid="cal-zoom"]');
    await fit.click();
    await expect(fit).toHaveAttribute('aria-pressed', 'true');
    await browser.waitUntil(() => browser.execute(() => {
      const grid = document.querySelector('[data-testid="cal-grid"]');
      const columns = [...document.querySelectorAll('[data-testid="cal-col"]')];
      return grid && columns.length === 7 && grid.scrollWidth <= grid.clientWidth + 1
        && grid.scrollHeight <= grid.clientHeight + 1;
    }), { timeoutMsg: 'Fit week should show all seven days and the configured hours together' });
    await screenshot('44-calendar-fit-week');
    await fit.click();
    await expect(fit).toHaveAttribute('aria-pressed', 'false');
    await expect(calendar).toHaveAttribute('data-start', '2026-08-10');
    await $('[data-testid="cal-activity"]').click();
    await expect($('dialog[aria-modal="true"]')).toHaveText(expect.stringContaining('Weekly activity'));
    await screenshot('44-calendar-weekly-activity');
    await $('button[aria-label="Close weekly activity"]').click();
    const clock = $('[data-testid="cal-day-hours"]');
    await clock.click();
    await selectOption('.cal-hours-form [role="combobox"][aria-label="Day starts"]', String(8 * 60));
    await selectOption('.cal-hours-form [role="combobox"][aria-label="Day ends"]', String(23 * 60));
    await screenshot('44-calendar-day-hours');
    await $('[aria-label="Close day hours"]').click();
    await expect(clock).toHaveAttribute('aria-label', 'Day hours, 08:00 to 23:00');
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-calendar"]').click();
    await expect(clock).toHaveAttribute('aria-label', 'Day hours, 08:00 to 23:00');
    await clock.click();
    await selectOption('.cal-hours-form [role="combobox"][aria-label="Day starts"]', String(7 * 60));
    await selectOption('.cal-hours-form [role="combobox"][aria-label="Day ends"]', String(22 * 60));
    await $('[aria-label="Close day hours"]').click();
    await expect(clock).toHaveAttribute('aria-label', 'Day hours, 07:00 to 22:00');
    // Noon UTC on Friday becomes 02:00 Saturday across the date line.
    await $('[data-testid="cal-time-zone"]').click();
    await $('[aria-label="Search time zones"]').setValue('Kiritimati');
    await screenshot('44-calendar-zone-picker');
    await $('button=Pacific/Kiritimati').click();
    await expect($('[data-testid="cal-time-zone"]')).toHaveText(expect.stringContaining('Kiritimati'));
    await $('[data-testid="cal-fold-early"]').click();
    await expect($('[data-testid="cal-col"][data-date="2026-08-15"] [data-testid="cal-plan"]')).toHaveText(expect.stringContaining('02:00–03:00'));
    await expect($('[data-testid="cal-allday"]')).toHaveText(expect.stringContaining('Summer holiday'));
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-calendar"]').click();
    await expect($('[data-testid="cal-time-zone"]')).toHaveText(expect.stringContaining('Kiritimati'));
    await $('[data-testid="cal-time-zone"]').click();
    await $('button*=Follow Mac time zone').click();
    await expect($('[data-testid="cal-col"][data-date="2026-08-14"] [data-testid="cal-plan"]')).toHaveText(expect.stringContaining('Dentist'));


    await $('[data-testid="cal-day-head"][data-date="2026-08-14"]').click();
    await expect(calendar).toHaveAttribute('data-mode', 'day');
    await expect($('[data-testid="cal-title"]')).toHaveText('14 August');
    // The day's five tasks: the one the day page added, it deleted again.
    expect(await $$('[data-testid="cal-day-task"]').length).toBe(5);
    await browser.execute(() => document.querySelector('.main')?.scrollTo(0, 0));
    await $('[data-testid="cal-sources"]').click();
    const sources = $('dialog[open]');
    await expect(sources).toHaveText(expect.stringContaining('On this Mac'));
    await expect(sources).toHaveText(expect.stringContaining('Google'));
    await screenshot('45-calendar-accounts');
    await sources.$('label*=Holidays').click();
    await sources.$('button[aria-label="Close calendars"]').click();
    await expect($('[data-testid="cal-allday"]')).not.toBeExisting();
    await $('[data-testid="cal-sources"]').click();
    await sources.$('label*=Holidays').click();
    await sources.$('button[aria-label="Close calendars"]').click();
    await expect($('[data-testid="cal-allday"]')).toHaveText(expect.stringContaining('Summer holiday'));
    await screenshot('45-calendar-day');
    await $('[data-testid="cal-mode-week"]').click();
    await expect(calendar).toHaveAttribute('data-mode', 'week');
    await $('[data-testid="cal-mode-day"]').click();
    await expect(calendar).toHaveAttribute('data-start', '2026-08-14');
    await $('[data-testid="cal-mode-week"]').click();
    await expect(calendar).toHaveAttribute('data-start', '2026-08-10');
  });

  it('plans and edits a daily task, and deletes it from both places using either view', async () => {
    const path = `${DAYS}/12.08.2026.md`;
    const file = join(root, path);
    const before = readFileSync(file, 'utf8');
    const beforePlanning = snapshotVault(root);
    const planSelector = '[data-testid="cal-col"][data-date="2026-08-12"] [data-testid="cal-plan"]';
    const editPlan = async () => {
      // The embedded Actions driver emits two independent clicks with detail 0,
      // each hit-tested again. The first is a keyboard activation and the second
      // can hit a category in the newly opened editor. Send the browser sequence
      // to the original title and exercise the real double-click handler.
      await browser.execute((selector) => {
        const title = document.querySelector<HTMLElement>(selector + ' .cal-block-title');
        if (!title) throw new Error('Missing calendar block title');
        title.focus({ preventScroll: true });
        for (const detail of [1, 2]) {
          title.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
          if (document.querySelector('[data-testid="edit-task"]')) throw new Error('A single mouse click opened the editor');
        }
        title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
      }, planSelector);
      await expect($('[data-testid="edit-task-close"]')).toBeDisplayedInViewport();
    };
    // Press at 19:02 and drag to 20:00 on Wednesday, as a person would with the mouse.
    const draw = () => browser.execute((date) => {
      const column = document.querySelector(`[data-testid="cal-col"][data-date="${date}"]`);
      if (!column) throw new Error(`no column for ${date}`);
      const { top, height } = column.getBoundingClientRect();
      const at = (minutes: number) => ({ bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true, clientY: top + ((minutes - 7 * 60) / (15 * 60)) * height });
      column.dispatchEvent(new PointerEvent('pointerdown', at(19 * 60 + 2)));
      window.dispatchEvent(new PointerEvent('pointermove', at(19 * 60 + 30)));
      window.dispatchEvent(new PointerEvent('pointermove', at(20 * 60)));
      window.dispatchEvent(new PointerEvent('pointerup', at(20 * 60)));
    }, '2026-08-12');
    await draw();
    const popover = $('[data-testid="block-popover"]');
    await popover.waitForDisplayed();
    await expect(popover).toHaveText(expect.stringContaining('19:00–20:00'));
    await $('[data-testid="block-popover"] [data-testid="pick-new"]').setValue('evening run');
    await clickInPage('[data-testid="block-popover"] [data-testid="pick-category"][data-category="sport"]');
    await expect($('[data-testid="block-popover"] [data-testid="pick-new"]')).toBeFocused();
    // No calendar is called sport, so the plan goes to the default one.
    await expect($('[data-testid="plan-calendar"]')).toHaveAttribute('data-value', 'home');
    await browser.execute(() => document.querySelector('[data-testid="block-popover"]')?.scrollIntoView({ block: 'center' }));
    await screenshot('46-calendar-new-block');
    await $('[data-testid="block-save"]').click();
    // A seventh task, still open: plan done goes from 5 of 6 to 5 of 7, in the same write.
    const added = before
      .replace('    - 14:41–15:13\n', '    - 14:41–15:13\n- [ ] #daily/sport — evening run <!-- focus-id: 20260812-01 -->\n')
      .replace('\ndone: 83\n', '\ndone: 71\n');
    expect(added).not.toBe(before);
    await browser.waitUntil(() => readFileSync(file, 'utf8') === added, { timeout: 5000, timeoutMsg: 'the planned task never reached the note' });
    // In Calendar as Senioro writes it: the category as its title, the task's words in its notes.
    const plan = $(planSelector);
    await expect(plan).toHaveText(expect.stringContaining('sport'));
    await expect(plan).toHaveText(expect.stringContaining('evening run'));
    await expect(plan).toHaveAttribute('data-start', String(19 * 60));
    await expectCalendarEventCount(3);
    await browser.execute(() => document.querySelector('[data-testid="cal-col"][data-date="2026-08-12"] [data-testid="cal-plan"]')?.scrollIntoView({ block: 'center' }));
    await screenshot('56-calendar-plans');
    const beforeEdit = snapshotVault(root);
    await editPlan();
    await expect($('[data-testid="edit-task-category"][data-category="sport"]')).toHaveAttribute('aria-checked', 'true');
    await expect($('[data-testid="edit-task-text"]')).toHaveValue('evening run');
    await expect($('[data-testid="edit-task"]')).toHaveText(expect.stringContaining('12 Aug'));
    await screenshot('56-calendar-edit-task');
    await $('[data-testid="edit-task-category"][data-category="routine"]').click();
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"]')).not.toBeExisting();
    await expect(plan).toHaveText(expect.stringContaining('routine'));
    expect(readFileSync(file, 'utf8')).toBe(added.replace('#daily/sport — evening run', '#daily/routine — evening run'));
    await editPlan();
    await expect($('[data-testid="edit-task-category"][data-category="routine"]')).toHaveAttribute('aria-checked', 'true');
    await $('[data-testid="edit-task-category"][data-category="sport"]').click();
    await $('[data-testid="edit-task-text"]').setValue('evening intervals');
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"]')).not.toBeExisting();
    await expect(plan).toHaveText(expect.stringContaining('evening intervals'));
    await expect(plan).toHaveAttribute('data-start', String(19 * 60));
    expect(readFileSync(file, 'utf8')).toBe(added.replace('evening run', 'evening intervals'));
    expect(diffSnapshots(beforeEdit, snapshotVault(root))).toEqual([`changed: ${DAYS}/12.08.2026.md`]);
    const renamed = readFileSync(file, 'utf8');
    await editPlan();
    const completed = $('[data-testid="edit-task"] input[type="checkbox"]');
    await expect(completed).not.toBeSelected();
    await completed.click();
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"]')).not.toBeExisting();
    await expect(plan.$('[aria-label="Completed"]')).toExist();
    expect(readFileSync(file, 'utf8')).toContain('- [x] #daily/sport — evening intervals');
    await editPlan();
    await expect(completed).toBeSelected();
    await screenshot('56-calendar-completed-task');
    await completed.click();
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"]')).not.toBeExisting();
    await expect(plan.$('[aria-label="Completed"]')).not.toExist();
    expect(readFileSync(file, 'utf8')).toBe(renamed);
    expect(diffSnapshots(beforeEdit, snapshotVault(root))).toEqual([`changed: ${DAYS}/12.08.2026.md`]);

    await clickInPage(`${planSelector} [data-testid="cal-plan-delete"]`);
    const confirmation = $('[data-testid="delete-task"]');
    await expect(confirmation).toHaveText(expect.stringContaining('Linked events are also removed'));
    await screenshot('56-calendar-delete-task');
    await $('[data-testid="delete-task-confirm"]').click();
    await expect(plan).not.toBeExisting();
    expect(readFileSync(file, 'utf8')).toBe(before);

    await expect($('[data-testid="delete-task"]')).not.toBeExisting();
    await draw();
    // A second draft mounts a new popover and the saved block gets a new native element ID.
    const secondPopover = $('[data-testid="block-popover"]');
    await expect(secondPopover).toBeDisplayed();
    await secondPopover.$('[data-testid="pick-new"]').setValue('evening run');
    await clickInPage('[data-testid="block-popover"] [data-testid="pick-category"][data-category="sport"]');
    await $('[data-testid="block-save"]').click();
    await expect($(planSelector)).toHaveText(expect.stringContaining('evening run'));
    expect(readFileSync(file, 'utf8')).toBe(added);
    await openFolders(...foldersOf(path));
    await openNote(path);
    await showTab('Tasks');
    const taskLine = added.split('\n').findIndex((line) => line.includes('evening run'));
    const task = `[data-testid="task-card"][data-line="${taskLine}"]`;
    await expect($(task)).toHaveText(expect.stringContaining('evening run'));
    await scrollIntoView(task);
    await browser.execute((selector) => {
      const card = document.querySelector(selector);
      if (!card) throw new Error('The planned task is missing.');
      const { left, top } = card.getBoundingClientRect();
      card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left + 24, clientY: top + 24 }));
    }, task);
    await $('[data-testid="focus-menu-delete-task"]').click();
    await $('[data-testid="delete-task-confirm"]').click();
    await expect($('[data-testid="delete-task"]')).not.toBeExisting();
    expect(readFileSync(file, 'utf8')).toBe(before);
    await $('[data-testid="open-calendar"]').click();
    await expectCalendarEventCount(2);
    await expect($(planSelector)).not.toBeExisting();
    expect(diffSnapshots(beforePlanning, snapshotVault(root))).toEqual([]);
  });

  it('keeps the podcast artwork preference in app settings without changing existing notes', async () => {
    const before = snapshotVault(root);
    const settings = join(dirname(root), 'config', 'settings.json');
    const kept = () => (JSON.parse(readFileSync(settings, 'utf8')) as { podcasts?: { artwork?: string } }).podcasts?.artwork;
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-library"]').click();
    const artwork = '[data-testid="settings-podcast-artwork"]';
    await scrollIntoView('[data-testid="settings-podcasts"]');
    await expect($(artwork)).toHaveAttribute('data-value', 'show');
    await selectOption(artwork, 'episode');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await browser.waitUntil(() => kept() === 'episode', { timeoutMsg: 'the podcast preference was not saved' });
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-library"]').click();
    await expect($(artwork)).toHaveAttribute('data-value', 'episode');
    await selectOption(artwork, 'show');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await browser.waitUntil(() => kept() === 'show', { timeoutMsg: 'show thumbnails were not saved as the preference' });
    await scrollIntoView('[data-testid="settings-podcasts"]');
    await screenshot('85-settings-podcasts');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it("creates today's note from the home screen", async () => {
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="today-create"]').click();
    await expect(title()).toHaveText(TODAY);
    await expect($('[data-testid="periodic"][data-period="day"]')).toBeDisplayed();
    await $('[data-testid="sidebar-vault"]').click();
    await expect($('[data-testid="today-open"]')).toHaveAttribute('title', `Open ${TODAY}`);
  });

  it('workspace shortcuts: opens today with only its intended creation and leaves existing notes unchanged', async () => {
    const before = snapshotVault(root);
    await pressCommand('d', { shift: true });
    await expect(title()).toHaveText(TODAY);
    const path = await $('[data-testid="periodic"]').getAttribute('data-path');
    expect(path).toBeTruthy();
    const after = snapshotVault(root);
    expect(diffSnapshots(before, after)).toEqual(before.has(path!) ? [] : [`added: ${path}`]);
    await pressCommand('h', { shift: true });
    await pressCommand('d', { shift: true });
    await expect(title()).toHaveText(TODAY);
    expect(diffSnapshots(after, snapshotVault(root))).toEqual([]);
    await pressCommand('h', { shift: true });
  });

  it('opens Calendar and today’s daily note from the menu bar without changing the vault', async () => {
    const before = snapshotVault(root);
    await openTray();
    const toggle = $('[data-testid="tray-sound-toggle"]');
    await expect(toggle).toHaveAttribute('aria-label', 'Focus sound');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const volume = $('[aria-label="Sound volume"]');
    // The embedded driver synthesizes key events and cannot apply a range input's Home key.
    await browser.execute(() => {
      const slider = document.querySelector<HTMLInputElement>('[aria-label="Sound volume"]')!;
      slider.stepDown(100);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(volume).toHaveValue('0');
    await $('button=Rain').click();
    await $('[aria-label="Play Rain"]').click();
    await expect($('[aria-label="Pause Rain"]')).toBeDisplayed();
    await screenshot('tray-focus-sounds');
    await $('[data-testid="tray-open-calendar"]').click();
    await browser.switchToWindow('main');
    await expect($('[data-testid="cal-view"]')).toBeDisplayed();

    await openTray();
    await expect($('[aria-label="Pause Rain"]')).toBeDisplayed();
    await $('button=Brown noise').click();
    await expect($('button=Rain')).toHaveAttribute('aria-pressed', 'false');
    await $('[aria-label="Pause Brown noise"]').click();
    await expect($('[aria-label="Play Brown noise"]')).toBeDisplayed();
    await $('[data-testid="tray-open-daily"]').click();
    await browser.switchToWindow('main');
    await expect(title()).toHaveText(TODAY);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('shows the same time zone in Calendar and the menu bar', async () => {
    const expectTrayClock = async (timeZone?: string) => {
      await openTray();
      await browser.waitUntil(() => browser.execute(async (zone) => {
        const tauri = (window as unknown as { __TAURI__: { core: { invoke: (command: string) => Promise<{ day: string }> } } }).__TAURI__;
        const panel = await tauri.core.invoke('tray_state');
        const date = new Intl.DateTimeFormat('sv-SE', { timeZone: zone ?? undefined }).format(Date.now());
        const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone ?? undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        return panel.day === date && document.querySelector('.tray-clock')?.textContent === clock.format(Date.now());
      }, timeZone ?? null), { timeoutMsg: 'the tray clock did not follow the Calendar time zone' });
      await $('[data-testid="tray-open-calendar"]').click();
      await browser.switchToWindow('main');
    };
    await $('[data-testid="open-calendar"]').click();
    const zone = await browser.execute(() => {
      const now = new Date();
      const day = (timeZone?: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now);
      return day() === day('Pacific/Kiritimati') ? 'Pacific/Niue' : 'Pacific/Kiritimati';
    });
    const picker = $('[data-testid="cal-time-zone"]');
    await picker.click();
    await $('[aria-label="Search time zones"]').setValue(zone);
    await $(`button=${zone}`).click();
    await expect(picker).toHaveAttribute('title', `Calendar time zone · ${zone}`);
    await expectTrayClock(zone);
    await picker.click();
    await $('button*=Follow Mac time zone').click();
    await expect(picker).toHaveAttribute('title', expect.stringContaining('Mac time zone'));
    await expectTrayClock();
  });

  it("times a new task of today's with the stopwatch, shown on the timer's card and in the sidebar", async () => {
    await $('[data-testid="open-calendar"]').click();
    const back = $('[data-testid="cal-today"]');
    if (await back.isExisting()) await back.click();
    await $('[data-testid="timer-start"]').click();
    await $('[data-testid="timer-setup"] [data-testid="timer-mode-stopwatch"]').click();
    await $('[data-testid="timer-setup"] [data-testid="pick-new"]').setValue('e2e focus');
    await $('[data-testid="timer-setup"] [data-testid="pick-category"][data-category="code"]').click();
    await $('[data-testid="timer-go"]').click();
    await expect($('[data-testid="timer"]')).toHaveAttribute('data-state', 'running');
    await expect($('[data-testid="timer-pill"]')).toHaveText(expect.stringContaining('e2e focus'));
    const today = join(root, `${DAYS}/${TODAY}.md`);
    expect(readFileSync(today, 'utf8')).toContain('\n- [ ] #daily/code — e2e focus [minutes::0]\n');
    await browser.execute(() => {
      document.querySelector('.main')?.scrollTo(0, 0);
      document.querySelector('.sidebar-explorer')?.scrollTo(0, 0);
    });
    await screenshot('47-calendar-timer');
    await $('[data-testid="timer-pause"]').click();
    await expect($('[data-testid="timer"]')).toHaveAttribute('data-state', 'paused');
    await expect($('[role="timer"][aria-label="Time elapsed"]')).toBeDisplayed();
    await screenshot('47-calendar-timer-paused');
    await $('[data-testid="timer-resume"]').click();
    await expect($('[data-testid="timer"]')).toHaveAttribute('data-state', 'running');
    // Stopped within a minute: nothing to write.
    await $('[data-testid="timer-stop"]').click();
    await expect($('[data-testid="timer"]')).toHaveAttribute('data-state', 'idle');
    await expect($('[data-testid="timer-pill"]')).not.toBeExisting();
    expect(readFileSync(today, 'utf8')).not.toMatch(/e2e focus[^\n]*\n {4}- \d\d:\d\d/);
  });

  it('shows a menu bar Pomodoro on its daily task without a second start action', async () => {
    await openTray();
    const task = $('[aria-label="Start a round on e2e focus"]');
    await task.$('[data-testid="tray-start-25"]').click();
    await expect($('[data-testid="tray-now"]')).toHaveAttribute('data-state', 'running');
    await $('[data-testid="tray-open-daily"]').click();
    await browser.switchToWindow('main');
    await showTab('Tasks');
    const row = $('.task-item:has([aria-label="e2e focus"])');
    await expect(row.$('[data-testid="task-focus-time"]')).toHaveAttribute('aria-label', 'Pomodoro remaining');
    await expect(row.$('[data-testid="task-quick-focus"]')).not.toBeExisting();
    await screenshot('47-daily-task-focus');
    await openTray();
    await $('[data-testid="tray-pause"]').click();
    await expect($('[data-testid="tray-now"]')).toHaveAttribute('data-state', 'paused');
    await $('[data-testid="tray-open-daily"]').click();
    await browser.switchToWindow('main');
    await expect(row.$('[data-testid="task-focus-time"]')).toHaveText(expect.stringContaining('Paused'));
    await openTray();
    await $('[data-testid="tray-stop"]').click();
    await expect($('[data-testid="tray-now"]')).toHaveAttribute('data-state', 'idle');
    await $('[data-testid="tray-open-daily"]').click();
    await browser.switchToWindow('main');
    await expect(row.$('[data-testid="task-quick-focus"]')).toBeExisting();
  });

  it('folds a finished daily task in the menu bar and lets the user inspect it', async () => {
    await pressCommand('d', { shift: true });
    await showTab('Tasks');
    const tick = $('[data-testid="task-card-tick"][aria-label="e2e focus"]');
    await tick.click();
    await expect(tick).toBeSelected();
    const before = snapshotVault(root);
    await openTray();
    const summary = $('.tray-completed summary');
    const finished = $('.tray-completed .tray-task-label[title="e2e focus"]');
    await expect(summary).toBeDisplayed();
    await expect(finished).not.toBeDisplayed();
    await screenshot('tray-completed-collapsed');
    await summary.click();
    await expect(finished).toBeDisplayed();
    await screenshot('tray-completed-expanded');
    await summary.click();
    await expect(finished).not.toBeDisplayed();
    await $('[data-testid="tray-open-daily"]').click();
    await browser.switchToWindow('main');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('library controls: edits tags and Wikipedia favorites, opens new tabs and deletes the Markdown file', async () => {
    const before = snapshotVault(root);
    const path = 'Rating/music/Library controls test.md';
    await addByHand('album', { title: 'Library controls test', maker: 'Suede', rating: '80' });
    await $('[aria-label="Edit genres"]').click();
    await $('.library-dialog input').setValue('art rock');
    await $('.library-dialog').$('button=Done').click();
    await browser.waitUntil(() => readFileSync(join(root, path), 'utf8').includes('art rock'));
    await $('[aria-label="Edit tags"]').click();
    await $('.library-dialog input').setValue('relisten');
    await $('.library-dialog').$('button=Done').click();
    await browser.waitUntil(() => readFileSync(join(root, path), 'utf8').includes('relisten'));
    await $('[data-testid="find-tracks"]').click();
    await $('.track-search button').click();
    await $('.track-picker .add-result').waitForDisplayed();
    await $('.track-picker .add-result').click();
    await $('.track-picker [aria-label="Favorite We Are the Pigs"]').click();
    await screenshot('110-library-track-picker');
    await $('.track-picker .primary-button').click();
    await browser.waitUntil(() => readFileSync(join(root, path), 'utf8').includes('favorite tracks: ["We Are the Pigs"]'));
    await expect($('[data-testid="media-tracks"] [aria-label="Favorite We Are the Pigs"]')).toHaveAttribute('aria-pressed', 'true');
    await screenshot('111-library-properties');
    await $('[data-testid="media-library"]').click();
    await showLibraryAs('covers');
    const tabs = await workspaceTabs().length;
    await clickAs(`[data-testid="library-card"][data-path="${path}"]`, 'meta');
    await waitForNote(path);
    expect(await workspaceTabs().length).toBe(tabs + 1);
    await $('[data-testid="media-library"]').click();
    await clickAs(`[data-testid="library-card"][data-path="${path}"]`, 'right');
    await screenshot('112-library-context');
    await $('[data-testid="library-delete"]').click();
    await $('[data-testid="library-delete-confirm"]').click();
    await browser.waitUntil(() => !existsSync(join(root, path)), { timeoutMsg: 'the Markdown file was not removed' });
    await expect($(`[data-testid="library-card"][data-path="${path}"]`)).not.toBeExisting();
    const after = snapshotVault(root);
    const added = [...after.keys()].filter((key) => !before.has(key));
    expect(added).toHaveLength(1);
    deletedLibraryNote = added[0];
    expect(deletedLibraryNote).toMatch(/^\.trash\/epizen-[^/]+\/Library controls test\.md$/);
    expect(readFileSync(join(root, deletedLibraryNote!), 'utf8')).toContain('favorite tracks: ["We Are the Pigs"]');
    after.delete(deletedLibraryNote!);
    expect(diffSnapshots(before, after)).toEqual([]);
  });

  it('library controls: pages the list, reverses dates, filters by listened year and opens a calendar overlay', async () => {
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-library"]').click();
    await showTab('Albums');
    await showLibraryAs('list');
    expect(await $$('[data-testid="library-row"]').length).toBe(10);
    await $('[data-testid="library-show-more"]').click();
    expect(await $$('[data-testid="library-row"]').length).toBe(20);
    await $('[data-testid="list-sort"][data-sort="recent"]').click();
    await expect($('[data-testid="list-head"][data-column="date"]')).toHaveAttribute('aria-sort', 'ascending');
    await filterBy('[data-testid="year-filter"][data-year="2026"]');
    await closeTool('library-filter');
    expect(await browser.execute(() => [...document.querySelectorAll('[data-testid="row-date"]')].every((cell) => cell.textContent?.includes('2026')))).toBe(true);
    await openTool('library-sort');
    await screenshot('113-library-sort');
    await closeTool('library-sort');
    await $('[data-testid="library-calendar-open"]').click();
    await expect($('[role="dialog"][aria-label="Library calendar"]')).toBeDisplayed();
    await screenshot('114-library-calendar-overlay');
    await browser.keys(['Escape']);
    await expect($('[role="dialog"][aria-label="Library calendar"]')).not.toBeExisting();
  });

  it('library controls: retains the sidebar arrows and immediate task typing from PR 31', async () => {
    await showMonth('September 2026');
    const visible = await browser.execute(() => {
      const calendar = document.querySelector('[data-testid="calendar"]');
      if (!calendar) return false;
      const bounds = calendar.getBoundingClientRect();
      return [...calendar.querySelectorAll('.calendar-head .icon-button')].every((button) => {
        const box = button.getBoundingClientRect();
        return box.left >= bounds.left && box.right <= bounds.right && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('button') === button;
      });
    });
    expect(visible).toBe(true);
    await $('[data-testid="calendar-next"]').click();
    await expect($('[data-testid="calendar-month"]')).toHaveText('October 2026');
    await showMonth('August 2026');
    await $('[data-testid="calendar-day"][data-date="2026-08-14"]').click();
    await showTab('Tasks');
    await clickInPage('[data-testid="composer-category-trigger"]');
    await clickInPage('[data-testid="composer-category"][data-category="sport"]');
    await expect($('[data-testid="composer-text"]')).toBeFocused();
    await browser.keys('combined install check');
    await clickInPage('[data-testid="composer-add"]');
    await expect($('[data-testid="composer-text"]')).toBeFocused();
    await expect($('[data-testid="composer-text"]')).toHaveValue('');
    await browser.waitUntil(() => readFileSync(join(root, DAY), 'utf8').includes('- [ ] #daily/sport — combined install check'));
    await screenshot('115-combined-task-entry');
  });

  it('changed nothing in the library-calendar vault copy but the added media and covers, today note, rated album and daily task', () => {
    expect(diffSnapshots(snapshotVault(DEMO_VAULT), snapshotVault(root))).toEqual(
      [
        `added: ${DAYS}/${TODAY}.md`,
        ...(deletedLibraryNote ? [`added: ${deletedLibraryNote}`] : []),
        'added: Rating/music/Dog Man Star.md',
        'added: Rating/music/_attachments/dog-man-star.png',
        `added: ${EPISODE}`,
        `added: ${EPISODE_COVER}`,
        'added: Rating/kino/American Fiction.md',
        'added: Rating/kino/_attachments/american-fiction.png',
        `added: ${ANTICS}`,
        'added: Rating/music/_attachments/antics.png',
        `added: ${IKIRU}`,
        'added: Rating/kino/_attachments/ikiru.png',
        'added: Rating/kino/_attachments/ikiru-2.png',
        'changed: Rating/music/Glasshouse Weather.md',
        `changed: ${DAYS}/14.08.2026.md`,
      ].sort(),
    );
  });

  it('adds a custom album with local artwork and an ordered track list', async () => {
    const before = snapshotVault(root);
    const bytes = [...readFileSync(join(FIXTURES, 'cover-1.png'))];
    await $('[data-testid="open-library"]').click();
    await $('[data-testid="library-add"][data-kind="album"]').click();
    await $('[data-testid="add-manual"]').click();
    await $('[data-testid="add-title"]').setValue('Custom sessions');
    await $('[data-testid="add-maker"]').setValue('Demo artist');
    await $('.add-form textarea').setValue('Opening\nReprise\nOpening');
    await browser.execute((data) => {
      const file = new File([new Uint8Array(data)], 'Artwork.png', { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.querySelector<HTMLInputElement>('[aria-label="Cover image"]')!;
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, bytes);
    await expect($('img[alt="Selected cover"]')).toBeDisplayed();
    await screenshot('57-custom-album-cover-and-tracks');
    await $('[data-testid="add-save"]').click();
    const path = 'Rating/music/Custom sessions.md';
    const cover = 'Rating/music/_attachments/custom-sessions.png';
    await $(`[data-testid="media-page"][data-path="${path}"]`).waitForDisplayed();
    expect(readFileSync(join(root, path), 'utf8')).toContain('tracks:\n  - Opening\n  - Reprise\n  - Opening\n');
    expect(readFileSync(join(root, path), 'utf8')).toContain('![[custom-sessions.png|240]]');
    expect(readFileSync(join(root, cover))).toEqual(Buffer.from(bytes));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${path}`, `added: ${cover}`].sort());
  });
});
