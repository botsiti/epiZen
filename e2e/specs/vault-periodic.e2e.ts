import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addDays, formatDate, today as localToday } from '../../src/lib/dates';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';
import { DEMO_VAULT, FIXTURES, vaultCopy } from '../paths';
import {
  clickInPage, clickAs, frontTab, tabTitles, waitForNote,
  foldersOf,
  nextFrame,
  openFolders,
  openNote,
  prepareWindow,
  screenshot,
  scrollIntoView,
  selectOption,
  showMonth,
  showReviewYear,
  showTab,
} from '../support';

const root = join(dirname(vaultCopy()), 'periodic-vault');
const DAYS = 'Calendar/2026/days 2026';
const TODAY = (() => {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
})();
const title = () => $('[data-testid="note-title"]');
const DAY = `${DAYS}/14.08.2026.md`;

describe('the demo vault (periodic notes, monthly review and habits)', () => {
  before(async () => {
    await prepareWindow();
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="home"]').waitForDisplayed();
  });

  it('opens quests and statistics with period navigation', async () => {
    await $('[data-testid="open-quests"]').click();
    await expect($('[data-testid="quests-page"]')).toBeDisplayed();
    await expect($('.character-landscape')).toBeDisplayed();
    await expect($('.sphere-map')).toBeDisplayed();
    await screenshot('100-quests');
    await $('.quest-page-head .nav-chip').click();
    const displayedMonth = $('.insight-navigation strong');
    const currentMonth = await displayedMonth.getText();
    await clickInPage('#quest-log [aria-label="Previous month"]');
    await expect(displayedMonth).not.toHaveText(currentMonth);
    await scrollIntoView('#quest-log');
    await nextFrame();
    await screenshot('100-quest-log');
    await browser.setWindowSize(1024, 820);
    await $('[data-testid="open-statistics"]').click();
    await expect($('[data-testid="statistics-page"]')).toBeDisplayed();
    await $('[data-testid="activity-detail"]').waitForDisplayed();
    const gridPosition = await browser.execute(() => {
      const grid = document.querySelector<HTMLElement>('.activity-grid')!;
      return { left: grid.scrollLeft, max: grid.scrollWidth - grid.clientWidth };
    });
    expect(gridPosition.max).toBeGreaterThan(0);
    expect(gridPosition.left).toBeCloseTo(gridPosition.max, 0);
    const geometry = () => browser.execute(() => {
      const detail = document.querySelector('.activity-detail')!.getBoundingClientRect();
      const grid = document.querySelector('.activity-grid')!.getBoundingClientRect();
      return { height: detail.height, gridTop: grid.top };
    });
    const before = await geometry();
    // Populated and empty days keep the pointer's next target in the same place. The demo's
    // dated notes eventually leave the 52-week window, so fall back to its first day then.
    await expect($('[aria-label="Daily focus hours"]')).toHaveText(expect.stringContaining('5h+'));
    const populated = '.activity-dot:not([data-level="0"])';
    const firstDay = (await $(populated).isExisting()) ? populated : '.activity-dot';
    for (const selector of [firstDay, '.activity-dot[data-level="0"]']) {
      await browser.execute((css) => document.querySelector<HTMLElement>(css)?.focus({ preventScroll: true }), selector);
      await expect($(selector)).toHaveAttribute('aria-pressed', 'true');
      expect(await geometry()).toEqual(before);
      const widths = await browser.execute((css) => {
        const button = document.querySelector(css)!;
        return { dot: button.firstElementChild!.getBoundingClientRect().width, target: button.getBoundingClientRect().width };
      }, selector);
      expect(widths.dot).toBeGreaterThan(11);
      expect(widths.dot).toBeLessThan(widths.target);
    }
    await screenshot('101-statistics');
    await $('button=Pomodoro').click();
    await expect($('[data-testid="pomodoro-stats"]')).toBeDisplayed();
    await screenshot('101-statistics-pomodoro');
    await $('button=Focus time').click();
    await expect($('[data-testid="pomodoro-stats"]')).not.toBeExisting();
    await browser.setWindowSize(1280, 820);
  });

  it('opens a daily note from the sidebar as its page', async () => {
    await openFolders('Calendar', 'Calendar/2026', DAYS);
    await openNote(`${DAYS}/14.08.2026.md`);
    await expect(title()).toHaveText('14.08.2026');
    await expect($('[data-testid="hero-title"]')).toHaveText('14 August');
    await expect($('[data-testid="periodic"][data-period="day"]')).toHaveText(expect.stringContaining('Busy but calm.'));
    await screenshot('04-daily-note');
  });

  it('sleep duration: saves hours and minutes together without changing any other note content', async () => {
    await openFolders(...foldersOf(DAY));
    await openNote(DAY);
    await showTab('Overview');
    const original = readFileSync(join(root, DAY), 'utf8');
    const before = snapshotVault(root);
    const hours = $('[data-testid="sleep-hours"]'); const minutes = $('[data-testid="sleep-minutes"]');
    await hours.setValue('7');
    await minutes.setValue('30');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await browser.keys('Enter');
    await browser.waitUntil(() => readFileSync(join(root, DAY), 'utf8') === original.replace(/^sleep:.*$/m, 'sleep: 7.5'));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`changed: ${DAY}`]);
    await expect(hours).toHaveValue('7'); await expect(minutes).toHaveValue('30');
    await scrollIntoView('[data-testid="check-in"]');
    await screenshot('150-sleep-hours-minutes');
    await browser.setWindowSize(900, 820);
    await scrollIntoView('[data-testid="check-in"]');
    await screenshot('151-sleep-hours-minutes-narrow');
    await minutes.setValue('60'); await browser.keys('Enter');
    await expect($('[aria-label="Sleep duration"] [role="alert"]')).toHaveText(expect.stringContaining('0 to 59'));
    expect(readFileSync(join(root, DAY), 'utf8')).toBe(original.replace(/^sleep:.*$/m, 'sleep: 7.5'));
    const previous = Math.round(Number(original.match(/^sleep:\s*(\S+)/m)![1]) * 60);
    await hours.setValue(String(Math.floor(previous / 60))); await minutes.setValue(String(previous % 60));
    await browser.keys('Enter');
    await browser.waitUntil(() => readFileSync(join(root, DAY), 'utf8') === original);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await browser.setWindowSize(1280, 820);
  });

  it('goes up from the day to its week, and from the week to its month', async () => {
    await $('[data-testid="nav-week"]').click();
    await expect(title()).toHaveText('2026-W33 - 10.08.26');
    await showTab('Overview');
    await screenshot('05-weekly-note');
    await $('[data-testid="nav-month"]').click();
    await expect(title()).toHaveText('08.26 RPG');
    await showTab('Overview');
    await expect($('[data-testid="hero-title"]')).toHaveText('August 2026');
    await screenshot('06-monthly-note');
  });

  it('opens an album from the covers of what the month listened to', async () => {
    await $('[data-testid="mini-covers"] button[title="listened: Glasshouse Weather"]').click();
    await expect(title()).toHaveText('Glasshouse Weather');
    const cover = $('[data-testid="vault-image"]');
    await cover.waitForDisplayed();
    await browser.waitUntil(async () => Number(await cover.getProperty('naturalWidth')) > 0, {
      timeoutMsg: 'the cover never loaded',
    });
    await screenshot('07-album');
  });

  it('creates the missing day before with built-in text', async () => {
    await openFolders(...foldersOf(`${DAYS}/01.08.2026.md`));
    await openNote(`${DAYS}/01.08.2026.md`);
    await $('[data-testid="nav-prev"]').click();
    await expect(title()).toHaveText('31.07.2026');
    expect(readFileSync(join(root, `${DAYS}/31.07.2026.md`), 'utf8')).toContain('### Tasks');
    await screenshot('10-day-from-link');
  });

  it('opens the day, week and month notes from the calendar', async () => {
    await showMonth('September 2026');
    // Library styles must not push the sidebar's month controls outside its hit area.
    const controlsVisible = await browser.execute(() => {
      const calendar = document.querySelector('[data-testid="calendar"]');
      if (!calendar) return false;
      const bounds = calendar.getBoundingClientRect();
      return [...calendar.querySelectorAll('.calendar-head .icon-button')].every((button) => {
        const box = button.getBoundingClientRect();
        return box.left >= bounds.left && box.right <= bounds.right &&
          document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('button') === button;
      });
    });
    expect(controlsVisible).toBe(true);
    await $('[data-testid="calendar-next"]').click();
    await expect($('[data-testid="calendar-month"]')).toHaveText('October 2026');
    await $('[data-testid="calendar-prev"]').click();
    await expect($('[data-testid="calendar-month"]')).toHaveText('September 2026');
    await screenshot('14-calendar-month-controls');
    await showMonth('August 2026');
    await $('[data-testid="calendar-day"][data-date="2026-08-14"]').click();
    await expect(title()).toHaveText('14.08.2026');
    await screenshot('14-calendar');
    await $('[data-testid="calendar-week"][data-week="33"]').click();
    await expect(title()).toHaveText('2026-W33 - 10.08.26');
    await $('[data-testid="calendar-month"]').click();
    await expect(title()).toHaveText('08.26 RPG');
  });

  it('creates a missing day with built-in text, in its folder', async () => {
    const before = snapshotVault(root);
    await showMonth('July 2026');
    await $('[data-testid="calendar-day"][data-date="2026-07-30"]').click();
    await expect(title()).toHaveText('30.07.2026');
    const text = readFileSync(join(root, `${DAYS}/30.07.2026.md`), 'utf8');
    expect(text).toMatch(/^---\nperiod: day\ndate: 2026-07-30\n/);
    expect(text).toContain('### Tasks');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${DAYS}/30.07.2026.md`]);
    await screenshot('15-new-day');
  });

  it('shows a day as a page, and writes back only what is ticked, set or added there', async () => {
    await showMonth('August 2026');
    await $('[data-testid="calendar-day"][data-date="2026-08-14"]').click();
    await showTab('Overview');
    // Plan done is the share of ticked tasks: 3 of 5.
    await expect($('[data-testid="tile-plan"]')).toHaveText(expect.stringContaining('60%'));
    await expect($('[data-testid="tile-time"]')).toHaveText(expect.stringContaining('4h 19m'));
    await expect($('[data-testid="tile-xp"]')).toHaveText(expect.stringContaining('259'));
    await expect($('[data-testid="tile-habits"]')).toHaveText(expect.stringContaining('4 / 7'));
    await expect($('[data-testid="time-card"]')).toHaveText(expect.stringContaining('dog'));
    await screenshot('22-daily-dashboard');

    const file = join(root, `${DAYS}/14.08.2026.md`);
    const read = () => readFileSync(file, 'utf8');
    const before = read();
    const addCapture = '[data-testid="activity-add-button"]';
    const quickText = '[data-testid="quick-entry-text"]';
    await $(addCapture).waitForExist();
    await scrollIntoView(addCapture);
    await screenshot('22a-daily-activity');
    await $(addCapture).click();
    await $(quickText).waitForDisplayed();
    await $(quickText).setValue('Draft for the project meeting');
    await screenshot('22b-quick-entry');
    await browser.keys(['Escape']);
    await expect($(quickText)).not.toBeExisting();
    await $(addCapture).click();
    await expect($(quickText)).toHaveValue('Draft for the project meeting');
    await $('[data-testid="quick-entry-clear"]').click();
    await $('.quick-entry-dialog [aria-label="Close"]').click();
    await expect($(quickText)).not.toBeExisting();
    expect(read()).toBe(before);
    await scrollIntoView('[data-testid="tile-plan"]');
    const task = '- [ ] #daily/code — refactor the settings screen [minutes::58]';
    const line = before.split('\n').indexOf(task);
    expect(line).toBeGreaterThan(0);
    await $(`[data-testid="dash-task"][data-line="${line}"]`).click();
    // The tick, and the plan done it makes (4 of 5), in one write.
    const ticked = before.replace(task, task.replace('[ ]', '[x]')).replace('\ndone: 60\n', '\ndone: 80\n');
    await browser.waitUntil(() => read() === ticked, { timeout: 5000, timeoutMsg: 'the tick never reached the note' });
    await expect($('[data-testid="tile-plan"]')).toHaveText(expect.stringContaining('80%'));

    // Mood is out of 5, as in the vault; the third segment sets 3.
    await $('[data-testid="check-in"] [data-metric="mood"] [data-value="3"]').click();
    const mood = ticked.replace('\nmood: 5\n', '\nmood: 3\n');
    await browser.waitUntil(() => read() === mood, { timeout: 5000, timeoutMsg: 'the mood never reached the note' });

    // The summary is written in place, into the summary callout.
    await $('[data-testid="summary"]').click();
    await $('[data-testid="summary-field"]').waitForDisplayed();
    // Typed over the old words as macOS sends typing: the driver's clear doesn't reach React.
    await browser.execute((value) => {
      const field = document.querySelector<HTMLTextAreaElement>('[data-testid="summary-field"]');
      field?.focus();
      field?.select();
      document.execCommand('insertText', false, value);
      field?.blur();
    }, 'Busy, calm, and the page shipped.');
    const summarised = mood.replace('> Busy but calm.\n', '> Busy, calm, and the page shipped.\n');
    await browser.waitUntil(() => read() === summarised, { timeout: 5000, timeoutMsg: 'the summary never reached the note' });

    await showTab('Tasks');
    await clickInPage('[data-testid="composer-category-trigger"]');
    expect(await $$('[data-testid="composer-category"][aria-checked="true"]').length).toBe(1);
    await clickInPage('[data-testid="composer-category"][data-category="sport"]');
    await expect($('[data-testid="composer-category-trigger"]')).toHaveText('sport');
    await expect($('[data-testid="composer-text"]')).toBeFocused();
    await screenshot('25-day-task-composer');
    await browser.keys('evening run');
    await clickInPage('[data-testid="composer-add"]');
    await expect($('[data-testid="composer-text"]')).toBeFocused();
    // A new task has no minutes; they are set on its card once it is on the list.
    const listed = summarised
      .replace('    - 16:37–17:09\n', '    - 16:37–17:09\n- [ ] #daily/sport — evening run\n')
      .replace('\ndone: 80\n', '\ndone: 67\n');
    await browser.waitUntil(() => read() === listed, { timeout: 5000, timeoutMsg: 'the new task never reached the note' });
    const card = $(`[data-testid="task-card"][data-line="${listed.split('\n').indexOf('- [ ] #daily/sport — evening run')}"]`);
    await card.$('[data-testid="task-minutes"]').click();
    await card.$('[data-testid="task-minutes-field"]').setValue('30');
    await browser.keys('Enter');
    // A sixth task, still open: plan done goes to 4 of 6.
    const added = summarised
      .replace('    - 16:37–17:09\n', '    - 16:37–17:09\n- [ ] #daily/sport — evening run [minutes::30]\n')
      .replace('\ndone: 80\n', '\ndone: 67\n');
    await browser.waitUntil(() => read() === added, { timeout: 5000, timeoutMsg: 'the minutes never reached the note' });
    expect(await $$('[data-testid="task-card"]').length).toBe(6);
    // Add and tick an actionable subtask under the new task.
    const addedCard = $(`[data-testid="task-card"][data-line="${added.split('\n').indexOf('- [ ] #daily/sport — evening run [minutes::30]')}"]`);
    await addedCard.$('[data-testid="task-add-subtask"]').click();
    await addedCard.$('[data-testid="subtask-add-input"]').setValue('Warm up stretch');
    await browser.keys('Enter');
    await browser.waitUntil(() => read().includes('    - [ ] Warm up stretch'), { timeout: 5000, timeoutMsg: 'the subtask never reached the note' });
    await addedCard.$('[data-testid="subtask-tick"]').click();
    await browser.waitUntil(() => read().includes('    - [x] Warm up stretch'), { timeout: 5000, timeoutMsg: 'the subtask tick never reached the note' });
    await screenshot('25-day-tasks');

    // A right-click edits a task in place: new words, the same category and minutes.
    const evening = `[data-testid="task-card"][data-line="${added.split('\n').indexOf('- [ ] #daily/sport — evening run [minutes::30]')}"]`;
    // Right-clicks where the card is on screen, and says where.
    const rightClick = (selector: string) =>
      browser.execute((css) => {
        const box = document.querySelector(css)?.getBoundingClientRect();
        const at = { x: (box?.left ?? 0) + 24, y: (box?.top ?? 0) + 24 };
        document.querySelector(css)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }));
        return at;
      }, selector);
    await scrollIntoView(evening);
    const clicked = await rightClick(evening);
    await $('[data-testid="focus-menu"]').waitForDisplayed();
    // The menu opens at the pointer, not where the page's frame would put a fixed menu.
    const menu = await browser.execute(() => document.querySelector('[data-testid="focus-menu"]')?.getBoundingClientRect().toJSON() as { left: number; top: number } | undefined);
    expect(Math.abs((menu?.left ?? -999) - clicked.x)).toBeLessThan(2);
    expect(Math.abs((menu?.top ?? -999) - clicked.y)).toBeLessThan(2);
    await $('[data-testid="focus-menu-edit"]').click();
    await $('[data-testid="edit-task-text"]').waitForDisplayed();
    // A concurrent Markdown editor replaces the task in the disposable vault.
    const outside = added.replace('evening run [minutes::30]', 'outside revision [minutes::30]');
    writeFileSync(file, outside);
    await browser.execute((value) => {
      const field = document.querySelector<HTMLInputElement>('[data-testid="edit-task-text"]');
      field?.focus();
      field?.select();
      document.execCommand('insertText', false, value);
    }, 'evening run by the river');
    await screenshot('54-edit-task');
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"] [role="alert"]')).toHaveText(expect.stringContaining('This task changed'));
    await expect($('[data-testid="edit-task-text"]')).toHaveValue('evening run by the river');
    expect(read()).toBe(outside);
    writeFileSync(file, added);
    await $('[data-testid="edit-task-retry"]').click();
    await expect($('[data-testid="edit-task-status"]')).toHaveText('Saved');
    await $('[data-testid="edit-task-close"]').click();
    await expect($('[data-testid="edit-task"]')).not.toBeExisting();
    const edited = added.replace('evening run [minutes::30]', 'evening run by the river [minutes::30]');
    await browser.waitUntil(() => read() === edited, { timeout: 5000, timeoutMsg: 'the edit never reached the note' });

    // And deletes it, with its minutes: plan done goes back to 4 of 5.
    await rightClick(evening);
    await $('[data-testid="focus-menu-delete-task"]').click();
    await $('[data-testid="delete-task"]').waitForDisplayed();
    await screenshot('55-delete-task');
    await $('[data-testid="delete-task-confirm"]').click();
    await browser.waitUntil(() => read() === summarised, { timeout: 5000, timeoutMsg: 'the deletion never reached the note' });
    expect(await $$('[data-testid="task-card"]').length).toBe(5);

    await showTab('Habits');
    expect(await $$('[data-testid="habit-pill"]').length).toBe(7);
    await screenshot('27-day-habits');
    await showTab('CBT');
    await screenshot('28-day-stream');

    // A thought record, walked through the wizard, lands as one row in a table under the stream.
    await $('[data-testid="hero-record"]').click();
    await $('[data-testid="wizard-situation"]').setValue('Reviewed the day and thought I am behind');
    await $('[data-testid="wizard-continue"]').click();
    await $('[data-testid="shade"][data-shade="Disappointed"]').click();
    await screenshot('40-thought-wizard');
    await $('[data-testid="wizard-continue"]').click();
    await $('[data-testid="trap"][data-trap="All-or-nothing"]').click();
    await $('[data-testid="wizard-continue"]').click();
    await $('[data-testid="wizard-balanced"]').setValue('Partial still counts.');
    await $('[data-testid="wizard-continue"]').click();
    await $('[data-testid="wheel-core"][data-emotion="Peaceful"]').click();
    await $('[data-testid="shade"][data-shade="Calm"]').click();
    await $('[data-testid="wizard-continue"]').click();
    await $('[data-testid="wizard-continue"]').click();
    const row = /\n\n\| \*\*situation\/self-criticism\*\*.*\n\| --- \| --- \| --- \| --- \| --- \|\n\| \[\d\d:\d\d\] Reviewed the day and thought I am behind \| Disappointed \| All-or-nothing \| Partial still counts\. \| Calm \|\n$/;
    await browser.waitUntil(() => read().startsWith(summarised.replace(/\n$/, '')) && row.test(read().slice(summarised.length - 1)), {
      timeout: 5000,
      timeoutMsg: 'the thought record never reached the note',
    });
    expect(await $$('[data-testid="record"]').length).toBe(1);
    await screenshot('41-thought-records');
    await showTab('Overview');
  });

  it('sums a week from its seven days, and a month from its days and weeks', async () => {
    await $('[data-testid="calendar-week"][data-week="33"]').click();
    await showTab('Overview');
    await expect($('[data-testid="periodic"][data-period="week"]')).toBeDisplayed();
    expect(await $$('[data-testid="day-card"]').length).toBe(7);
    await expect($('[data-testid="reflections"]')).toBeDisplayed();
    await screenshot('23-weekly-dashboard');
    await showTab('Habits');
    await expect($('[data-testid="habit-grid"]')).toBeDisplayed();
    await screenshot('30-week-habits');
    await showTab('Days');
    const friday = $('[data-testid="day-row"]*=Fri 14 Aug');
    await expect(friday).toHaveText(expect.stringContaining('6h 6m'));
    await screenshot('week-sleep-durations');
    await showTab('Stats');
    await expect($('.trend-plot')).toBeDisplayed();
    await screenshot('31-week-stats');

    // Ticking a weekly quest writes its box, its done date and today's XP stamp into the weekly note.
    await showTab('Quests');
    expect(await $$('[data-testid="quest-card"]').length).toBeGreaterThan(2);
    await screenshot('42-week-quests');
    const weekFile = join(root, 'Calendar/2026/weeks/2026-W33 - 10.08.26.md');
    const weekBefore = readFileSync(weekFile, 'utf8');
    const quest = '- [ ] #quest/weekly - Call an old friend [xp::150] [spheres::Social] [tier::common]';
    expect(weekBefore).toContain(`${quest}\n`);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const ticked = `${quest.replace('[ ]', '[x]')} [done::${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}]\n    - ${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} :: +150 XP`;
    await $('button[aria-label="Complete Call an old friend"]').click();
    await browser.waitUntil(() => readFileSync(weekFile, 'utf8') === weekBefore.replace(quest, ticked), {
      timeout: 5000,
      timeoutMsg: 'the quest never reached its weekly note',
    });
    await showTab('Overview');

    await $('[data-testid="calendar-month"]').click();
    await showTab('Overview');
    await expect($('[data-testid="periodic"][data-period="month"]')).toBeDisplayed();
    expect(await $$('[data-testid="heatmap-day"]').length).toBe(31);
    await screenshot('24-monthly-dashboard');
    await showTab('Habits');
    const habit = '[data-testid="habit-grid"] .habit-row';
    await scrollIntoView(habit);
    await browser.execute((css) => {
      const row = document.querySelector<HTMLElement>(css)!;
      row.focus({ preventScroll: true });
    }, habit);
    const streak = $(habit).$('[role="tooltip"]');
    await expect(streak).toBeDisplayed();
    await expect(streak).toHaveText(expect.stringMatching(/Longest streak · \d+ days? · Aug/));
    await screenshot('24-month-habit-streak');
    await showTab('Weeks');
    expect(await $$('[data-testid="week-card"]').length).toBe(6);
    await screenshot('32-month-weeks');
    await showTab('Stats');
    await expect($('.trend-plot')).toBeDisplayed();
    await screenshot('33-month-stats');
    await showTab('Quests');
    await expect($('.mythic-shelf')).toBeDisplayed();
    await screenshot('43-month-quests');
    await showTab('Overview');
  });

  it("writes the running week's Plus, Minus and Next, adds a quest to it, and a chapter to that quest's log", async () => {
    await showMonth('September 2026');
    await $('[data-testid="calendar-week"][data-week="40"]').click();
    await expect(title()).toHaveText('2026-W40 - 28.09.26');
    const file = join(root, 'Calendar/2026/weeks/2026-W40 - 28.09.26.md');
    const read = () => readFileSync(file, 'utf8');
    const before = read();
    // The week as the vault's weekly template leaves it: a second Plus, "Goals", and a dash under each heading.
    expect(before).toContain('\n#### Plus\nGoals\n\n#### Plus\n-\n\n#### Minus\n-\n\n#### Next\n-\n\n\n#### Statistics\n');

    // Each card writes its own section, in place, as the Obsidian weekly dashboard's Save does.
    await showTab('Overview');
    await scrollIntoView('[data-testid="reflections"]');
    const card = (heading: string) => `[data-testid="reflection"][data-heading="${heading}"]`;
    await $(`${card('Plus')} [data-testid="reflection-field"]`).setValue('Two deep mornings');
    await expect($(`${card('Plus')} [role="status"]`)).toHaveText('Saved');
    const plus = before.replace('\n#### Plus\nGoals\n\n', '\n#### Plus\nTwo deep mornings\n');
    await browser.waitUntil(() => read() === plus, { timeout: 5000, timeoutMsg: 'Plus never reached the note' });
    await $(`${card('Minus')} [data-testid="reflection-field"]`).setValue('Phone at night');
    await expect($(`${card('Minus')} [role="status"]`)).toHaveText('Saved');
    const minus = plus.replace('\n#### Minus\n-\n\n', '\n#### Minus\nPhone at night\n');
    await browser.waitUntil(() => read() === minus, { timeout: 5000, timeoutMsg: 'Minus never reached the note' });
    await $(`${card('Next')} [data-testid="reflection-field"]`).setValue('A long run on Saturday');
    await expect($(`${card('Next')} [role="status"]`)).toHaveText('Saved');
    const reflected = minus.replace('\n#### Next\n-\n\n\n', '\n#### Next\nA long run on Saturday\n');
    await browser.waitUntil(() => read() === reflected, { timeout: 5000, timeoutMsg: 'Next never reached the note' });
    await expect($(card('Next'))).toHaveText(expect.stringContaining('Saved'));
    await screenshot('60-week-reflections');

    // A new quest: the first sphere is the main one, the second a bonus at 30%; Epic sets 1000 XP.
    await showTab('Quests');
    await $('[data-testid="quest-new"]').click();
    await $('[data-testid="quest-title"]').setValue('Read 100 pages');
    await $('[data-testid="quest-sphere"][data-sphere="Personal Growth"]').click();
    await $('[data-testid="quest-sphere"][data-sphere="Spiritual"]').click();
    await $('[data-testid="quest-tier"][data-tier="epic"]').click();
    // Set as typing sets it: the driver's clear doesn't reach React.
    await browser.execute((value) => {
      const field = document.querySelector<HTMLInputElement>('[data-testid="quest-target"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
      field?.dispatchEvent(new Event('input', { bubbles: true }));
    }, '100');
    await expect($('[data-testid="quest-total"]')).toHaveText('Personal Growth 1000 · bonus +300 · 1300 XP in all once done');
    expect(await browser.execute(() => [...document.querySelectorAll('.quest-sphere-name')].every(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().height < 24))).toBe(true);
    await screenshot('61-quest-composer');
    await $('[data-testid="quest-add"]').click();
    const quest = '- [ ] #quest/weekly - Read 100 pages [xp::1000] [spheres::Personal Growth, Spiritual:30] [tier::epic] [target::100] [current::0]';
    // After the week's last quest, before the template's hint, as the dashboard's composer puts it.
    const added = reflected.replace('\nAdd real weekly quests', `\n${quest}\nAdd real weekly quests`);
    await browser.waitUntil(() => read() === added, { timeout: 5000, timeoutMsg: 'the quest never reached the weekly note' });
    await expect($('[data-testid="quest-status"]')).toHaveText('Saved');
    await scrollIntoView('button[aria-label="Details of Read 100 pages"]');
    expect(await $$('[data-testid="quest-sphere"][aria-pressed="true"]').length).toBe(0);
    await expect($('[data-testid="quest-target"]')).toHaveValue('0');
    await expect($('[data-tier="rare"]')).toHaveAttribute('aria-checked', 'true');
    await screenshot('62-quest-added');

    // Its detail, and a chapter for its adventure log, added with ⌘ + Enter.
    await $('button[aria-label="Details of Read 100 pages"]').click();
    await $('[data-testid="quest-detail"]').waitForDisplayed();
    await expect($('[data-testid="quest-detail-title"]')).toHaveText('Read 100 pages');
    await expect($('[data-testid="quest-detail-earned"]')).toHaveText('+0 XP');
    await screenshot('63-quest-detail');
    await $('[data-testid="chapter-field"]').setValue('Forty pages on the train.');
    await browser.execute(() =>
      document.querySelector('[data-testid="chapter-field"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })),
    );
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const chaptered = added.replace(`${quest}\n`, `${quest}\n    - ${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} :: Forty pages on the train.\n`);
    await browser.waitUntil(() => read() === chaptered, { timeout: 5000, timeoutMsg: 'the chapter never reached the weekly note' });
    expect(await $$('[data-testid="chapter"]').length).toBe(1);
    await expect($('[data-testid="chapter-field"]')).toHaveValue('');
    await screenshot('64-quest-chapter');
    await $('[data-testid="quest-detail-close"]').click();
    await expect($('[data-testid="quest-detail"]')).not.toBeExisting();

    // A quest whose log holds two chapters alike, each on its own line.
    await $('button[aria-label="Details of Three deep-work mornings"]').click();
    await $('[data-testid="quest-detail"]').waitForDisplayed();
    expect(await $$('[data-testid="chapter"]').length).toBe(2);
    await screenshot('65-quest-log');
    await $('[data-testid="quest-detail-close"]').click();
    expect(read()).toBe(chaptered);
    await showTab('Overview');
  });

  it('keeps the periodic notes setup in Settings', async () => {
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-periodic"]').click();
    await expect($('[data-testid="settings-day-format"]')).toHaveValue('DD.MM.YYYY');
    await expect($('[data-testid="settings-day"]')).toHaveText(expect.stringContaining('This day:'));
    await screenshot('16-settings');
  });

  it('keeps optional periodic features in settings without changing notes', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="settings-nav-plugins"]').click();
    const habits = () => $('[aria-label="Enable Habits"]');
    const records = () => $('[aria-label="Enable CBT"]');
    await habits().click();
    await records().click();
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await openFolders(...foldersOf(DAY));
    await openNote(DAY);
    await showTab('Overview');
    await expect($('[data-testid="hero-record"]')).not.toBeExisting();
    await expect($('[data-testid="tile-habits"]')).not.toBeExisting();
    await $('[data-testid="open-settings"]').click();
    expect(await habits().isSelected()).toBe(false);
    expect(await records().isSelected()).toBe(false);
    await habits().click();
    await records().click();
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('shows the chosen lifetime on Home and Summaries', async () => {
    if (!(await $('[data-testid="settings"]').isExisting())) await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings-nav-home"]').click();
    await $('[data-testid="settings-birth-date"]').setValue('1998-03-21');
    await $('[data-testid="settings-lifetime-years"]').setValue('95');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await screenshot('37-settings-lifetime');
    await $('[data-testid="sidebar-vault"]').click();
    await expect($('[data-testid="memento"]')).toHaveText(expect.stringContaining('95-year lifetime'));
    const percent = await $('[data-span="Lifetime"] .memento-share').getText();
    await screenshot('35-home-lifetime');
    await $('[data-testid="open-summaries"]').click();
    await expect($('.summaries-progress-card:last-child')).toHaveText(expect.stringContaining(percent));
    await expect($('.summaries-progress-card:last-child')).toHaveText(expect.stringContaining('95-year lifetime'));
  });

  it('changed nothing in the periodic vault copy but the created days, edited daily note and written weeks', () => {
    expect(diffSnapshots(snapshotVault(DEMO_VAULT), snapshotVault(root))).toEqual(
      [
        `added: ${DAYS}/30.07.2026.md`,
        `added: ${DAYS}/31.07.2026.md`,
        `changed: ${DAYS}/14.08.2026.md`,
        'changed: Calendar/2026/weeks/2026-W33 - 10.08.26.md',
        'changed: Calendar/2026/weeks/2026-W40 - 28.09.26.md',
      ].sort(),
    );
  });

  it('saves monthly reflections, finances and life areas, and preserves a conflicting draft', async () => {
    const path = 'Calendar/2026/months 2026/09.26 RPG.md';
    const full = join(root, path);
    await openFolders(...foldersOf(path));
    await openNote(path);
    const before = snapshotVault(root);
    const read = () => readFileSync(full, 'utf8');
    const original = read();
    await showTab('Reflection');
    await $('[data-field="summary"] textarea').setValue('A month of useful work.');
    await expect($('[data-field="summary"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('A month of useful work.'));
    await showTab('Expenses');
    await $('[data-field="expenses"] textarea').setValue('Rent and travel.');
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('Rent and travel.'));
    await showTab('Wheel of Life');
    await $('[data-sphere="Health/Fitness"]').click();
    await $('[aria-label="Rate Health/Fitness 7 out of 10"]').click();
    await expect($('[aria-label="Rate Health/Fitness 7 out of 10"]')).toHaveAttribute('aria-pressed', 'true');
    await $('[data-field="sphere:Health/Fitness"] textarea').setValue('I made time to recover.');
    await expect($('[data-field="sphere:Health/Fitness"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('I made time to recover.'));
    expect(read()).toContain('- Health/Fitness: 7 — I made time to recover.');
    expect(read().startsWith(original)).toBe(true);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`changed: ${path}`]);
    await screenshot('120-month-life-areas');
    await browser.setWindowSize(900, 820);
    await expect($('[data-field="sphere:Health/Fitness"] textarea')).toBeDisplayed();
    await screenshot('122-month-narrow');
    await browser.setWindowSize(1280, 820);
    await showTab('Weeks');
    const week = $('[data-testid="week-card"]');
    await expect(week.$('dl')).toHaveText(expect.stringContaining('Avg. sleep'));
    expect(await week.$$('dd').length).toBe(4);
    expect(await week.getText()).not.toMatch(/\d+ days ·/);
    await screenshot('123-month-weeks');

    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-summaries"]').click();
    await $('[data-testid="summaries-page"]').waitForDisplayed();
    await showReviewYear(2026);
    const september = '[data-month="2026-09"]';
    const disclosure = `${september} [aria-expanded]`;
    const heights = () => browser.execute(() => [...document.querySelectorAll('[data-testid="summary-month"]')].map((row) => row.getBoundingClientRect().height));
    await expect($(disclosure)).toHaveAttribute('aria-expanded', 'false');
    await expect($(september)).not.toHaveText(expect.stringContaining('A month of useful work.'));
    const folded = await heights();
    expect(folded).toHaveLength(12);
    expect(new Set(folded).size).toBe(1);
    await screenshot('124-summaries-overview');
    await scrollIntoView(september);
    await $(disclosure).click();
    await expect($(september)).toHaveText(expect.stringContaining('A month of useful work.'));
    const unfolded = await heights();
    expect(unfolded[8]).toBeGreaterThan(folded[8]!);
    expect(unfolded.filter((_, i) => i !== 8)).toEqual(folded.filter((_, i) => i !== 8));
    await expect($('[data-month="2026-09"] h3')).toBeDisplayedInViewport();
    await nextFrame();
    await screenshot('121-summaries');
    const summariesId = await frontTab().getAttribute('data-tab-id');
    const tabsBefore = await tabTitles();
    await clickAs(`${september} .summaries-open`, 'meta');
    await waitForNote(path);
    expect(await tabTitles()).toHaveLength(tabsBefore.length + 1);
    const monthId = await frontTab().getAttribute('data-tab-id');
    await $(`[data-testid="workspace-tab"][data-tab-id="${summariesId}"]`).click();
    await expect($(disclosure)).toHaveAttribute('aria-expanded', 'true');
    await $(disclosure).click();
    expect(await heights()).toEqual(folded);
    await clickAs(`[data-testid="workspace-tab"][data-tab-id="${monthId}"]`, 'middle');
    expect(await tabTitles()).toEqual(tabsBefore);
    await $('[data-testid="open-quests"]').click();
    await $('[data-testid="quest-xp-summary"]').waitForDisplayed();
    await scrollIntoView('[data-testid="quest-xp-summary"]');
    await nextFrame();
    await screenshot('125-quest-xp');
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-summaries"]').click();
    await showReviewYear(2026);
    await $('[data-month="2026-09"] .summaries-open').click();
    await showTab('Reflection');
    await $('[data-field="summary"] textarea').setValue('A draft to recover.');
    writeFileSync(full, read().replace('A month of useful work.', 'An outside change.'));
    await expect($('[data-field="summary"] [role="status"]')).toHaveText(expect.stringContaining('changed outside Epizen'));
    expect(await $('[data-field="summary"] textarea').getValue()).toBe('A draft to recover.');
    expect(read()).toContain('An outside change.');
    await $('[data-testid="sidebar-vault"]').click();
    await expect($('[data-testid="unsaved"]')).toHaveText(expect.stringContaining('A draft to recover.'));
    expect(read()).toContain('An outside change.');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`changed: ${path}`]);
  });

  it('updates existing Obsidian monthly sections without changing other files', async () => {
    const path = 'Calendar/2026/months 2026/08.26 RPG.md';
    const full = join(root, path);
    const original = readFileSync(full, 'utf8');
    const prepared = original.replace(/## Month Summary\n```dataview[\s\S]*?```\n?/, '### Month Summary\nAn older reflection.\n') + '\n### Expenses\n![[glasshouse-weather.svg]]\nOriginal expenses.\n\n### Spheres of Life\n- Career/Work: 8 — Work\n- Health/Fitness: 5 — Original reflection\n';
    writeFileSync(full, prepared);
    const before = snapshotVault(root);
    const read = () => readFileSync(full, 'utf8');
    await openFolders(...foldersOf(path));
    await openNote(path);
    await showTab('Reflection');
    await expect($('[data-field="summary"] textarea')).toHaveValue('An older reflection.');
    await $('[data-field="summary"] textarea').setValue('Revised reflection.');
    await expect($('[data-field="summary"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('Revised reflection.'));
    await showTab('Expenses');
    await expect($('[data-field="expenses"] textarea')).toHaveValue('Original expenses.');
    await $('[data-field="expenses"] [data-testid="vault-image"]').waitForDisplayed();
    await screenshot('126-month-expenses');
    await $('[data-field="expenses"] textarea').setValue('Revised expenses.');
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('Revised expenses.'));
    await showTab('Wheel of Life');
    await $('[data-sphere="Health/Fitness"]').click();
    await expect($('[aria-label="Rate Health/Fitness 5 out of 10"]')).toHaveAttribute('aria-pressed', 'true');
    await expect($('[data-field="sphere:Health/Fitness"] textarea')).toHaveValue('Original reflection');
    await $('[aria-label="Rate Health/Fitness 7 out of 10"]').click();
    await $('[data-field="sphere:Health/Fitness"] textarea').setValue('Better recovery');
    await expect($('[data-field="sphere:Health/Fitness"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => read().includes('- Health/Fitness: 7 — Better recovery'));
    const expected = prepared.replace('An older reflection.', 'Revised reflection.').replace('Original expenses.', 'Revised expenses.').replace('- Health/Fitness: 5 — Original reflection', '- Health/Fitness: 7 — Better recovery');
    expect(read()).toBe(expected);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`changed: ${path}`]);
  });

  it('adds a selected expense photo without exposing Markdown and removes only the link', async () => {
    const path = 'Calendar/2026/months 2026/09.26 RPG.md';
    const image = 'Calendar/2026/months 2026/_attachments/expense-1.png';
    const full = join(root, path);
    await openFolders(...foldersOf(path));
    await openNote(path);
    await showTab('Expenses');
    const before = snapshotVault(root);
    const originalText = await $('[data-field="expenses"] textarea').getValue();
    const bytes = [...readFileSync(join(FIXTURES, 'cover-1.png'))];
    const wrongVault = await browser.execute(async (notePath, data) => {
      const tauri = (window as unknown as { __TAURI__: { core: { invoke: (command: string, args: Uint8Array, options?: { headers?: Record<string, string> }) => Promise<unknown> } } }).__TAURI__;
      try {
        await tauri.core.invoke('save_expense_photo', new Uint8Array(data), {
          headers: { 'x-epizen-meta': encodeURIComponent(JSON.stringify({ root: '/not-the-open-vault', notePath })) },
        });
        return '';
      } catch (error) { return String(error); }
    }, path, bytes);
    expect(wrongVault).toContain('open vault changed');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>('[data-field="expenses"] input[type="file"]');
      if (!input) throw new Error('Missing photo picker');
      const selection = new DataTransfer();
      selection.items.add(new File([new Uint8Array([1, 2, 3])], 'invalid.png', { type: 'image/png' }));
      input.files = selection.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText(expect.stringContaining('Choose a PNG'));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    // The embedded WebDriver cannot operate the native chooser. Deliver the same File object
    // its selection produces, then exercise the real Tauri command and vault writes.
    await browser.execute((data) => {
      const input = document.querySelector<HTMLInputElement>('[data-field="expenses"] input[type="file"]');
      if (!input) throw new Error('Missing photo picker');
      const selection = new DataTransfer();
      selection.items.add(new File([new Uint8Array(data)], 'receipt.png', { type: 'image/png' }));
      input.files = selection.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, bytes);
    await browser.waitUntil(() => existsSync(join(root, image)), { timeoutMsg: 'selected photo was not saved' });
    await $('[data-field="expenses"] [data-testid="vault-image"]').waitForDisplayed();
    expect(await $('[data-field="expenses"] textarea').getValue()).toBe(originalText);
    await scrollIntoView('[data-field="expenses"]');
    await screenshot('127-money-photo');
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => readFileSync(full, 'utf8').includes(`![[${image}]]`));
    expect(readFileSync(join(root, image))).toEqual(Buffer.from(bytes));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${image}`, `changed: ${path}`].sort());
    await $('[data-field="expenses"] [aria-label="Remove photo 1"]').click();
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => !readFileSync(full, 'utf8').includes(`![[${image}]]`));
    expect(existsSync(join(root, image))).toBe(true);
    expect(await $('[data-field="expenses"] textarea').getValue()).toBe(originalText);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`added: ${image}`]);
  });

  it('reviews the wheel, spending and decisions and manages a quest safely', async () => {
    const path = 'Calendar/2026/months 2026/09.26 RPG.md';
    const full = join(root, path);
    const original = readFileSync(full, 'utf8');
    const rawQuest = '- [ ] #quest/monthly - Review journey quest [xp::500] [tier::rare] [target::10] [current::2]';
    const questBlock = `${rawQuest}\n    - 01.09.2026 :: Keep this chapter.\n`;
    writeFileSync(full, `${original}\n${questBlock}`);
    const before = snapshotVault(root);
    await openFolders(...foldersOf(path));
    await openNote(path);
    await showTab('Expenses');
    await $('[aria-label="Amount spent"]').setValue('150,000');
    await $('[aria-label="Spending currency"]').setValue('RUB');
    await expect($('[data-field="expenses"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => readFileSync(full, 'utf8').includes('**Amount:** 150000'));
    await screenshot('130-money-total');
    await showTab('Decisions');
    await $('[data-field="decisions"] textarea').setValue('Choose a quieter place. Revisit in December.');
    await expect($('[data-field="decisions"] [role="status"]')).toHaveText('Saved');
    await browser.waitUntil(() => readFileSync(full, 'utf8').includes('Choose a quieter place.'));
    await screenshot('131-decisions');
    await showTab('Wheel of Life');
    for (const [name, score] of [['Career/Work', 8], ['Health/Fitness', 7], ['Personal Growth', 8], ['Finance', 6], ['Spiritual', 5], ['Love/Relationship', 7], ['Fun/Recreation', 6], ['Social', 8]] as const) {
      await $(`[data-sphere="${name}"]`).click();
      await $(`[aria-label="Rate ${name} ${score} out of 10"]`).click();
      await expect($(`[aria-label="Rate ${name} ${score} out of 10"]`)).toHaveAttribute('aria-pressed', 'true');
      await browser.waitUntil(() => readFileSync(full, 'utf8').includes(`${name}: ${score}`));
    }
    await $('[data-sphere="Health/Fitness"]').click();
    await $('[data-field="sphere:Health/Fitness"] textarea').setValue('Making room for recovery and a steadier routine.');
    await expect($('[data-field="sphere:Health/Fitness"] [role="status"]')).toHaveText('Saved');
    await expect($('[aria-label="Select Health/Fitness, 7 out of 10"]')).toHaveAttribute('aria-pressed', 'true');
    await scrollIntoView('.monthly-areas');
    await screenshot('132-wheel-of-life');
    const showComments = $('.wheel-comments-toggle');
    const beforeComments = readFileSync(full, 'utf8');
    await showComments.click();
    await expect(showComments).toHaveAttribute('aria-expanded', 'true');
    const visibleComments = () => browser.execute(() => [...document.querySelectorAll('.monthly-area-detail textarea')]
      .filter(field => field.getClientRects().length > 0).length);
    expect(await visibleComments()).toBe(8);
    expect(readFileSync(full, 'utf8')).toBe(beforeComments);
    const social = $('[data-field="sphere:Social"]');
    await social.$('textarea').setValue('Dinner with friends after the opening.');
    await expect(social.$('[role="status"]')).toHaveText('Saved');
    expect(readFileSync(full, 'utf8')).toBe(beforeComments.replace('- Social: 8', '- Social: 8 — Dinner with friends after the opening.'));
    await scrollIntoView('.monthly-area-detail');
    await screenshot('132-wheel-comments');
    await browser.setWindowSize(900, 820);
    await scrollIntoView('[data-field="sphere:Health/Fitness"]');
    await screenshot('133-wheel-comments-narrow');
    await showComments.click();
    expect(await visibleComments()).toBe(1);
    await expect(social.$('textarea')).toHaveValue('Dinner with friends after the opening.');
    await scrollIntoView('.monthly-areas');
    await screenshot('133-wheel-narrow');
    await browser.setWindowSize(1280, 820);
    await showTab('Quests');
    await $('[aria-label="Details of Review journey quest"]').click();
    await $('button=Edit quest').click();
    await $('[aria-label="Quest title"]').setValue('Revised journey quest');
    await $('[aria-label="Quest description"]').setValue('Keep making time for the things that matter.');
    const epic = $('[data-testid="quest-detail"] [data-tier="epic"]');
    const xp = (await epic.$('small').getText()).replace(/\D/g, '');
    await epic.click();
    await expect($('[aria-label="XP reward"]')).toHaveValue(xp);
    await screenshot('134-quest-edit');
    await $('[data-testid="quest-detail"]').$('button=Done').click();
    await browser.waitUntil(() => readFileSync(full, 'utf8').includes('Revised journey quest'));
    await expect($('[data-testid="quest-detail"]')).not.toBeExisting();
    await browser.waitUntil(() => readFileSync(full, 'utf8').split('\n').some(line =>
      line.includes('Revised journey quest') && line.includes('[tier::epic]') && line.includes('[xp::' + xp + ']') && line.includes('[current::2]')));
    expect(readFileSync(full, 'utf8')).toContain('Keep this chapter.');
    const priorDeletion = readFileSync(full, 'utf8');
    await $('[aria-label="Details of Revised journey quest"]').click();
    await $('button=Delete quest').click();
    await screenshot('135-quest-delete');
    await $('button=Keep quest').click();
    expect(readFileSync(full, 'utf8')).toContain('Revised journey quest');
    await $('button=Delete quest').click();
    await $('button=Confirm deletion').click();
    await browser.waitUntil(() => !readFileSync(full, 'utf8').includes('Revised journey quest'));
    expect(readFileSync(full, 'utf8')).not.toContain('Keep this chapter.');
    const editedQuestLine = priorDeletion.split('\n').find((line) => line.includes('#quest/monthly - Revised journey quest'))!;
    expect(readFileSync(full, 'utf8')).toBe(priorDeletion.replace(`${editedQuestLine}\n    - 01.09.2026 :: Keep this chapter.\n`, ''));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([`changed: ${path}`]);
    await $('[data-testid="sidebar-vault"]').click();
    await $('[data-testid="open-summaries"]').click();
    await showReviewYear(2026);
    await expect($('[data-month="2026-09"]')).toHaveText(expect.stringContaining('150,000 RUB'));
    await $('[data-month="2026-09"] [aria-expanded]').click();
    await expect($('[data-month="2026-09"]')).toHaveText(expect.stringContaining('Choose a quieter place.'));
    await scrollIntoView('[data-month="2026-09"]');
    await expect($('[data-month="2026-09"] .summaries-review')).toBeDisplayedInViewport();
    await nextFrame();
    await screenshot('136-summaries-decisions');
    const beforeWheel = snapshotVault(root);
    await $('[data-testid="summary-year-review"]').click();
    await $('#year-wheel').waitForDisplayed();
    await scrollIntoView('#year-wheel');
    await expect($('#year-wheel [aria-label="Show yearly averages"]')).toHaveAttribute('aria-pressed', 'true');
    await expect($('#year-wheel .life-wheel-caption')).toHaveText(expect.stringContaining('2026'));
    await screenshot('136-year-average-wheel');
    await $('[aria-label="Show September comments"]').click();
    await expect($('#year-wheel-comments')).toHaveText(expect.stringContaining('Dinner with friends after the opening.'));
    await expect($('#year-wheel-comments')).toHaveText(expect.stringContaining('Making room for recovery and a steadier routine.'));
    await scrollIntoView('.year-wheel-table');
    await screenshot('136-year-wheel');
    await scrollIntoView('#year-wheel-comments');
    await screenshot('136-year-comments');
    await browser.setWindowSize(720, 700);
    await nextFrame();
    await browser.waitUntil(() => browser.execute(() => {
      const host = document.querySelector('.year-wheel-table')!;
      const column = host.querySelector('thead [aria-pressed="true"]')!.getBoundingClientRect();
      return column.left >= host.querySelector('thead th')!.getBoundingClientRect().right && column.right <= host.getBoundingClientRect().right + 1;
    }), { timeoutMsg: 'Selected month moved outside the visible table after resizing' });
    await scrollIntoView('.year-wheel-table');
    await screenshot('136-year-wheel-narrow');
    await browser.setWindowSize(1280, 820);
    await $('[aria-label="Show Social through the year"]').click();
    await expect($('#year-wheel-comments')).toHaveText(expect.stringContaining('Dinner with friends after the opening.'));
    await expect($('#year-wheel-comments')).not.toHaveText(expect.stringContaining('Making room for recovery and a steadier routine.'));
    expect(diffSnapshots(beforeWheel, snapshotVault(root))).toEqual([]);
  });

  it('manages a habit without losing daily history and colours check-ins consistently', async () => {
    await $('[data-testid="open-habits"]').click();
    await $('[data-testid="habits-page"]').waitForDisplayed();
    const todayPath = `${DAYS}/${TODAY}.md`;
    const before = snapshotVault(root);
    await $('button*=New habit').click();
    await $('[aria-label="Habit name"]').setValue('No sweets journey');
    await screenshot('148-habit-create-dialog');
    await $('button=Save habit').click();
    await $('[data-testid="habit-detail"]').waitForDisplayed();
    const names = [...snapshotVault(root).keys()].filter((path) => path.startsWith('Habits/') && !before.has(path));
    expect(names).toHaveLength(1);
    await expect($('[data-testid="tree-folder"][data-path="Habits"]')).not.toBeExisting();
    const definition = names[0]!;
    const source = () => readFileSync(join(root, definition), 'utf8');
    const id = /^habit_id: (.+)$/m.exec(source())![1]!;
    await $('button*=Mark today complete').click();
    await expect($('button*=Completed today')).toBeDisplayed();
    const fullDay = join(root, todayPath);
    expect(readFileSync(fullDay, 'utf8')).toContain(`[habit::${id}]`);
    const completed = readFileSync(fullDay, 'utf8');
    await browser.execute(() => document.querySelector('main')?.scrollTo({ top: 0 }));
    await screenshot('147-habits-top');
    await scrollIntoView('.habits-layout');
    await screenshot('140-habits-active');
    await browser.setWindowSize(900, 900);
    await scrollIntoView('[data-testid="habit-detail"]');
    await screenshot('145-habits-narrow');
    await browser.setWindowSize(1280, 820);
    await $('button=Archive').click();
    await $('button=Archive habit').click();
    await expect($('button=Reactivate')).toBeDisplayed();
    expect(readFileSync(fullDay, 'utf8')).toBe(completed);
    await screenshot('141-habits-archive');
    await openFolders(...foldersOf(todayPath));
    await openNote(todayPath);
    await showTab('Habits');
    await expect($(`[data-habit-id="${id}"]`)).not.toBeExisting();
    await $('[data-testid="open-habits"]').click();
    await $('button*=Archived').click();
    await $('button=Reactivate').click();
    await $('input[type="radio"]').click();
    await $('button=Save habit').click();
    await expect($('button*=Completed today')).toBeDisplayed();
    expect(readFileSync(fullDay, 'utf8')).toBe(completed);
    await openNote(todayPath);
    await showTab('Habits');
    await expect($(`[data-habit-id="${id}"]`)).toBeDisplayed();
    const order = () => browser.execute(() => [...document.querySelectorAll('.habit-pills .habit-label')].map((node) => node.textContent));
    const beforeToggle = await order();
    await $(`[data-habit-id="${id}"]`).click();
    await expect($(`[data-habit-id="${id}"]`)).toHaveAttribute('aria-pressed', 'false');
    expect(await order()).toEqual(beforeToggle);
    await $(`[data-habit-id="${id}"]`).click();
    await expect($(`[data-habit-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
    await showTab('CBT');
    expect(await $('.tab-panel').getText()).not.toContain('[habit::');
    await showTab('Overview');
    const bands = [['Mood', 3, 'yellow'], ['Energy', 4, 'green'], ['Focus', 2, 'red'], ['Social', 3, 'yellow']] as const;
    for (const [label, value, status] of bands) {
      const key = label === 'Social' ? 'soc' : label.toLowerCase();
      const max = await $$(`[data-metric="${key}"] [role="radio"]`).length;
      const score = max === 10 ? value * 2 : value;
      await $(`[data-metric="${key}"] button[aria-label="${label} ${score}"]`).click();
      await expect($(`[data-metric="${key}"]`)).toHaveAttribute('data-status', status);
    }
    await $('[aria-label="Sleep hours"]').setValue('6');
    await $('[aria-label="Sleep minutes"]').setValue('0');
    await browser.keys('Enter');
    await expect($('[data-metric="sleep"]')).toHaveAttribute('data-status', 'yellow');
    await screenshot('142-metric-bands');
    await $('[data-testid="sidebar-vault"]').click();
    await scrollIntoView('[data-testid="averages"]');
    await expect($('[data-testid="averages"] [data-metric="mood"]')).toHaveAttribute('data-status', 'yellow');
    await expect($('[data-testid="averages"] [data-metric="focus"]')).toHaveAttribute('data-status', 'red');
    await screenshot('143-home-bands');
    await $('[data-testid="open-summaries"]').click();
    const monthKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    await scrollIntoView(`[data-month="${monthKey}"]`);
    await expect($(`[data-month="${monthKey}"] [data-metric="mood"]`)).toHaveAttribute('data-status', 'yellow');
    await nextFrame();
    await screenshot('144-summary-bands');
    const changes = diffSnapshots(before, snapshotVault(root));
    expect(changes.filter((change) => !change.endsWith(definition) && !change.endsWith(todayPath))).toEqual([]);
    await $('[data-testid="open-habits"]').click();
    await $('button*=History').click();
    await $('button*=no sweet').click();
    await scrollIntoView('[data-testid="habit-detail"]');
    await screenshot('146-habits-history-design');
  });

  it('logs a daily target, reviews its chart and exports a portable journal', async () => {
    await $('[data-testid="open-habits"]').click();
    await $('button*=New habit').click();
    const dialog = $('[role="dialog"]');
    await dialog.$('[aria-label="Habit name"]').setValue('Hydration journey');
    await selectOption('[role="dialog"] .habits-form select', 'goal');
    await dialog.$('input[placeholder="e.g. glasses"]').setValue('glasses');
    await dialog.$('input[type="number"]').setValue('2');
    await $('button=Save habit').click();
    await $('[aria-label="Log Hydration journey value"]').click();
    await $('[aria-label="Hydration journey value"]').setValue('0');
    await $('[aria-label="Log Hydration journey value"]').waitForDisplayed();
    const log = () => readFileSync(join(root, DAYS, TODAY + '.md'), 'utf8');
    await browser.waitUntil(() => log().includes('[habit_value::0]'));
    await $('[aria-label="Add one to Hydration journey"]').click();
    await browser.waitUntil(() => log().includes('[habit_value::1]'));
    await $('[aria-label="Add one to Hydration journey"]').click();
    await browser.waitUntil(() => /\[x\] Hydration journey.*\[habit_value::2\]/.test(log()));
    await $('.habit-detail-tabs').$('button=Overview').click();
    await expect($('[aria-label="Daily progress, last 14 days in glasses"]')).toBeDisplayed();
    await scrollIntoView('[data-testid="habit-detail"]');
    await screenshot('149-habit-target-history');
    await $('button=Export journal').click();
    await $('button*=Save Markdown').click();
    await expect($('[role="status"].habits-notice')).toHaveText('Habit journal exported.');
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    const exported = readFileSync(join(dirname(root), 'config', 'exports', `Habit journal - ${date}.md`), 'utf8');
    expect(exported).toContain('Daily goal of 2 glasses');
    expect(exported).toContain('Hydration journey · 2');
    expect(exported).toContain('[habit_value::2]');
  });

  it('backfills a scheduled day and applies the unlocked habit league to the next check-in', async () => {
    await $('[data-testid="open-habits"]').click();
    await $('button*=New habit').click();
    await $('[aria-label="Habit name"]').setValue('Morning Forest journey');
    await $('[data-testid="habit-effective-date"]').click();
    await $('[data-testid="date-picker-yesterday"]').click();
    await $('button=Save habit').click();
    const detail = $('[data-testid="habit-detail"]');
    await expect(detail.$('h2')).toHaveText('Morning Forest journey');
    await detail.$('button=XP settings').click();
    await selectOption('[role="dialog"] select', 'health-fitness');
    await $('[aria-label="League 1 streak days"]').setValue('2');
    await screenshot('150-habit-xp-leagues');
    await $('[role="dialog"]').$('button=Done').click();
    await expect(detail).toHaveText(expect.stringContaining('10 XP on completion'));
    const yesterday = addDays(localToday(), -1);
    const label = formatDate(yesterday, 'D MMM');
    const prior = formatDate(yesterday, 'YYYY-MM-DD');
    if (yesterday.getMonth() !== localToday().getMonth()) await $('[aria-label="Previous habit month"]').click();
    await $('.habits-calendar-day[data-date="' + prior + '"]').click();
    await $('button*=Mark ' + label + ' complete').click();
    await expect(detail).toHaveText(expect.stringContaining('10 XP earned'));
    await expect($('.habits-calendar-day[data-date="' + prior + '"]')).toHaveAttribute('data-state', 'Completed');
    await screenshot('151-habit-backfilled-calendar');
    await $('.habits-today').$('button=Today').click();
    await $('button*=Mark today complete').click();
    await expect(detail).toHaveText(expect.stringContaining('15 XP earned'));
    await $('.habit-week-chart button[data-date="' + prior + '"]').click();
    await $('button*=Completed ' + label).click();
    await $('.habits-today').$('button=Today').click();
    await expect(detail).toHaveText(expect.stringContaining('10 XP earned'));
    await detail.$('button=Open daily note').click();
    await showTab('Habits');
    const checkIn = $('.habit-label=Morning Forest journey').$('..');
    await checkIn.waitForDisplayed();
    const description = await checkIn.getAttribute('aria-describedby');
    const tooltip = $('[id="' + description + '"]');
    await expect(tooltip).not.toBeDisplayed();
    await screenshot('152-daily-habits');
    // The embedded driver synthesizes mousemove without a pointer boundary
    // crossing. Dispatch the actual over/out pair without moving the Mac cursor.
    const point = (type: 'pointerover' | 'pointerout') => browser.execute((id, eventType) => {
      const button = document.querySelector<HTMLElement>('[aria-describedby="' + id + '"]');
      if (!button) throw new Error('The habit is no longer in the daily list.');
      button.dispatchEvent(new PointerEvent(eventType, { bubbles: true, pointerType: 'mouse' }));
    }, description, type);
    await point('pointerover');
    await expect(tooltip).toBeDisplayed();
    await expect(tooltip.$('span:first-child')).toHaveText('Current streak 1d');
    await expect(tooltip.$('span:last-child')).toHaveText('Record streak 1d');
    await screenshot('152-daily-habit-streaks');
    await point('pointerout');
    await expect(tooltip).not.toBeDisplayed();
  });

  it('searches habit artwork and deletes one confirmed routine without changing other notes', async () => {
    await $('[data-testid="open-habits"]').click();
    await $('button*=New habit').click();
    await $('[aria-label="Habit name"]').setValue('Delete habit journey');
    await $('button=Save habit').click();
    const detail = $('[data-testid="habit-detail"]');
    await expect(detail.$('h2')).toHaveText('Delete habit journey');
    await detail.$('button=Personalize').click();
    const picker = $('[role="dialog"][aria-label="Personalize habit"]');
    await picker.$('input[type="search"]').setValue('walk steps');
    await picker.$('[aria-label="Running shoe"]').waitForDisplayed();
    await screenshot('153-habit-icon-search');
    await picker.$('[aria-label="Running shoe"]').click();
    await browser.waitUntil(() => browser.execute(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="Personalize habit"]');
      const done = Array.from(dialog?.querySelectorAll('button') ?? []).find(button => button.textContent === 'Done');
      return !!done && !done.disabled && dialog?.querySelector('[aria-label="Running shoe"]')?.getAttribute('aria-pressed') === 'true';
    }));
    await picker.$('button=Done').click();
    await expect(picker).not.toBeExisting();
    const before = snapshotVault(root);
    const definition = [...before.keys()].find((path) => path.startsWith('Habits/Delete habit journey-'))!;
    const day = `${DAYS}/${TODAY}.md`;
    const dailyText = readFileSync(join(root, day), 'utf8');
    expect(readFileSync(join(root, definition), 'utf8')).toContain('running-shoe');
    await $('button*=Mark today complete').click();
    await expect($('button*=Completed today')).toBeDisplayed();
    await $('[aria-label="Delete Delete habit journey"]').click();
    await screenshot('154-habit-delete-confirmation');
    await $('button=Cancel').click();
    expect(existsSync(join(root, definition))).toBe(true);
    await $('[aria-label="Delete Delete habit journey"]').click();
    await $('button=Delete habit').click();
    await expect($('[aria-label="Delete Delete habit journey"]')).not.toBeExisting();
    const after = snapshotVault(root);
    expect(readFileSync(join(root, day), 'utf8')).toBe(dailyText);
    const trash = [...after.keys()].find((path) => path.startsWith('.trash/') && path.endsWith(definition.split('/').at(-1)!))!;
    expect(after.get(trash)).toBe(before.get(definition));
    expect(diffSnapshots(before, after)).toEqual([`added: ${trash}`, `removed: ${definition}`]);
    await expect($('[data-testid="habits-page"]')).toHaveText(expect.stringContaining('Morning Forest journey'));
  });
});
