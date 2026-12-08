import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  appendExampleToStudyNote,
  applyFeedbackToProfile,
  buildDailyCurriculum,
  buildExerciseDraft,
  buildRichStudyNoteProposal,
  collectLearnerMistakes,
  createManualProfile,
  DEFAULT_LANGUAGE_SETTINGS,
  evaluateOfflineSubmission,
  getPlacementItem,
  gradeLessonDrills,
  languageFolderProblem,
  languagePaths,
  nextLedgerDueDate,
  normalizeLanguageSettings,
  parseAssessment,
  parseCustomExerciseRequest,
  parseLanguageCommand,
  parseLesson,
  parseProfile,
  parseStudyNote,
  parseStudyNoteDocument,
  PLACEMENT_ITEMS,
  resolveIssueRanges,
  sanitizeLanguageFileName,
  savedLanguageSettings,
  scanLanguageVault,
  scorePlacement,
  selectStage2Items,
  selectWritingPrompt,
  serializeCurriculumGuide,
  serializeLesson,
  serializePlacementAssessment,
  serializeProfile,
  serializeStudyNote,
  SPACED_INTERVAL_DAYS,
  STAGE_1_IDS,
  updateLessonMarkdown,
  updatePlacementFeedbackMarkdown,
  updateProfileMarkdown,
  upsertDailyNoteLanguageLink,
  type FeedbackIssue,
  type StudyNoteSummary,
} from './index';

const REALISTIC_DAILY_NOTE = `---
date: 2026-08-10T22:15
tags:
  - Daily
cssclasses:
  - daily
  - rpg-day
done: 80
sleep: 7.5
focus: 4
energy: 4
mood: 4
soc: 3
---

> [!tldr]+ **Summary of the day:**
> Спокойный продуктивный день.

>[!habits]- Habits
> - [x] no sweet
> - [x] exercise

## Monday, August 10th, 2026

### Tasks
- [x] #daily/code — ship language domain module [minutes::45]
    - 10:00–10:45

**Listened:** [[Quiet Machinery]]
**Gratitude practice:** утренний кофе и тишина

### stream of consciousness
reflection on good thoughts:
Читал заметки на русском и английском.

| **situation/self-criticism** | **emotions** | **[[10 когнитивных искажений (cognitive distortion)\\|cognitive distortion]]** | **rational response** | **emotions after** |
| ---------------------------- | ------------ | ---------------- | --------------------- | ------------------ |
| опоздал на встречу | тревога | катастрофизация | предупредил заранее | спокойствие |
`;

describe('LanguageSettings & folder safety', () => {
  it('validates vault-relative folders and rejects traversal, hidden dirs, empty strings, and forbidden chars', () => {
    expect(languageFolderProblem('English')).toBeUndefined();
    expect(languageFolderProblem('Languages/English')).toBeUndefined();
    expect(languageFolderProblem('  English/  ')).toBeUndefined();

    expect(languageFolderProblem('')).toBeDefined();
    expect(languageFolderProblem('   ')).toBeDefined();
    expect(languageFolderProblem('/')).toBeDefined();
    expect(languageFolderProblem('../English')).toBeDefined();
    expect(languageFolderProblem('English/../Secret')).toBeDefined();
    expect(languageFolderProblem('.hidden')).toBeDefined();
    expect(languageFolderProblem('English/.obsidian')).toBeDefined();
    expect(languageFolderProblem('English\\Lessons')).toBeDefined();
    expect(languageFolderProblem('English:Lessons')).toBeDefined();
  });

  it('normalizes partial and invalid settings safely', () => {
    expect(normalizeLanguageSettings(null)).toEqual(DEFAULT_LANGUAGE_SETTINGS);
    expect(
      normalizeLanguageSettings({
        languages: { english: false },
        folders: { english: '  Study/English/ ' },
        dailyGoalMinutes: 500,
        dailyExercisesGoal: 0,
        autoCheckOnFinish: false,
      }),
    ).toEqual({
      languages: { english: false },
      folders: { english: 'Study/English' },
      dailyGoalMinutes: 240,
      dailyExercisesGoal: 1,
      autoCheckOnFinish: false,
    });

    const settings = {
      vaults: {
        '/vault/main': {
          language: { folders: { english: '../bad' }, dailyGoalMinutes: 25 },
        },
      },
    };
    expect(savedLanguageSettings(settings, '/vault/main')).toEqual({
      ...DEFAULT_LANGUAGE_SETTINGS,
      folders: { english: 'English' },
      dailyGoalMinutes: 25,
    });
  });

  it('sanitizes filenames while preserving Cyrillic and Unicode', () => {
    expect(sanitizeLanguageFileName('../../.secret:file*name?|test')).toBe('secret file name test');
    expect(sanitizeLanguageFileName('Эссе о будущем ИИ — C1')).toBe('Эссе о будущем ИИ — C1');
    expect(sanitizeLanguageFileName('...')).toBe('Untitled');

    const paths = languagePaths('English/');
    expect(paths.profile).toBe('English/Profile.md');
    expect(paths.placement('2026-08-10')).toBe('English/Assessments/2026-08-10 Placement.md');
    expect(paths.lesson('2026-08-10', 'writing', 'The Future: AI/ML?')).toBe(
      'English/Lessons/2026-08-10 Writing - The Future AI ML.md',
    );
    expect(paths.studyNote('../Present Perfect Continuous')).toBe(
      'English/Study Notes/Present Perfect Continuous.md',
    );
  });
});

describe('CEFR adaptive placement engine & floor-mastery guard', () => {
  it('routes Stage 1 scores into foundation (0-2), independent (3-4), and proficient (5-6)', () => {
    expect(PLACEMENT_ITEMS).toHaveLength(18);
    expect(STAGE_1_IDS).toHaveLength(6);

    const lowAnswers: Record<string, number> = {
      'A2-G': getPlacementItem('A2-G')!.correctIndex,
    };
    const lowStage2 = selectStage2Items(lowAnswers);
    expect(lowStage2.route).toBe('foundation');
    expect(lowStage2.stage1Score).toBe(1);
    expect(lowStage2.items).toHaveLength(6);

    const midAnswers: Record<string, number> = {};
    for (const id of ['A2-G', 'A2-V', 'B1-G', 'B1-V']) {
      midAnswers[id] = getPlacementItem(id)!.correctIndex;
    }
    const midStage2 = selectStage2Items(midAnswers);
    expect(midStage2.route).toBe('independent');
    expect(midStage2.stage1Score).toBe(4);
    expect(midStage2.items).toHaveLength(6);

    const highAnswers: Record<string, number> = {};
    for (const id of STAGE_1_IDS) {
      highAnswers[id] = getPlacementItem(id)!.correctIndex;
    }
    const highStage2 = selectStage2Items(highAnswers);
    expect(highStage2.route).toBe('proficient');
    expect(highStage2.stage1Score).toBe(6);
    expect(highStage2.items).toHaveLength(8);
  });

  it('enforces the floor-mastery guard when lower-band mastery is < 2/3', () => {
    // Learner gets A1 (3/3) and A2 (3/3), misses 2 of 3 on B1 (1/3), but guesses B2 (3/3) and C1 (2/3) = 12/18 (raw B2).
    // Because B1 is 1/3 (< 2/3), floor-mastery guard MUST cap placement at B1!
    const luckyAnswers: Record<string, number> = {};
    for (const id of ['A1-G', 'A1-V', 'A1-R', 'A2-G', 'A2-V', 'A2-R', 'B1-G', 'B2-G', 'B2-V', 'B2-R', 'C1-G', 'C1-V']) {
      luckyAnswers[id] = getPlacementItem(id)!.correctIndex;
    }
    // Explicitly wrong on B1-V and B1-R
    luckyAnswers['B1-V'] = 0;
    luckyAnswers['B1-R'] = 0;

    const result = scorePlacement({
      answers: luckyAnswers,
      route: 'independent',
      date: '2026-08-10',
    });

    expect(result.objectiveScore).toBe(12);
    expect(result.overall.level).toBe('B1');
    expect(result.overall.index).toBeLessThanOrEqual(60);
    // Missed B1 items should be seeded into Error Ledger immediately
    expect(result.seededLedger.map((e) => e.concept)).toContain('Make vs Do Collocations');
    expect(result.seededLedger.map((e) => e.concept)).toContain('Concessive Clauses');
  });

  it('scores a genuine B2 learner with deterministic writing sample and seeds Day-1 Error Ledger', () => {
    const answers: Record<string, number> = {};
    // Stage 1: 4/6 correct (A2-G, A2-V, B1-G, B1-R; miss B1-V & B2-G) -> 'independent' route.
    // Stage 2: A2-R, B2-V, B2-R, C1-R correct; miss C1-G & C1-V -> 3 (A1 basal) + 3 + 2 + 2 + 1 = 11/18 = B2.
    for (const id of ['A2-G', 'A2-V', 'A2-R', 'B1-G', 'B1-R', 'B2-V', 'B2-R', 'C1-R']) {
      answers[id] = getPlacementItem(id)!.correctIndex;
    }
    answers['B1-V'] = 0; // missed make vs do
    answers['B2-G'] = 0; // missed third conditional
    answers['C1-G'] = 0; // missed negative inversion
    answers['C1-V'] = 1; // missed mitigate

    const sample =
      'In the last few years, digital tools have been worked as both an assistant and a distraction for my daily work. When I turn off notifications, software helps me organize complex notes and do a breakthrough on hard problems. However, constant messages break deep concentration, although quiet focus blocks help me recover.';

    const result = scorePlacement({
      answers,
      writingResponse: sample,
      date: '2026-08-10',
    });

    expect(result.route).toBe('independent');
    expect(result.objectiveScore).toBe(11);
    expect(result.overall.level).toBe('B2');
    expect(result.writingFeedback?.issues.some((i) => i.concept === 'Present Perfect Continuous')).toBe(true);
    expect(result.writingFeedback?.issues.some((i) => i.concept === 'Make vs Do Collocations')).toBe(true);
    expect(result.profile.ledger.some((e) => e.concept === 'Negative Inversion')).toBe(true);
  });

  it('supports tiered writing prompt selection and manual level profile setup', () => {
    expect(selectWritingPrompt('A1').tier).toBe(1);
    expect(selectWritingPrompt('B2').tier).toBe(2);
    expect(selectWritingPrompt('B2', 1).tier).toBe(3);
    expect(selectWritingPrompt('C2', 1).tier).toBe(3);

    const manual = createManualProfile('C1', '2026-08-10', 30);
    expect(manual.overall.level).toBe('C1');
    expect(manual.speaking.level).toBe('B2');
    expect(manual.dailyGoalMinutes).toBe(30);
    expect(manual.ledger.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Obsidian Markdown schemas, CRLF & Cyrillic round-trips, and resolveIssueRanges', () => {
  const studyNotes: StudyNoteSummary[] = [
    {
      path: 'English/Study Notes/Present Perfect Continuous.md',
      title: 'Present Perfect Continuous',
      concept: 'Present Perfect Continuous',
      category: 'Grammar',
      cefr: 'B2',
      aliases: ['Active vs Passive Present Perfect Progressive'],
      sourceLessons: [],
      examplesCount: 2,
    },
  ];

  it('resolves exact N-th occurrences, whitespace/quote-normalized fallbacks, and blocks dead wikilinks', () => {
    const prose =
      'At first we tried to do a mistake check manually. Later, rushing caused us to do a mistake again, and the change had a huge impact\n  to team morale.';

    const rawIssues: FeedbackIssue[] = [
      {
        category: 'collocation',
        concept: 'Make vs Do Collocations',
        exactQuote: 'do a mistake',
        occurrence: 2,
        replacement: 'make a mistake',
        explanation: 'Mistake collocates with make.',
        // Hallucinated non-existent study note path from AI — must be stripped!
        existingStudyNotePath: 'English/Study Notes/Hallucinated Nonexistent Note.md',
        existingStudyNoteTitle: 'Hallucinated Nonexistent Note',
        suggestedStudyNoteTitle: 'Make vs Do Collocations',
      },
      {
        category: 'collocation',
        concept: 'Noun Preposition Collocations',
        exactQuote: 'impact to',
        occurrence: 1,
        replacement: 'impact on',
        explanation: 'Impact takes on.',
      },
      {
        category: 'grammar',
        concept: 'Active vs Passive Present Perfect Progressive', // matches studyNotes[0] via alias!
        exactQuote: 'phrase edited away in Obsidian',
        occurrence: 1,
        replacement: 'have been working',
        explanation: 'Active ongoing action.',
      },
    ];

    const resolved = resolveIssueRanges(prose, rawIssues, studyNotes);

    // 1. Matches 2nd occurrence of "do a mistake", and strips dead wikilink!
    const first = resolved[0]!;
    expect(first.range).toBeDefined();
    expect(prose.slice(first.range![0], first.range![1])).toBe('do a mistake');
    expect(first.range![0]).toBeGreaterThan(prose.indexOf('do a mistake'));
    expect(first.existingStudyNotePath).toBeUndefined();
    expect(first.existingStudyNoteTitle).toBeUndefined();
    expect(first.suggestedStudyNoteTitle).toBe('Make vs Do Collocations');

    // 2. Matches "impact\n  to" via whitespace-normalized fallback with exact slice offsets!
    const second = resolved[1]!;
    expect(second.range).toBeDefined();
    expect(prose.slice(second.range![0], second.range![1])).toBe('impact\n  to');

    // 3. Unmatched quote degrades gracefully (range: undefined) and links real Study Note via alias!
    const third = resolved[2]!;
    expect(third.range).toBeUndefined();
    expect(third.existingStudyNotePath).toBe('English/Study Notes/Present Perfect Continuous.md');
    expect(third.existingStudyNoteTitle).toBe('Present Perfect Continuous');
  });

  it('round-trips Profile.md with escaped table pipes, CRLF line endings, and custom user Cyrillic sections', () => {
    const profile = createManualProfile('B2', '2026-08-10', 25);
    profile.ledger[0] = {
      concept: 'Present Perfect Continuous',
      category: 'Grammar',
      band: 'B2',
      stage: 2,
      count: 3,
      lastSeen: '2026-08-10',
      nextDue: '2026-08-13',
      studyNotePath: 'English/Study Notes/Present Perfect Continuous.md',
      studyNoteTitle: 'Present Perfect Continuous',
    };

    const serialized = serializeProfile(profile, 'English', '\r\n');
    expect(serialized).toContain('\r\n');
    expect(serialized).not.toMatch(/(?<!\r)\n/);
    // Escaped pipe inside GFM table wikilink
    expect(serialized).toContain(
      '[[English/Study Notes/Present Perfect Continuous\\|Present Perfect Continuous]]',
    );

    // User adds a custom frontmatter property and a Cyrillic personal section in Obsidian
    const userEdited =
      serialized.replace('daily_goal_minutes: 25\r\n', 'daily_goal_minutes: 25\r\ncustom_goal: "Сдать IELTS на 7.5"\r\n') +
      '\r\n## Личные заметки\r\nПовторять лексику перед сном.\r\n';

    const parsed = parseProfile(userEdited, 'English/Profile.md');
    expect(parsed).toBeDefined();
    expect(parsed!.overall.level).toBe('B2');
    expect(parsed!.ledger[0]?.studyNotePath).toBe('English/Study Notes/Present Perfect Continuous.md');
    expect(parsed!.ledger[0]?.stage).toBe(2);

    const updated = updateProfileMarkdown(
      userEdited,
      { ...parsed!, lessonsCompleted: 5 },
      'English',
    );
    expect(updated).toContain('lessons_completed: 5\r\n');
    expect(updated).toContain('custom_goal: "Сдать IELTS на 7.5"\r\n');
    expect(updated).toContain('## Личные заметки\r\nПовторять лексику перед сном.\r\n');
    expect(updated).not.toMatch(/(?<!\r)\n/);
  });

  it('round-trips Writing and Grammar lessons without polluting ## Response prose', () => {
    const draft = buildExerciseDraft({
      folder: 'English',
      date: '2026-08-10',
      mode: 'writing',
      topic: 'the future of AI',
      cefrTarget: 'B2',
      dailyNoteTitle: '10.08.2026',
      targetConcepts: ['Present Perfect Continuous'],
      studyNotes,
    });

    expect(draft.path).toBe('English/Lessons/2026-08-10 Writing - The Future of AI.md');
    draft.response =
      'Over the past decade, researchers have been worked on models that draft code, and teams want to do a breakthrough in safety. However, human judgment remains essential.';
    draft.status = 'reviewed';
    draft.feedback = evaluateOfflineSubmission(draft, studyNotes);

    const md = serializeLesson(draft, 'English', '\n');
    // Crucial invariant: ## Response holds pure untouched learner prose, zero HTML or inline markup
    expect(md).toContain(
      '## Response\nOver the past decade, researchers have been worked on models that draft code, and teams want to do a breakthrough in safety. However, human judgment remains essential.\n\n## Feedback',
    );
    expect(md).toContain('[[English/Study Notes/Present Perfect Continuous|Present Perfect Continuous]]');

    const reparsed = parseLesson(md, draft.path);
    expect(reparsed).toBeDefined();
    expect(reparsed!.response).toBe(draft.response);
    expect(reparsed!.feedback?.issues.length).toBeGreaterThanOrEqual(2);
    expect(reparsed!.feedback?.issues[0]?.range).toBeDefined();

    // Update lesson preserving CRLF
    const crlfUpdated = updateLessonMarkdown(md.replace(/\n/g, '\r\n'), reparsed!, 'English');
    expect(crlfUpdated).not.toMatch(/(?<!\r)\n/);
  });

  it('round-trips Study Notes, appends examples byte-preservingly, and serializes Placement & Curriculum Guide', () => {
    const noteMd = serializeStudyNote(
      {
        title: 'Present Perfect Continuous',
        category: 'Grammar',
        cefr: 'B2',
        corePrinciple: 'Use have/has been + verb-ing for active ongoing processes.',
        learnerOriginal: 'Tools have been worked well.',
        learnerRevised: 'Tools have been working well.',
        contrastPairs: [
          {
            incorrect: 'Researchers have been studied this.',
            correct: 'Researchers have been studying this.',
            note: 'active ongoing',
          },
        ],
        practiceCues: ['Describe a skill you have been practicing this year.'],
        aliases: ['Active vs Passive Present Perfect Progressive'],
        sourceLessonPath: 'English/Assessments/2026-08-10 Placement.md',
      },
      { date: '2026-08-10', eol: '\r\n' },
    );

    const parsedNote = parseStudyNote(noteMd, 'English/Study Notes/Present Perfect Continuous.md');
    expect(parsedNote?.concept).toBe('Present Perfect Continuous');
    expect(parsedNote?.aliases).toEqual(['Active vs Passive Present Perfect Progressive']);
    expect(parsedNote?.examplesCount).toBe(2);

    // No-op when exact original sentence already exists
    expect(
      appendExampleToStudyNote(noteMd, 'Tools have been worked well.', 'Tools have been working well.'),
    ).toBe(noteMd);

    // Appends new sentence pair preserving CRLF and all other lines
    const withSecond = appendExampleToStudyNote(
      noteMd,
      'Teams have been depended on manual checks.',
      'Teams have been depending on manual checks.',
    );
    expect(withSecond).toContain('- **Original:** "Teams have been depended on manual checks."\r\n');
    expect(withSecond).toContain('- **Revised:** "Teams have been depending on manual checks."\r\n');
    expect(withSecond).not.toMatch(/(?<!\r)\n/);

    // Placement assessment round-trip + AI feedback upgrade
    const placement = scorePlacement({
      answers: { 'A2-G': 3, 'A2-V': 1, 'B1-G': 2, 'B1-V': 1 },
      writingResponse: 'Technology helps me focus when notifications are muted, although messages distract me.',
      date: '2026-08-10',
    });
    const placementMd = serializePlacementAssessment(placement, 'English', '\n');
    const parsedPlacement = parseAssessment(placementMd, 'English/Assessments/2026-08-10 Placement.md');
    expect(parsedPlacement?.kind).toBe('placement');
    expect(parsedPlacement?.evaluation).toBe('deterministic');

    const upgradedMd = updatePlacementFeedbackMarkdown(
      placementMd,
      {
        evaluationLabel: 'B2',
        cefrEstimate: 'B2',
        score: 70,
        rubric: { range: 70, accuracy: 68, coherence: 74, register: 68 },
        summary: 'Strong B2 argument structure.',
        issues: [],
        studyNoteProposals: [],
      },
      { overall: { level: 'B2', index: 69 }, writingLevel: 'B2' },
    );
    const parsedUpgraded = parseAssessment(upgradedMd, 'English/Assessments/2026-08-10 Placement.md');
    expect(parsedUpgraded?.evaluation).toBe('ai-enhanced');
    expect(parsedUpgraded?.overall.level).toBe('B2');
    expect(parsedUpgraded?.response).toBe(
      'Technology helps me focus when notifications are muted, although messages distract me.',
    );

    const guideMd = serializeCurriculumGuide({ folder: 'English', profile: placement.profile, studyNotes });
    expect(guideMd).toContain('# English Curriculum Guide');
    expect(guideMd).toContain('[[English/Study Notes/Present Perfect Continuous|Present Perfect Continuous]]');
  });
});

describe('upsertDailyNoteLanguageLink byte preservation', () => {
  it('inserts **Language:** alongside **Listened:** while keeping every other line byte-identical', () => {
    const lessonPath = 'English/Lessons/2026-08-10 Writing - The Future of AI.md';
    const label = 'English · Writing: The Future of AI';

    const updated = upsertDailyNoteLanguageLink(REALISTIC_DAILY_NOTE, lessonPath, label);
    const beforeLines = REALISTIC_DAILY_NOTE.split('\n');
    const afterLines = updated.split('\n');

    expect(afterLines).toHaveLength(beforeLines.length + 1);
    const langIdx = afterLines.findIndex((line) => line.startsWith('**Language:**'));
    expect(afterLines[langIdx]).toBe(
      '**Language:** [[English/Lessons/2026-08-10 Writing - The Future of AI|English · Writing: The Future of AI]]',
    );
    expect(afterLines[langIdx - 1]).toBe('**Listened:** [[Quiet Machinery]]');

    // Remove the single inserted line and prove 100% byte-for-byte identity with original note (including Cyrillic & frontmatter)
    const withoutInserted = [...afterLines.slice(0, langIdx), ...afterLines.slice(langIdx + 1)].join('\n');
    expect(withoutInserted).toBe(REALISTIC_DAILY_NOTE);

    // Exact no-op when the same lesson is linked again
    expect(upsertDailyNoteLanguageLink(updated, lessonPath, label)).toBe(updated);

    // Appends comma-separated link on the same single line for a second completion on that day
    const secondUpdated = upsertDailyNoteLanguageLink(
      updated,
      'English/Lessons/2026-08-10 Grammar - Counterfactual Conditionals.md',
      'English · Grammar: Counterfactual Conditionals',
    );
    expect(secondUpdated.split('\n')).toHaveLength(afterLines.length);
    expect(secondUpdated.split('\n')[langIdx]).toBe(
      '**Language:** [[English/Lessons/2026-08-10 Writing - The Future of AI|English · Writing: The Future of AI]], [[English/Lessons/2026-08-10 Grammar - Counterfactual Conditionals|English · Grammar: Counterfactual Conditionals]]',
    );
  });

  it('preserves CRLF line endings and places link before Gratitude or stream when no media lines exist', () => {
    const crlfNote =
      '---\r\ndone: 50\r\n---\r\n\r\n### Tasks\r\n- [x] #daily/code — test\r\n\r\n### stream of consciousness\r\nЗапись.\r\n';
    const updated = upsertDailyNoteLanguageLink(
      crlfNote,
      'English/Assessments/2026-08-10 Placement.md',
      'English · Placement (B2)',
    );
    expect(updated).not.toMatch(/(?<!\r)\n/);
    expect(updated).toContain(
      '- [x] #daily/code — test\r\n\r\n**Language:** [[English/Assessments/2026-08-10 Placement|English · Placement (B2)]]\r\n\r\n### stream of consciousness',
    );
  });
});

describe('Spaced retrieval math, daily curriculum, drill grading & vault scan', () => {
  it('computes expanding spaced-retrieval intervals (1d -> 3d -> 7d -> 14d -> 30d)', () => {
    expect(SPACED_INTERVAL_DAYS).toEqual([1, 3, 7, 14, 30]);
    expect(nextLedgerDueDate('2026-08-10', 1)).toBe('2026-08-11');
    expect(nextLedgerDueDate('2026-08-10', 2)).toBe('2026-08-13');
    expect(nextLedgerDueDate('2026-08-10', 3)).toBe('2026-08-17');
    expect(nextLedgerDueDate('2026-08-10', 4)).toBe('2026-08-24');
    expect(nextLedgerDueDate('2026-08-10', 5)).toBe('2026-09-09');
    expect(addDaysIso('2026-12-30', 3)).toBe('2027-01-02');
  });

  it('grades grammar and vocabulary 5-item micro-sets deterministically with contraction tolerance', () => {
    const grammarDraft = buildExerciseDraft({
      date: '2026-08-10',
      mode: 'grammar',
      cefrTarget: 'B2',
      targetConcepts: ['Counterfactual Conditionals', 'Present Perfect Continuous'],
    });
    expect(grammarDraft.drills).toHaveLength(5);

    // Answer first 4 correctly (including contraction difference wouldn't vs would not), miss 5th
    grammarDraft.drills.forEach((drill, idx) => {
      if (idx < 4) {
        const canonical = drill.expectedAnswers[0] ?? '';
        drill.answer = canonical.replace('would not', "wouldn't").replace('does not', "doesn't");
      } else {
        drill.answer = 'wrong transformation attempt';
      }
    });

    const { lesson: graded, feedback } = gradeLessonDrills(grammarDraft);
    expect(graded.drills.filter((d) => d.correct).length).toBe(4);
    expect(graded.errorsFound).toBe(1);
    expect(feedback.rubric.accuracy).toBe(80);
    expect(feedback.studyNoteProposals.length).toBe(1);
  });

  it('advances spaced ledger stage on clean practice and resets to Stage 1 (+1d) on error recurrence', () => {
    const profile = createManualProfile('B2', '2026-08-10', 20);
    profile.ledger = [
      {
        concept: 'Counterfactual Conditionals',
        category: 'Grammar',
        band: 'B2',
        stage: 2,
        count: 2,
        lastSeen: '2026-08-07',
        nextDue: '2026-08-10',
      },
      {
        concept: 'Make vs Do Collocations',
        category: 'Collocation',
        band: 'B1',
        stage: 3,
        count: 1,
        lastSeen: '2026-08-03',
        nextDue: '2026-08-10',
      },
    ];

    const plan = buildDailyCurriculum(profile, [], [], '2026-08-10');
    expect(plan.dueEntries).toHaveLength(2);
    expect(plan.recommended.targetConcepts.length).toBeGreaterThan(0);

    // Complete a writing lesson targeting Counterfactual Conditionals cleanly, but recurring Make vs Do error
    const lesson = buildExerciseDraft({
      date: '2026-08-10',
      mode: 'writing',
      profile,
      topic: 'Remote Engineering Teams',
      targetConcepts: ['Counterfactual Conditionals', 'Make vs Do Collocations'],
    });
    lesson.response =
      'If our team had documented decisions earlier, onboarding would have been smoother, even when we did a mistake.';

    const feedback = {
      cefrEstimate: 'B2' as const,
      score: 76,
      rubric: { range: 78, accuracy: 72, coherence: 80, register: 74 },
      summary: 'Strong conditional framing; watch make vs do.',
      issues: [
        {
          category: 'collocation' as const,
          concept: 'Make vs Do Collocations',
          exactQuote: 'did a mistake',
          occurrence: 1,
          replacement: 'made a mistake',
          explanation: 'Use make with mistake.',
        },
        {
          category: 'strength' as const,
          concept: 'Counterfactual Conditionals',
          exactQuote: 'If our team had documented decisions earlier, onboarding would have been smoother',
          occurrence: 1,
          explanation: 'Accurate third conditional.',
        },
      ],
      studyNoteProposals: [],
    };

    const nextProfile = applyFeedbackToProfile(profile, lesson, feedback);
    expect(nextProfile.lessonsCompleted).toBe(1);
    expect(nextProfile.lastPractice).toBe('2026-08-10');
    expect(nextProfile.fourStrands['meaning-focused-output']).toBe(1);

    // Cleanly deployed Counterfactual Conditionals advances Stage 2 -> Stage 3 (+7d = 2026-08-17)
    const condEntry = nextProfile.ledger.find((e) => e.concept === 'Counterfactual Conditionals');
    expect(condEntry?.stage).toBe(3);
    expect(condEntry?.nextDue).toBe('2026-08-17');

    // Recurring error Make vs Do Collocations resets Stage 3 -> Stage 1 (+1d = 2026-08-11) and increments count
    const makeDoEntry = nextProfile.ledger.find((e) => e.concept === 'Make vs Do Collocations');
    expect(makeDoEntry?.stage).toBe(1);
    expect(makeDoEntry?.count).toBe(2);
    expect(makeDoEntry?.nextDue).toBe('2026-08-11');

    // Verify scanLanguageVault reads everything back cleanly from in-memory map
    const texts = new Map<string, string>([
      ['English/Profile.md', serializeProfile(nextProfile, 'English')],
      [lesson.path, serializeLesson({ ...lesson, status: 'reviewed', feedback }, 'English')],
    ]);
    const scanned = scanLanguageVault('English', [...texts.keys()], texts);
    expect(scanned.hasPlacement).toBe(true);
    expect(scanned.profile?.lessonsCompleted).toBe(1);
    expect(scanned.lessons).toHaveLength(1);
  });
});

describe('/language and /english slash command parser', () => {
  it('parses curriculum, placement, check, mode drills, and custom essay requests', () => {
    expect(parseLanguageCommand('hello world')).toBeUndefined();
    expect(parseLanguageCommand('/other test')).toBeUndefined();

    expect(parseLanguageCommand('/language')).toEqual({
      kind: 'curriculum',
      command: 'language',
      language: 'english',
    });
    expect(parseLanguageCommand('/english')).toEqual({
      kind: 'curriculum',
      command: 'english',
      language: 'english',
    });
    expect(parseLanguageCommand('/english test')).toEqual({
      kind: 'placement',
      command: 'english',
      language: 'english',
    });
    expect(parseLanguageCommand('/language level')).toEqual({
      kind: 'placement',
      command: 'language',
      language: 'english',
    });
    expect(parseLanguageCommand('/english check')).toEqual({
      kind: 'check',
      command: 'english',
      language: 'english',
    });
    expect(parseLanguageCommand('/english grammar past perfect')).toEqual({
      kind: 'exercise',
      command: 'english',
      language: 'english',
      mode: 'grammar',
      topic: 'past perfect',
      rawRequest: 'grammar past perfect',
    });
    expect(parseLanguageCommand('/english speaking remote work')).toEqual({
      kind: 'exercise',
      command: 'english',
      language: 'english',
      mode: 'speaking',
      topic: 'remote work',
      rawRequest: 'speaking remote work',
    });
    expect(parseLanguageCommand('/english vocabulary academic hedging')).toEqual({
      kind: 'exercise',
      command: 'english',
      language: 'english',
      mode: 'vocabulary',
      topic: 'academic hedging',
      rawRequest: 'vocabulary academic hedging',
    });
    expect(parseLanguageCommand("/english let's write an essay about the future of AI")).toEqual({
      kind: 'exercise',
      command: 'english',
      language: 'english',
      mode: 'writing',
      topic: 'the future of AI',
      rawRequest: "let's write an essay about the future of AI",
    });

    expect(parseCustomExerciseRequest('write an essay about urban design')).toEqual({
      mode: 'writing',
      topic: 'urban design',
    });
  });
});

describe('Rich visual Study Note templates, Duolingo drill round-trips, and Mistakes aggregation', () => {
  it('round-trips the minimalistic visual Study Note template with memory_hook, Quick Rules, Watch Out, Quick Check, CRLF and extra sections', () => {
    const proposal = buildRichStudyNoteProposal({
      title: 'Articles (a / an / the)',
      category: 'Grammar',
      cefr: 'B1',
      learnerOriginal: 'In USA it creates problems for the society.',
      learnerRevised: 'In the USA it creates problems for society.',
      sourceLessonPath: 'English/Lessons/2026-08-10 Writing - Health.md',
    });
    const raw =
      serializeStudyNote(proposal, { date: '2026-08-10', eol: '\r\n' }) +
      '\r\n## My Extra Notes\r\nRemember Cyrillic has no articles.\r\n';
    expect(raw).not.toMatch(/(?<!\r)\n/);
    expect(raw).toContain('memory_hook:');
    expect(raw).toContain('## Quick Rules\r\n');
    expect(raw).toContain('## Watch Out\r\n');
    expect(raw).toContain('## Quick Check\r\n');

    const doc = parseStudyNoteDocument(raw, 'English/Study Notes/Articles (a an the).md');
    expect(doc).toBeDefined();
    expect(doc?.memoryHook).toContain('A/AN');
    expect(doc?.quickRules.length).toBeGreaterThanOrEqual(2);
    expect(doc?.contrastPairs.length).toBeGreaterThanOrEqual(2);
    expect(doc?.watchOut.length).toBeGreaterThanOrEqual(1);
    expect(doc?.writingExamples).toEqual([
      {
        original: 'In USA it creates problems for the society.',
        revised: 'In the USA it creates problems for society.',
      },
    ]);
    expect(doc?.quickChecks.length).toBeGreaterThanOrEqual(1);
    expect(doc?.extraMarkdown).toContain('Remember Cyrillic has no articles.');

    // Appending a new example keeps CRLF and all other sections intact.
    const appended = appendExampleToStudyNote(
      raw,
      'an double-edged sword',
      'a double-edged sword',
    );
    expect(appended).not.toMatch(/(?<!\r)\n/);
    expect(appended).toContain('- **Original:** "an double-edged sword"\r\n');
    expect(appended).toContain('## Quick Check\r\n');
  });

  it('serializes and parses Duolingo-style tap options and word tiles without spoiler hints', () => {
    const draft = buildExerciseDraft({
      date: '2026-08-10',
      mode: 'grammar',
      cefrTarget: 'B1',
      targetConcepts: ['Articles (a / an / the)', 'Concessive Clauses'],
    });
    expect(draft.drills.every((d) => !d.targetHint)).toBe(true);
    expect(draft.drills.some((d) => (d.options?.length ?? 0) >= 4)).toBe(true);
    const md = serializeLesson(draft, 'English', '\n');
    expect(md).not.toContain('*(Hint:');
    const reparsed = parseLesson(md, draft.path);
    expect(reparsed?.drills.length).toBe(5);
    expect(reparsed?.drills.some((d) => (d.options?.length ?? 0) >= 4)).toBe(true);
  });

  it('collects and deduplicates real lesson mistakes with Profile ledger gaps and links live Study Notes', () => {
    const profile = createManualProfile('B1', '2026-08-10', 20);
    const lesson = buildExerciseDraft({
      date: '2026-08-10',
      mode: 'writing',
      topic: 'GLP-1 Drugs',
      cefrTarget: 'B1',
    });
    lesson.response =
      'In USA people did a mistake and shared useful informations for the society, which is a more sad trend since 3 years.';
    lesson.status = 'reviewed';
    lesson.feedback = evaluateOfflineSubmission(lesson, []);

    const mistakes = collectLearnerMistakes(profile, [lesson], [], '2026-08-10');
    const concepts = mistakes.map((m) => m.concept);
    expect(concepts).toContain('Articles (a / an / the)');
    expect(concepts).toContain('Make vs Do Collocations');
    expect(concepts).toContain('Comparative Structures');
    expect(concepts).toContain('Countable vs Uncountable Nouns');
    const articles = mistakes.find((m) => m.concept === 'Articles (a / an / the)');
    expect(articles?.count).toBeGreaterThanOrEqual(2);
    expect(articles?.examples.length).toBeGreaterThanOrEqual(1);
    expect(articles?.existingStudyNotePath).toBeUndefined();
  });
});
