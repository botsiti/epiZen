import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { prepareWindow, pressCommand, screenshot, scrollIntoView, selectOption, showTab } from '../support';

const root = join(dirname(vaultCopy()), 'language-vault');

async function sendToSpike(text: string) {
  await $('[aria-label="Message Spike"]').waitForEnabled();
  await $('[aria-label="Message Spike"]').setValue(text);
  await $('.assistant-composer button[type="submit"]').waitForEnabled();
  await $('.assistant-composer button[type="submit"]').click();
  await browser.waitUntil(async () =>
    browser.execute(
      (message) =>
        [...document.querySelectorAll('.assistant-message.is-user')].some((item) =>
          item.textContent?.includes(message),
        ),
      text,
    ),
  );
  await browser.waitUntil(async () => !(await $('[aria-label="Stop assistant"]').isExisting()));
}

async function applySpikeAction() {
  const selector = '.assistant-action.is-saved';
  const previous = await $$(selector).length;
  const buttons = $$('.assistant-action-buttons button');
  await buttons[0]!.scrollIntoView();
  await buttons[0]!.click();
  await browser.waitUntil(async () => (await $$(selector).length) > previous);
  await browser.waitUntil(async () => !(await $('[aria-label="Stop assistant"]').isExisting()));
}

describe('Language built-in plugin: CEFR placement, writing review, conscious study notes and Spike /english', () => {
  before(prepareWindow);

  let dailyPath = '';

  it('enables Language in Settings → Core Plugins without changing vault notes and opens Language beside CBT', async () => {
    const before = snapshotVault(root);

    await $('[data-testid="open-settings"]').click();
    await expect($('[aria-label="Enable Language"]')).not.toBeSelected();
    await $('[aria-label="Enable Language"]').click();
    await $('[aria-label="Enable Spike"]').click();
    await $('[aria-label="Configure Language"]').click();
    await scrollIntoView('[data-plugin="language"]');
    await expect($('[aria-label="English vault folder"]')).toHaveValue('English');
    await expect($('[aria-label="Daily practice goal (minutes)"]')).toHaveValue('20');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await screenshot('240-language-plugin-settings');

    // Connect fake Codex provider so Finish & Check and /english run deterministically offline.
    await $('[data-testid="open-assistant"]').click();
    await $('.assistant-sidebar').$('button=Connect Spike').click();
    await selectOption('.assistant-sidebar [aria-label="Spike connection"]', 'codex');
    await $('.assistant-sidebar .assistant-preferences button[type="submit"]').click();
    await $('[aria-label="Message Spike"]').waitForEnabled();
    await $('[aria-label="Close assistant"]').click();

    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);

    await pressCommand('d', { shift: true });
    await $('[data-testid="periodic"][data-period="day"]').waitForDisplayed();
    dailyPath = (await $('[data-testid="periodic"][data-period="day"]').getAttribute('data-path')) ?? '';
    expect(dailyPath.endsWith('.md')).toBe(true);

    const tabs = await browser.execute(() =>
      [...document.querySelectorAll('[data-testid="tab"]')].map((el) => el.getAttribute('data-tab') ?? ''),
    );
    expect(tabs.slice(-2)).toEqual(['CBT', 'Language']);

    await showTab('Language');
    await expect($('[data-testid="language-day1-card"]')).toBeDisplayed();
    await screenshot('241-language-day1-welcome');
  });

  it('completes the Day-1 CEFR placement wizard and writes English/Profile.md and English/Assessments/', async () => {
    await $('[data-testid="start-placement-button"]').click();
    await $('[data-testid="placement-wizard"]').waitForDisplayed();

    for (let guard = 0; guard < 18 && (await $('[data-testid="placement-continue"]').isExisting()); guard += 1) {
      await $('[data-testid="placement-option-1"]').click();
      await $('[data-testid="placement-continue"]').waitForEnabled();
      await $('[data-testid="placement-continue"]').click();
    }

    await $('[data-testid="placement-writing-input"]').waitForDisplayed();
    await $('[data-testid="placement-writing-input"]').setValue(
      'Researchers have been studied intelligent tools for years and teams did a breakthrough when human judgment guided practice, although steady reflection remains essential.',
    );
    await $('[data-testid="placement-finish"]').click();

    await $('[data-testid="placement-result"]').waitForDisplayed();
    await screenshot('242-language-placement-result');

    if (await $('[data-testid="placement-ai-analyze"]').isExisting()) {
      await $('[data-testid="placement-ai-analyze"]').click();
      await expect($('[data-testid="placement-result"]')).toHaveText(expect.stringContaining('AI-Enhanced'));
    }

    await $('[data-testid="placement-complete"]').click();
    await $('[data-testid="placement-wizard"]').waitForExist({ reverse: true });
    await $('[data-testid="language-skill-strip"]').waitForDisplayed();

    expect(existsSync(join(root, 'English/Profile.md'))).toBe(true);
    expect(readFileSync(join(root, 'English/Profile.md'), 'utf8')).toContain('type: language-profile');

    const assessments = readdirSync(join(root, 'English/Assessments'));
    expect(assessments.some((name) => name.endsWith('Placement.md'))).toBe(true);
    // Conscious Study Note invariant: placement must never auto-create Study Notes.
    expect(existsSync(join(root, 'English/Study Notes'))).toBe(false);
  });

  it('checks an essay with inline error highlights and creates a Study Note only on explicit learner confirmation', async () => {
    const prose =
      'Engineers have been studied machine learning systems for a decade and recently did a breakthrough in personal tutoring, although careful human reflection still shapes long-term mastery.';

    await $('[data-testid="custom-topic-input"]').setValue('write an essay about the future of AI');
    await $('[data-testid="create-custom-exercise-button"]').click();

    await $('[data-testid="writing-prose-input"]').waitForDisplayed();
    await $('[data-testid="writing-prose-input"]').setValue(prose);
    await $('[data-testid="finish-and-check-button"]').click();

    await $('[data-testid="reviewed-prose"]').waitForDisplayed();
    await $('[data-testid="feedback-rail"]').waitForDisplayed();

    const highlightKinds = await browser.execute(() =>
      [...document.querySelectorAll('[data-testid="lang-span"]')].map((el) => el.getAttribute('data-kind') ?? ''),
    );
    expect(highlightKinds).toContain('grammar');
    expect(highlightKinds).toContain('collocation');

    // Lesson file preserves untouched learner prose and Daily Note records **Language:** link; Study Notes/ still untouched.
    const lessons = readdirSync(join(root, 'English/Lessons'));
    expect(lessons.length).toBeGreaterThanOrEqual(1);
    const lessonText = readFileSync(join(root, 'English/Lessons', lessons[0]!), 'utf8');
    expect(lessonText).toContain(prose);
    expect(readFileSync(join(root, dailyPath), 'utf8')).toContain('**Language:** [[English/Lessons/');
    expect(existsSync(join(root, 'English/Study Notes'))).toBe(false);

    await $('[data-testid="lang-span"][data-kind="collocation"]').click();
    await expect($('[data-testid="feedback-card"][data-selected="true"]')).toHaveText(
      expect.stringContaining('Make vs Do Collocations'),
    );
    await screenshot('243-language-reviewed-essay');

    await $('[data-testid="feedback-card"][data-selected="true"] [data-testid="create-study-note-chip"]').click();
    await $('[data-testid="study-note-sheet"]').waitForDisplayed();
    await expect($('[data-testid="study-note-title-input"]')).toHaveValue('Make vs Do Collocations');
    await screenshot('244-language-study-note-sheet');

    await $('[data-testid="save-study-note"]').click();
    await $('[data-testid="study-note-sheet"]').waitForExist({ reverse: true });

    const studyNotePath = join(root, 'English/Study Notes/Make vs Do Collocations.md');
    expect(existsSync(studyNotePath)).toBe(true);
    expect(readFileSync(studyNotePath, 'utf8')).toContain('type: language-study-note');
    await expect($('[data-testid="existing-study-note-chip"]')).toHaveText(
      expect.stringContaining('[[Make vs Do Collocations]]'),
    );

    // Open the saved Study Note and verify the custom minimalistic visual rule card renders.
    await $('[data-testid="existing-study-note-chip"]').click();
    await $('[data-testid="study-note-page"]').waitForDisplayed();
    await screenshot('244b-language-study-note-page');

    // Return to today's Daily Note Overview and verify the reviewed essay card appears right inside it.
    await pressCommand('d', { shift: true });
    await showTab('Overview');
    await $('[data-testid="daily-essay-card"]').waitForDisplayed();
    await screenshot('244c-language-daily-essay-card');
    await showTab('Language');
    await expect($('[data-testid="mistakes-board"]')).toBeDisplayed();
    await expect($('[data-testid="start-recommended-button"]')).not.toBeExisting();
  });

  it('reopens the same daily note from Settings after a completed lesson', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="open-settings"]').click();
    await $('[data-testid="settings"]').waitForDisplayed();
    await $('[data-testid="calendar-day"].is-today').click();
    await expect($('[data-testid="periodic"][data-period="day"]')).toHaveAttribute('data-path', dailyPath);
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
  });

  it('runs /english in Spike with slash suggestions and deep-links to the Daily Note Language tab', async () => {
    await $('[data-testid="open-assistant"]').click();
    await $('[aria-label="Message Spike"]').waitForEnabled();
    await $('[aria-label="Message Spike"]').setValue('/e');
    await expect($('[aria-label="Language commands"]')).toBeDisplayed();

    const before = snapshotVault(root);
    await sendToSpike('/english speaking remote work');
    await expect($('.assistant-action.is-review')).toHaveText(expect.stringContaining('remote work'));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);

    await applySpikeAction();
    await expect($('[data-testid="tab"][data-tab="Language"]')).toHaveAttribute('aria-selected', 'true');
    await expect($('[data-testid="practice-studio"]')).toHaveAttribute('data-mode', 'speaking');
    await screenshot('245-language-spike-slash');
  });
});
