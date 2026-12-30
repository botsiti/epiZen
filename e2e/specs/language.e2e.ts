import { $, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { diffSnapshots, snapshotVault } from '../../scripts/vault-snapshot.mjs';
import { vaultCopy } from '../paths';
import { prepareWindow, pressCommand, screenshot, scrollIntoView, selectOption, showTab } from '../support';

const root = join(dirname(vaultCopy()), 'language-vault');

describe('Language built-in plugin: CEFR placement, writing review, conscious study notes', () => {
  before(prepareWindow);

  let dailyPath = '';

  it('enables Language in Settings → Core Plugins without changing vault notes and opens Language beside CBT', async () => {
    const before = snapshotVault(root);

    await $('[data-testid="open-settings"]').click();
    await expect($('[aria-label="Enable Language"]')).not.toBeSelected();
    await $('[aria-label="Enable Language"]').click();
    await $('[aria-label="Configure Language"]').click();
    await scrollIntoView('[data-plugin="language"]');
    await expect($('[aria-label="English vault folder"]')).toHaveValue('English');
    await expect($('[aria-label="Daily practice goal (minutes)"]')).toHaveValue('20');
    await expect($('[data-testid="settings"]')).toHaveAttribute('data-save-state', 'saved');
    await screenshot('240-language-plugin-settings');

    await $('[data-testid="settings-nav-language"]').click();
    await selectOption('.language-connections [aria-label="Review provider"]', 'codex');
    await $('button=Save review settings').click();
    await expect($('.language-connections [role="status"]')).toHaveText('Review settings saved.');
    await screenshot('240-language-review-settings');

    await selectOption('.language-voice [aria-label="Voice provider"]', 'openrouter');
    await selectOption('.language-voice [aria-label="Transcription model"]', 'microsoft/mai-transcribe-2');
    await $('.language-voice [aria-label="Voice API key"]').setValue('router-test-only-credential');
    await $('.language-voice').$('button=Save voice settings').click();
    await expect($('.language-voice [role="status"]')).toHaveText('Voice settings saved.');
    await expect($('.language-connections [aria-label="Review provider"]')).toHaveAttribute('data-value', 'codex');
    await scrollIntoView('.language-voice');
    await screenshot('240-language-dictation');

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

    const beforeSample = snapshotVault(root);
    await $('[data-testid="sample-recall"]').click();
    await expect($('[data-testid="recall-answer"]')).toBeDisplayed();
    await expect($('[data-testid="recall-feedback"]')).not.toBeExisting();
    await screenshot('241b-language-sample');
    await $('[aria-label="Close review"]').click();
    await $('[data-testid="recall-round"]').waitForExist({ reverse: true });
    expect(diffSnapshots(beforeSample, snapshotVault(root))).toEqual([]);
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

  it('practices a placement gap, waits for confirmation and updates only the scheduled profile rows', async () => {
    const before = snapshotVault(root);
    await $('[data-testid="start-recall"]').click();
    await $('[data-testid="recall-answer"]').waitForDisplayed();
    await $('button=Show answer').click();
    await $('[data-testid="recall-feedback"]').waitForDisplayed();
    await screenshot('242b-language-recall-feedback');
    await $('button=Continue').click();
    // Complete just one pattern. The rest of the round must stay due.
    for (let guard = 0; guard < 2 && !(await $('button=I said it aloud').isExisting()); guard++) {
      await $('[data-testid="recall-round"]').$('button=Skip').click();
    }
    await $('button=I said it aloud').waitForDisplayed();
    await screenshot('242c-language-new-context');
    await $('button=I said it aloud').click();
    await $('button=Needs practice').click();
    await $('[data-testid="recall-results"]').waitForDisplayed();
    await screenshot('242d-language-review-dates');
    expect(diffSnapshots(before, snapshotVault(root))).toEqual([]);
    await $('[data-testid="save-recall"]').click();
    await expect($('[data-testid="recall-round"]')).toHaveText(expect.stringContaining('Review dates saved'));
    expect(diffSnapshots(before, snapshotVault(root))).toEqual(['changed: English/Profile.md']);
    await $('[data-testid="recall-round"]').$('button=Done').click();
    await $('[data-testid="recall-round"]').waitForExist({ reverse: true });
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
});
