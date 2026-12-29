import { describe, expect, it } from 'vitest';
import {
  applyFeedbackToProfile, buildDailyCurriculum, buildExerciseDraft, collectLearnerMistakes, createManualProfile,
  detectDeterministicIssues, evaluateOfflineSubmission, gradeLessonDrills, parseProfile, PLACEMENT_ITEMS,
  scanLanguageVault, serializeLesson, serializeProfile, serializeStudyNote, type LanguageLesson, type LanguageProfile,
} from './index';
import { buildRecallRound, matchesRecallAnswer, repeatsRecallError, nextReview, updateRecallSchedule, type RecallResult } from './recall';

const date = '2026-12-30';

function roundFor(profile: LanguageProfile, notes = new Map<string, string>()) {
  const texts = new Map(notes);
  texts.set('English/Profile.md', serializeProfile(profile));
  const scan = scanLanguageVault('English', [...texts.keys()], texts);
  const mistakes = collectLearnerMistakes(scan.profile, scan.lessons, scan.studyNotes, date);
  return buildRecallRound(scan, mistakes, texts, date);
}

function writingLesson(): LanguageLesson {
  const draft = buildExerciseDraft({ date: '2026-12-28', mode: 'writing', topic: 'A project update', cefrTarget: 'B1' });
  draft.response = 'The first day went well. We did a mistake in the estimates. The last day was harder.';
  return { ...draft, status: 'reviewed', feedback: evaluateOfflineSubmission(draft) };
}

describe('English retrieval and transfer', () => {
  it('provides productive prompts for every placement concept, with no gaps or answer choices in the second task', () => {
    for (const item of PLACEMENT_ITEMS) {
      const profile = createManualProfile(item.band, date);
      profile.ledger = [{ ...profile.ledger[0]!, concept: item.concept }];
      const round = roundFor(profile);
      expect(round, item.concept).toHaveLength(1);
      const pattern = round[0]!;
      expect(pattern.cue.split('___')).toHaveLength(2);
      expect(pattern.transfer).not.toContain('___');
      expect(pattern.model).not.toContain('___');
      expect(pattern.check.trim()).not.toBe('');
      expect(matchesRecallAnswer(pattern, pattern.answers[0]!)).toBe(true);
      expect(matchesRecallAnswer(pattern, '')).toBe(false);
      expect(matchesRecallAnswer(pattern, 'mismatched phrase')).toBe(false);
      for (const sentence of pattern.cue.split(/(?<=[.!?])\s+/).filter((part) => !part.includes('___'))) {
        expect(matchesRecallAnswer(pattern, sentence), 'a copied instruction is not an answer').toBe(false);
      }
    }
  });

  it('repairs one real phrase in context, keeps remote prose out and never invents first-person history', () => {
    const profile = createManualProfile('B1', date);
    const lesson = writingLesson();
    const round = roundFor(profile, new Map([[lesson.path, serializeLesson(lesson)]]));
    const first = round[0]!;
    expect(first.source).toBe('Your writing · 2026-12-28');
    expect(first.cue).toBe('We ___ in the estimates.');
    expect(first.original).toBe('did a mistake');
    expect(matchesRecallAnswer(first, '  Made a mistake!  ')).toBe(true);
    expect(matchesRecallAnswer(first, 'We made a mistake in the estimates.')).toBe(true);
    expect(matchesRecallAnswer(first, 'did a mistake')).toBe(false);
    expect(repeatsRecallError(first, 'We did a mistake in the estimates.')).toBe(true);
    expect(repeatsRecallError(first, 'made an error')).toBe(false);
    expect(first.transfer).toContain('research');
    expect(round[1]?.source).toBe('Practice');

    // Never present a stale annotation as the learner’s own words.
    const edited = { ...lesson, response: 'A new version is here.' };
    expect(roundFor(profile, new Map([[lesson.path, serializeLesson(edited)]])).every((p) => p.source === 'Practice')).toBe(true);
  });

  it('uses custom study-note questions without revealing options, handles missing notes and varies examples by stage', () => {
    const profile = createManualProfile('B2', date);
    const note = serializeStudyNote({
      title: 'Coffee orders', category: 'Lexis', cefr: 'B1', corePrinciple: 'Ask politely.',
      contrastPairs: [], practiceCues: [], quickChecks: [{
        question: 'Could I ___ a coffee?', options: ['have', 'having'], correctIndex: 0, why: 'Use the base form.',
      }],
    }, { date });
    profile.ledger[0]!.concept = 'Coffee orders';
    const round = roundFor(profile, new Map([['English/Study Notes/Coffee orders.md', note]]));
    expect(round[0]).toMatchObject({ cue: 'Could I ___ a coffee?', source: 'Study note', answers: ['have'] });
    expect(round[0]?.cue).not.toContain('having');
    expect(roundFor(profile).some((item) => item.concept === 'Coffee orders')).toBe(false);
    const first = round[1]!;
    profile.ledger[1]!.stage = 2;
    expect(roundFor(profile)[0]?.cue).not.toBe(first.cue);
  });

  it('prioritizes the oldest due items, limits a round, and schedules two independent attempts only once', () => {
    const profile = createManualProfile('B2', date);
    const older = createManualProfile('B1', '2026-12-15');
    profile.ledger.push(...older.ledger);
    const round = roundFor(profile);
    expect(round).toHaveLength(3);
    expect(round.slice(0, 2).map((p) => p.due?.nextDue)).toEqual(['2026-12-15', '2026-12-15']);
    const result: RecallResult = { pattern: round[0]!, recall: 'independent', use: 'independent' };
    expect(nextReview(result, date)).toMatchObject({ stage: 2, nextDue: '2027-01-02', count: 1 });
    expect(nextReview({ ...result, recall: 'assisted' }, date)).toMatchObject({ stage: 1, nextDue: '2026-12-31' });
    expect(nextReview({ ...result, use: 'assisted' }, date)).toMatchObject({ stage: 1, nextDue: '2026-12-31' });
    expect(nextReview({ ...result, use: 'skip' }, date)).toBeUndefined();
    profile.ledger.forEach((entry) => { entry.nextDue = '2027-01-01'; });
    const practice = roundFor(profile);
    expect(practice.length).toBeGreaterThan(0);
    expect(practice.every((p) => !p.due)).toBe(true);
    expect(nextReview({ ...result, pattern: practice[0]! }, date)).toBeUndefined();
  });

  it('round-trips an externally annotated profile with escaped links, CRLF and no trailing newline byte-for-byte outside scheduled cells', () => {
    const profile = createManualProfile('B1', '2026-12-28');
    profile.ledger[0]!.studyNotePath = 'English/Study Notes/Duration.md';
    profile.ledger[0]!.studyNoteTitle = 'Длительность';
    const source = serializeProfile(profile, 'English', '\r\n').replace('language: en', 'language: en\r\nsource: learner')
      .replace('| 1 | 1 | 2026-12-28 |', '|   1  | 1 | 2026-12-28 |') + '\r\n## My notes\r\nОставить как есть';
    const item = roundFor(profile).find((p) => p.concept === 'Present Perfect Duration')!;
    const result: RecallResult = { pattern: item, recall: 'independent', use: 'independent' };
    const next = updateRecallSchedule(source, [result], date);
    expect(next).toBe(source.replace('|   1  | 1 | 2026-12-28 | 2026-12-28 |', '|   2  | 1 | 2026-12-30 | 2027-01-02 |'));
    expect(parseProfile(next)?.ledger[0]?.studyNoteTitle).toBe('Длительность');
    expect(updateRecallSchedule(source, [{ ...result, use: 'skip' }], date)).toBe(source);
    expect(() => updateRecallSchedule(next, [result], date)).toThrow(/review table/i);
    const row = source.split('\r\n').find((line) => line.startsWith('| Present Perfect Duration'))!;
    expect(() => updateRecallSchedule(source.replace(row, row + '\r\n' + row), [result], date)).toThrow(/ambiguous/i);
    expect(() => updateRecallSchedule(source.replace('## Error', '~~~dataviewjs\r\n## Error'), [result], date)).toThrow();
    expect(() => updateRecallSchedule(source.replace('## Error', '<!--\r\n## Error'), [result], date)).toThrow();
    expect(() => updateRecallSchedule(source.replace('Next Due', 'Notes'), [result], date)).toThrow();
    expect(() => updateRecallSchedule(source + '\n', [result], date)).toThrow();
  });

  it('does not promote listed targets, ungrounded praise, early practice or unattempted exercises', () => {
    const profile = createManualProfile('B2', date);
    const draft = buildExerciseDraft({ date, profile, mode: 'writing', targetConcepts: profile.ledger.map((e) => e.concept) });
    draft.response = 'I went home after the meeting.';
    const feedback = evaluateOfflineSubmission(draft);
    feedback.issues = [{ category: 'strength', concept: profile.ledger[0]!.concept, exactQuote: 'If I had left', occurrence: 1, explanation: 'Spurious' }];
    expect(applyFeedbackToProfile(profile, draft, feedback).ledger).toEqual(profile.ledger);
    const set = buildExerciseDraft({ date, profile, mode: 'grammar' });
    set.drills[0]!.answer = set.drills[0]!.expectedAnswers[0]!;
    const partial = gradeLessonDrills(set);
    expect(partial.lesson.errorsFound).toBe(0);
    expect(partial.feedback.issues.filter((i) => i.category !== 'strength')).toEqual([]);
    expect(partial.feedback.rubric.accuracy).toBe(100);
    expect(partial.lesson.drills[1]!.correct).toBeUndefined();
    const next = applyFeedbackToProfile(profile, partial.lesson, partial.feedback);
    expect(next.overall).toEqual(profile.overall);
    expect(next.grammar).toEqual(profile.grammar);
    expect(next.ledger[0]?.stage).toBe(2);
    expect(applyFeedbackToProfile(next, partial.lesson, partial.feedback).ledger).toEqual(next.ledger);
  });

  it('varies later sets and counts only recorded practice time', () => {
    const profile = createManualProfile('B2', date);
    const set = buildExerciseDraft({ date, profile, mode: 'grammar' });
    for (const drill of set.drills) drill.answer = drill.expectedAnswers[0]!;
    const { lesson } = gradeLessonDrills(set);
    const second = buildExerciseDraft({ date, profile, mode: 'grammar', lessons: [lesson] });
    expect(second.drills.map((d) => d.prompt)).not.toEqual(lesson.drills.map((d) => d.prompt));
    expect(buildDailyCurriculum(profile, [lesson], [], date).minutesCompletedToday).toBe(0);
    expect(buildDailyCurriculum(profile, [{ ...lesson, durationSeconds: 63 }], [], date).minutesCompletedToday).toBe(1);
  });

  it('recognizes correct passive forms and recommends real English spellings and articles offline', () => {
    const passive = 'Sleep has been studied for many years. This pattern has been studied by researchers.';
    expect(detectDeterministicIssues(passive, 'B2')).toEqual([]);
    const issues = detectDeterministicIssues('They have been studied sound and did an effort. We did progress.', 'B2');
    expect(issues.map((i) => i.replacement)).toEqual(['have been studying', 'made an effort', 'made progress']);
  });

  it('a scoped day lookup preserves actual metadata dates and matches a full scan even after a rename', () => {
    const lesson = writingLesson();
    const texts = new Map([
      ['English/Lessons/2026-01-01 Renamed.md', serializeLesson(lesson).replace('date: 2026-12-28', 'date: "2026-12-28"')],
      ['English/Lessons/2026-12-28 Other day.md', serializeLesson({ ...lesson, date: '2026-01-01' })],
      ['English/Profile.md', serializeProfile(createManualProfile('B2', date))],
      ['Notes/2026-12-28 Entry.md', serializeLesson(lesson)],
    ]);
    const paths = [...texts.keys()];
    const history = scanLanguageVault('English', paths, texts);
    const scoped = scanLanguageVault('English', paths, texts, { day: lesson.date });
    expect(scoped.lessons).toHaveLength(1);
    expect(scoped.lessons).toEqual(history.lessons.filter((l) => l.date === lesson.date));
    expect(scoped.profile).toBeUndefined();
    expect(scanLanguageVault('English', paths, texts, 'study-notes').lessons).toEqual([]);
  });
});

describe('B2 to C1 review over several sessions', () => {
  it('switches context on a later day, keeps independent schedules, and prioritizes the missed form for the next day', () => {
    const profile = createManualProfile('B2', date);
    profile.ledger[1] = createManualProfile('C1', date).ledger[0]!;
    let source = serializeProfile(profile);
    const session = (day: string) => {
      const path = 'English/Profile.md';
      const texts = new Map([[path, source]]);
      const scan = scanLanguageVault('English', [path], texts);
      return buildRecallRound(scan, collectLearnerMistakes(scan.profile, [], [], day), texts, day);
    };

    const [conditional, inversion] = session(date);
    expect(conditional?.concept).toBe('Counterfactual Conditionals');
    expect(inversion?.concept).toBe('Negative Inversion');
    expect(matchesRecallAnswer(conditional!, 'had left')).toBe(true);
    expect(matchesRecallAnswer(conditional!, 'would have left')).toBe(false);
    expect(matchesRecallAnswer(inversion!, 'had we seen')).toBe(true);
    expect(matchesRecallAnswer(inversion!, 'we had seen')).toBe(false);
    expect(repeatsRecallError(inversion!, 'we had seen')).toBe(true);
    expect(matchesRecallAnswer(conditional!, 'If I had left five minutes earlier, I would have caught the train.')).toBe(true);
    expect(repeatsRecallError(conditional!, 'would have left')).toBe(true);
    source = updateRecallSchedule(source, [
      { pattern: conditional!, recall: 'independent', use: 'independent' },
      { pattern: inversion!, recall: 'assisted', use: 'independent' },
    ], date);

    expect(session(date).every((p) => !p.due)).toBe(true);
    const tomorrow = session('2026-12-31');
    expect(tomorrow.map((p) => p.concept)).toEqual(['Negative Inversion']);
    source = updateRecallSchedule(source, [
      { pattern: tomorrow[0]!, recall: 'independent', use: 'independent' },
    ], '2026-12-31');
    expect(session('2027-01-01').every((p) => !p.due)).toBe(true);

    const later = session('2027-01-02');
    expect(later).toHaveLength(1);
    expect(later[0]?.cue).not.toBe(conditional?.cue);
    expect(later[0]?.transfer).not.toBe(conditional?.transfer);
    expect(matchesRecallAnswer(later[0]!, 'could have opened')).toBe(true);
    source = updateRecallSchedule(source, [
      { pattern: later[0]!, recall: 'independent', use: 'independent' },
    ], '2027-01-02');

    expect(session('2027-01-03')[0]?.cue).not.toBe(inversion?.cue);
    expect(matchesRecallAnswer(session('2027-01-03')[0]!, 'do we see')).toBe(true);
    const latest = parseProfile(source)!;
    expect(latest.ledger.map((e) => [e.stage, e.nextDue])).toEqual([[3, '2027-01-09'], [2, '2027-01-03']]);
    expect(latest.lessonsCompleted).toBe(profile.lessonsCompleted);
    expect(latest.overall).toEqual(profile.overall);
    expect(latest.fourStrands).toEqual(profile.fourStrands);
  });
});
