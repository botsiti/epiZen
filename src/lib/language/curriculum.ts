import type { VaultFile } from '../api';
import { addDays, formatDate, parseDate } from '../dates';
import { textIdentity } from '../text';
import {
  findIssueQuoteRange,
  findMatchingStudyNote,
  formatWikilink,
  languagePaths,
  parseAssessment,
  parseLesson,
  parseProfile,
  parseStudyNote,
  resolveIssueRanges,
} from './markdown';
import { countWords, detectDeterministicIssues } from './placement';
import {
  CEFR_BAND_NAMES,
  cefrBandFromIndex,
  cefrBandRank,
  cleanLanguageFolder,
  normalizeLedgerCategory,
  PRACTICE_MODE_LABELS,
  shiftCefrBand,
  type CefrBand,
  type ContrastPair,
  type CurriculumOption,
  type DailyCurriculumPlan,
  type DrillInteraction,
  type DrillItem,
  type DrillItemKind,
  type ErrorLedgerEntry,
  type FeedbackCategory,
  type FeedbackIssue,
  type FourStrandsCounts,
  type LanguageAssessmentSummary,
  type LanguageLesson,
  type LanguageProfile,
  type LanguageVaultScan,
  type LedgerCategory,
  type LessonFeedback,
  type NationStrand,
  type PracticeMode,
  type PushedOutputTarget,
  type SkillScore,
  type StudyNoteProposal,
  type StudyNoteSummary,
} from './types';

export const SPACED_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;

export function addDaysIso(isoDate: string, days: number): string {
  const parsed = parseDate(isoDate, 'YYYY-MM-DD');
  if (!parsed) return isoDate;
  return formatDate(addDays(parsed, days), 'YYYY-MM-DD');
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = parseDate(fromIso, 'YYYY-MM-DD');
  const b = parseDate(toIso, 'YYYY-MM-DD');
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function nextLedgerDueDate(date: string, stage: number): string {
  const clamped = Math.min(SPACED_INTERVAL_DAYS.length, Math.max(1, Math.round(stage)));
  const interval = SPACED_INTERVAL_DAYS[clamped - 1] ?? 1;
  return addDaysIso(date, interval);
}

const ACRONYMS = new Set(['ai', 'ui', 'ux', 'api', 'cefr', 'uk', 'us', 'eu', 'it', 'cbt', 'llm', 'llms']);
const MINOR_TITLE_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);

export function formatTopicTitle(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').replace(/[.?!]+$/, '').trim();
  if (!cleaned) return 'Focused Practice';
  const words = cleaned.split(' ');
  return words
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (idx > 0 && idx < words.length - 1 && MINOR_TITLE_WORDS.has(lower)) return lower;
      if (/^[A-Z0-9]{2,}$/.test(word)) return word;
      return (word[0]?.toUpperCase() ?? '') + word.slice(1);
    })
    .join(' ');
}

function linkLedgerToStudyNotes(
  ledger: readonly ErrorLedgerEntry[],
  studyNotes: readonly StudyNoteSummary[],
): ErrorLedgerEntry[] {
  return ledger.map((entry) => {
    const matched =
      findMatchingStudyNote(entry.studyNotePath, studyNotes) ??
      findMatchingStudyNote(entry.studyNoteTitle, studyNotes) ??
      findMatchingStudyNote(entry.concept, studyNotes);
    if (matched) {
      return {
        ...entry,
        studyNotePath: matched.path,
        studyNoteTitle: matched.title,
      };
    }
    return {
      concept: entry.concept,
      category: entry.category,
      band: entry.band,
      stage: entry.stage,
      count: entry.count,
      lastSeen: entry.lastSeen,
      nextDue: entry.nextDue,
    };
  });
}

/**
 * Scans `<folder>/` in memory from vault file paths and loaded Markdown note texts.
 * Performs zero filesystem reads or writes.
 */
export function scanLanguageVault(
  folder: string,
  paths: readonly (string | VaultFile | { path: string; kind?: string })[],
  texts: ReadonlyMap<string, string>,
  scope?: 'study-notes' | { day: string },
): LanguageVaultScan {
  const root = cleanLanguageFolder(folder) || 'English';
  const layout = languagePaths(root);
  const lessonsPrefix = `${layout.lessonsDir.toLowerCase()}/`;
  const studyNotesPrefix = `${layout.studyNotesDir.toLowerCase()}/`;
  const assessmentsPrefix = `${layout.assessmentsDir.toLowerCase()}/`;
  const profileLower = layout.profile.toLowerCase();

  // Classify each path once. Overview and lesson pages do not need the learner's
  // full history. Scope the expensive Markdown parsers to the visible surface.
  const lessonPaths: string[] = [];
  const studyPaths: string[] = [];
  const assessmentPaths: string[] = [];
  let profilePath: string | undefined;
  for (const item of paths) {
    if (typeof item !== 'string' && item.kind && item.kind !== 'note') continue;
    const path = typeof item === 'string' ? item : item.path;
    const lower = path.toLowerCase();
    if (!lower.endsWith('.md')) continue;
    if (lower.startsWith(studyNotesPrefix)) studyPaths.push(path);
    else if (scope !== 'study-notes' && lower.startsWith(lessonsPrefix)) lessonPaths.push(path);
    else if (!scope && lower === profileLower) profilePath ??= path;
    else if (!scope && lower.startsWith(assessmentsPrefix)) assessmentPaths.push(path);
  }

  const studyNotes: StudyNoteSummary[] = [];
  for (const path of studyPaths) {
    const text = texts.get(path);
    if (text === undefined) continue;
    const parsed = parseStudyNote(text, path);
    if (parsed) studyNotes.push(parsed);
  }
  studyNotes.sort((a, b) => a.title.localeCompare(b.title));

  // 2. Parse Profile.md.
  let profile: LanguageProfile | undefined;
  if (profilePath) {
    const text = texts.get(profilePath);
    if (text !== undefined) {
      const parsed = parseProfile(text, profilePath);
      if (parsed) {
        profile = {
          ...parsed,
          ledger: linkLedgerToStudyNotes(parsed.ledger, studyNotes),
        };
      }
    }
  }

  // 3. Parse Lessons/*.md.
  const lessons: LanguageLesson[] = [];
  for (const path of lessonPaths) {
    const text = texts.get(path);
    if (text === undefined) continue;
    const parsed = parseLesson(text, path, typeof scope === 'object' ? scope.day : undefined);
    if (parsed) {
      const resolvedFeedback = parsed.feedback
        ? {
            ...parsed.feedback,
            issues: resolveIssueRanges(parsed.response, parsed.feedback.issues, studyNotes),
          }
        : undefined;
      lessons.push({
        ...parsed,
        ...(resolvedFeedback ? { feedback: resolvedFeedback } : {}),
      });
    }
  }
  lessons.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));

  // 4. Parse Assessments/*.md.
  const assessments: LanguageAssessmentSummary[] = [];
  for (const path of assessmentPaths) {
    const text = texts.get(path);
    if (text === undefined) continue;
    const parsed = parseAssessment(text, path);
    if (parsed) {
      const resolvedFeedback =
        parsed.feedback && parsed.response !== undefined
          ? {
              ...parsed.feedback,
              issues: resolveIssueRanges(parsed.response, parsed.feedback.issues, studyNotes),
            }
          : parsed.feedback;
      assessments.push({
        ...parsed,
        ...(resolvedFeedback ? { feedback: resolvedFeedback } : {}),
      });
    }
  }
  assessments.sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));

  const hasPlacement = Boolean(profile) || assessments.some((a) => a.kind === 'placement');

  return {
    folder: root,
    ...(profile ? { profile } : {}),
    lessons,
    studyNotes,
    assessments,
    hasPlacement,
  };
}

function computeFourStrands14d(
  profile: LanguageProfile,
  lessons: readonly LanguageLesson[],
  date: string,
): FourStrandsCounts {
  const counts: FourStrandsCounts = {
    'meaning-focused-input': 0,
    'meaning-focused-output': 0,
    'language-focused-learning': 0,
    fluency: 0,
  };

  const completedRecent = lessons.filter((lesson) => {
    if (lesson.status === 'draft') return false;
    const age = daysBetweenIso(lesson.date, date);
    return age >= 0 && age <= 13;
  });

  if (completedRecent.length === 0) {
    return { ...profile.fourStrands };
  }

  for (const lesson of completedRecent) {
    counts[lesson.strand] += 1;
  }
  return counts;
}

function pickUnderRepresentedStrand(counts: FourStrandsCounts, hasDueItems: boolean): NationStrand {
  const priorityOrder: readonly NationStrand[] = hasDueItems
    ? ['meaning-focused-output', 'language-focused-learning', 'fluency', 'meaning-focused-input']
    : ['meaning-focused-output', 'fluency', 'language-focused-learning', 'meaning-focused-input'];

  let bestStrand: NationStrand = priorityOrder[0]!;
  let minVal = counts[bestStrand];
  for (const strand of priorityOrder) {
    if (counts[strand] < minVal) {
      minVal = counts[strand];
      bestStrand = strand;
    }
  }
  return bestStrand;
}

const DEFAULT_WRITING_TOPICS: Readonly<Record<CefrBand, readonly string[]>> = {
  A1: ['My Morning Routine', 'A Favorite Place in My City', 'Weekend Plans with Friends'],
  A2: ['Learning a New Skill', 'Working or Studying from Home', 'A Memorable Short Trip'],
  B1: ['Digital Focus vs Distraction', 'Remote Collaboration Habits', 'How Books and Media Shape Taste'],
  B2: [
    'Deep Work in an Always-On Culture', 'Automation and Creative Craft', 'Designing Sustainable Cities',
    'A Product Launch That Missed Its Deadline', 'Why a Trial Project Is Worth Funding', 'When to Replace a Tool',
  ],
  C1: ['Human Judgment in the Age of AI', 'Institutional Trust and Open Science', 'The Economics of Attention'],
  C2: ['Epistemic Humility in Complex Systems', 'Aesthetic Taste vs Algorithmic Optimization', 'Regulatory Trade-offs in Frontier Tech'],
};

const DEFAULT_SPEAKING_TOPICS: Readonly<Record<CefrBand, readonly string[]>> = {
  A1: ['Introducing My Work and Daily Schedule', 'My Favorite Café or Park'],
  A2: ['A Useful Habit I Built Recently', 'How I Organize My Week'],
  B1: ['Balancing Deep Focus and Instant Messaging', 'A Project That Taught Me Something Unexpected'],
  B2: [
    'Remote Work Trade-offs for Creative Teams', 'Why Calm Software Matters',
    'What We Would Change About the Last Launch', 'Pitching a Trial to a Skeptical Investor',
  ],
  C1: ['Defending Nuanced Trade-offs Under Uncertainty', 'How AI Tools Change Professional Standards'],
  C2: ['Rhetorical Framing in High-Stakes Decisions', 'Long-Term Cultural Effects of Synthetic Media'],
};

function selectFreshTopic(
  candidates: readonly string[],
  recentLessons: readonly LanguageLesson[],
  fallback: string,
): string {
  const history = recentLessons.slice(0, Math.max(12, candidates.length * 2)).map((l) => textIdentity(l.topic));
  const unseen = candidates.find((topic) => !history.includes(textIdentity(topic)));
  if (unseen) return unseen;
  // After exhausting a band, bring back the least recently seen topic.
  return [...candidates].sort((a, b) => history.indexOf(textIdentity(b)) - history.indexOf(textIdentity(a)))[0] ?? fallback;
}

function buildPushedTargetsForConcepts(
  band: CefrBand,
  mode: PracticeMode,
  concepts: readonly string[],
  studyNotes: readonly StudyNoteSummary[],
): PushedOutputTarget[] {
  const targets: PushedOutputTarget[] = [];
  for (const concept of concepts.slice(0, 2)) {
    const matched = findMatchingStudyNote(concept, studyNotes);
    const label = matched
      ? `Apply ${formatWikilink(matched.path, matched.title)} accurately in context`
      : `Deploy **${concept}** accurately at least once`;
    targets.push({
      label,
      met: false,
      concept: matched ? matched.concept : concept,
      ...(matched ? { studyNotePath: matched.path } : {}),
    });
  }

  const rank = cefrBandRank(band);
  const discourseTarget =
    rank <= 1
      ? mode === 'speaking'
        ? 'Connect two ideas clearly using *because* or *so*'
        : 'Include one reason clause using *because* or *when*'
      : rank <= 3
        ? mode === 'speaking'
          ? 'Frame one contrast smoothly (*although*, *while*, or *however*)'
          : 'Include one concessive or contrastive clause (*although*, *whereas*, *while*)'
        : mode === 'speaking'
          ? 'Use one calibrated hedging or concession frame (*albeit*, *to the extent that*, *nonetheless*)'
          : 'Synthesize counter-arguments with C1/C2 framing (*albeit*, *whereas*, *notwithstanding*)';

  targets.push({ label: discourseTarget, met: false });
  return targets;
}

/**
 * Synthesizes today's personalized SLA curriculum from Nation's Four Strands balance (last 14 days),
 * overdue Spaced Error Ledger concepts (`1d -> 3d -> 7d -> 14d -> 30d`), and existing Study Notes.
 */
export function buildDailyCurriculum(
  profile: LanguageProfile,
  lessons: readonly LanguageLesson[],
  studyNotes: readonly StudyNoteSummary[],
  date: string,
): DailyCurriculumPlan {
  const strandCounts14d = computeFourStrands14d(profile, lessons, date);
  const linkedLedger = linkLedgerToStudyNotes(profile.ledger, studyNotes);

  const dueEntries = linkedLedger
    .filter((entry) => !entry.nextDue || entry.nextDue <= date)
    .sort((a, b) => {
      const overdueDiff = daysBetweenIso(a.nextDue || date, date) - daysBetweenIso(b.nextDue || date, date);
      if (overdueDiff !== 0) return -overdueDiff;
      if (b.count !== a.count) return b.count - a.count;
      return a.stage - b.stage;
    });

  const dueStudyNotes: StudyNoteSummary[] = [];
  const seenNotePaths = new Set<string>();
  for (const entry of dueEntries) {
    const matched =
      findMatchingStudyNote(entry.studyNotePath, studyNotes) ??
      findMatchingStudyNote(entry.concept, studyNotes);
    if (matched && !seenNotePaths.has(matched.path)) {
      seenNotePaths.add(matched.path);
      dueStudyNotes.push(matched);
    }
  }

  const underRepresentedStrand = pickUnderRepresentedStrand(strandCounts14d, dueEntries.length > 0);
  const completedToday = lessons.filter((l) => l.date === date && l.status !== 'draft');
  // A prompt length or an exercise count is not evidence of time spent.
  const seconds = completedToday.reduce((sum, l) => sum + Math.max(0, l.durationSeconds ?? 0), 0);
  const minutesCompletedToday = Math.floor(seconds / 60);

  const dueGrammar = dueEntries.filter((e) => e.category === 'Grammar');
  const dueLexis = dueEntries.filter((e) => e.category !== 'Grammar');
  const topDueConcepts = (dueEntries.length > 0 ? dueEntries : linkedLedger).slice(0, 3).map((e) => e.concept);

  const writingTopic = selectFreshTopic(
    DEFAULT_WRITING_TOPICS[profile.writing.level],
    lessons.filter((l) => l.mode === 'writing'),
    'Analytical Reflection',
  );
  const speakingTopic = selectFreshTopic(
    DEFAULT_SPEAKING_TOPICS[profile.speaking.level],
    lessons.filter((l) => l.mode === 'speaking'),
    'Structured Spoken Response',
  );
  const grammarTopic =
    dueGrammar[0]?.concept ??
    linkedLedger.find((e) => e.category === 'Grammar')?.concept ??
    `${profile.grammar.level} Clause & Aspect Precision`;
  const vocabTopic =
    dueLexis[0]?.concept ??
    linkedLedger.find((e) => e.category !== 'Grammar')?.concept ??
    `${profile.vocabulary.level} Collocations & Register`;

  const linkedFor = (concepts: readonly string[]) =>
    concepts.flatMap((c) => {
      const n = findMatchingStudyNote(c, studyNotes);
      return n ? [n] : [];
    });

  const writingOption: CurriculumOption = {
    mode: 'writing',
    strand: 'meaning-focused-output',
    title:
      topDueConcepts[0] !== undefined
        ? `${writingTopic}: Weave in ${topDueConcepts[0]}`
        : `Writing Studio: ${writingTopic}`,
    topic: writingTopic,
    rationale:
      topDueConcepts.length > 0
        ? `Pushed Output targeting ${topDueConcepts.slice(0, 2).join(' and ')} in ${profile.writing.level} prose.`
        : `Builds ${profile.writing.level} → ${shiftCefrBand(profile.writing.level, 1)} argument clarity and cohesion.`,
    cefrTarget: profile.writing.level,
    targetConcepts: topDueConcepts.slice(0, 2),
    linkedStudyNotes: linkedFor(topDueConcepts.slice(0, 2)),
    pushedOutputTargets: buildPushedTargetsForConcepts(
      profile.writing.level,
      'writing',
      topDueConcepts,
      studyNotes,
    ),
    estimatedMinutes: 12,
  };

  const grammarConcepts = (dueGrammar.length > 0 ? dueGrammar : linkedLedger.filter((e) => e.category === 'Grammar'))
    .slice(0, 2)
    .map((e) => e.concept);
  const grammarOption: CurriculumOption = {
    mode: 'grammar',
    strand: 'language-focused-learning',
    title: `Grammar: ${grammarTopic}`,
    topic: grammarTopic,
    rationale:
      dueGrammar.length > 0
        ? `Quick tap review for ${dueGrammar[0]!.concept} (Stage ${dueGrammar[0]!.stage}).`
        : `5 quick ${profile.grammar.level} tap-to-answer grammar checks.`,
    cefrTarget: profile.grammar.level,
    targetConcepts: grammarConcepts.length > 0 ? grammarConcepts : [grammarTopic],
    linkedStudyNotes: linkedFor(grammarConcepts),
    pushedOutputTargets: [],
    estimatedMinutes: 5,
  };

  const vocabConcepts = (dueLexis.length > 0 ? dueLexis : linkedLedger.filter((e) => e.category !== 'Grammar'))
    .slice(0, 2)
    .map((e) => e.concept);
  const vocabularyOption: CurriculumOption = {
    mode: 'vocabulary',
    strand: 'language-focused-learning',
    title: `Vocabulary: ${vocabTopic}`,
    topic: vocabTopic,
    rationale:
      dueLexis.length > 0
        ? `Quick word-choice review for ${dueLexis[0]!.concept}.`
        : `5 quick ${profile.vocabulary.level} word-pair and tone picks.`,
    cefrTarget: profile.vocabulary.level,
    targetConcepts: vocabConcepts.length > 0 ? vocabConcepts : [vocabTopic],
    linkedStudyNotes: linkedFor(vocabConcepts),
    pushedOutputTargets: [],
    estimatedMinutes: 5,
  };

  const speakingOption: CurriculumOption = {
    mode: 'speaking',
    strand: underRepresentedStrand === 'fluency' ? 'fluency' : 'meaning-focused-output',
    title: `Speaking Studio: ${speakingTopic}`,
    topic: speakingTopic,
    rationale:
      underRepresentedStrand === 'fluency'
        ? `Balances Nation's Fluency Development strand with a 60–90s spoken response.`
        : `Strengthens ${profile.speaking.level} spoken discourse framing and active recall.`,
    cefrTarget: profile.speaking.level,
    targetConcepts: topDueConcepts.slice(0, 2),
    linkedStudyNotes: linkedFor(topDueConcepts.slice(0, 2)),
    pushedOutputTargets: buildPushedTargetsForConcepts(
      profile.speaking.level,
      'speaking',
      topDueConcepts,
      studyNotes,
    ),
    estimatedMinutes: 6,
  };

  const modeOptions: Record<PracticeMode, CurriculumOption> = {
    writing: writingOption,
    grammar: grammarOption,
    vocabulary: vocabularyOption,
    speaking: speakingOption,
  };

  let recommended: CurriculumOption = writingOption;
  if (underRepresentedStrand === 'language-focused-learning' && dueEntries.length > 0) {
    recommended = dueEntries[0]?.category === 'Grammar' ? grammarOption : vocabularyOption;
  } else if (underRepresentedStrand === 'fluency' && completedToday.every((l) => l.mode !== 'speaking')) {
    recommended = speakingOption;
  } else if (
    completedToday.some((l) => l.mode === 'writing') &&
    !completedToday.some((l) => l.mode === 'grammar' || l.mode === 'vocabulary')
  ) {
    recommended = dueGrammar.length >= dueLexis.length ? grammarOption : vocabularyOption;
  }

  return {
    date,
    overall: profile.overall,
    strandCounts14d,
    underRepresentedStrand,
    dueEntries,
    dueStudyNotes,
    completedToday,
    minutesCompletedToday,
    recommended,
    modeOptions,
  };
}

// ---------------------------------------------------------------------------
// Offline-Ready Contextualized Drill Banks (Grammar & Vocabulary A1 -> C2)
// ---------------------------------------------------------------------------

interface DrillSeed {
  id: string;
  mode: 'grammar' | 'vocabulary';
  kind: DrillItemKind;
  interaction: DrillInteraction;
  concept: string;
  band: CefrBand;
  instruction: string;
  prompt: string;
  blankSentence?: string;
  options?: readonly string[];
  chunks?: readonly string[];
  expectedAnswers: readonly string[];
  explanation: string;
}

const GRAMMAR_DRILL_BANK: readonly DrillSeed[] = [
  {
    id: 'g-a1-aux',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Present Simple Auxiliaries',
    band: 'A1',
    instruction: 'Tap the right helper verb',
    prompt: 'Where ___ your sister work on Saturdays?',
    blankSentence: 'Where ___ your sister work on Saturdays?',
    options: ['do', 'does', 'is', 'are'],
    expectedAnswers: ['does', 'Where does your sister work on Saturdays?'],
    explanation: '"Your sister" = she → use does + plain verb.',
  },
  {
    id: 'g-a1-neg',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Present Simple Auxiliaries',
    band: 'A1',
    instruction: 'Pick the natural negative form',
    prompt: 'Marco ___ coffee late in the evening.',
    blankSentence: 'Marco ___ coffee late in the evening.',
    options: ["don't drink", "doesn't drinks", "doesn't drink", 'not drinks'],
    expectedAnswers: [
      "doesn't drink",
      'does not drink',
      'Marco does not drink coffee late in the evening.',
      "Marco doesn't drink coffee late in the evening.",
    ],
    explanation: "Only one -s: doesn't already carries it, so use drink (not drinks).",
  },
  {
    id: 'g-a2-past',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Past Continuous vs Simple Past',
    band: 'A2',
    instruction: 'Complete the background action',
    prompt: 'I ___ through the park when my phone suddenly rang.',
    blankSentence: 'I ___ through the park when my phone suddenly rang.',
    options: ['walked', 'was walking', 'am walking', 'were walking'],
    expectedAnswers: [
      'was walking',
      'I was walking through the park when my phone suddenly rang.',
      'I was walking through the park when my phone rang.',
    ],
    explanation: 'Longer scene in progress = was/were + -ing. Short interruption = rang.',
  },
  {
    id: 'g-a2-comp',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Comparative Structures',
    band: 'A2',
    instruction: 'Pick the clean comparative',
    prompt: 'Taking the morning train is ___ than driving across town.',
    blankSentence: 'Taking the morning train is ___ than driving across town.',
    options: ['more faster', 'more fast', 'faster', 'fastest'],
    expectedAnswers: ['faster', 'Taking the morning train is faster than driving across town.'],
    explanation: 'Short word = -er only (faster). Never double up with "more".',
  },
  {
    id: 'g-a2-comp-sad',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Comparative Structures',
    band: 'A2',
    instruction: 'Choose the right comparison',
    prompt: 'There is also a ___ side to this trend.',
    blankSentence: 'There is also a ___ side to this trend.',
    options: ['more sad', 'sadder', 'more sadder', 'saddest'],
    expectedAnswers: ['sadder', 'There is also a sadder side to this trend.'],
    explanation: '"Sad" is 1 syllable → double the d and add -er (sadder).',
  },
  {
    id: 'g-b1-articles-usa',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Articles (a / an / the)',
    band: 'B1',
    instruction: 'Pick the right article',
    prompt: 'In ___ USA, almost 30% of people know about this drug.',
    blankSentence: 'In ___ USA, almost 30% of people know about this drug.',
    options: ['a', 'an', 'the', 'no article'],
    expectedAnswers: ['the', 'In the USA, almost 30% of people know about this drug.'],
    explanation: 'Union/plural country names (the USA, the UK) always take "the".',
  },
  {
    id: 'g-b1-articles-sound',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Articles (a / an / the)',
    band: 'B1',
    instruction: 'Choose a or an',
    prompt: 'New tech is often ___ double-edged sword for society.',
    blankSentence: 'New tech is often ___ double-edged sword for society.',
    options: ['a', 'an', 'the', 'no article'],
    expectedAnswers: ['a', 'New tech is often a double-edged sword for society.'],
    explanation: '"Double" starts with a consonant sound (d) → use a, not an.',
  },
  {
    id: 'g-b1-uncountable',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Countable vs Uncountable Nouns',
    band: 'B1',
    instruction: 'Pick the natural noun form',
    prompt: 'Thanks for sharing so much useful ___ before the meeting.',
    blankSentence: 'Thanks for sharing so much useful ___ before the meeting.',
    options: ['informations', 'an information', 'information', 'the informations'],
    expectedAnswers: ['information', 'Thanks for sharing so much useful information before the meeting.'],
    explanation: 'Information, advice, and feedback are uncountable — never add -s.',
  },
  {
    id: 'g-b1-punct',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Spelling & Punctuation',
    band: 'B1',
    instruction: 'Fix the run-on break between two full thoughts',
    prompt: 'The world is not ___ it has many shades of grey.',
    blankSentence: 'The world is not ___ it has many shades of grey.',
    options: ['binary, it', 'binary. It', 'binary it', 'binary; It'],
    expectedAnswers: ['binary. It', 'The world is not binary. It has many shades of grey.'],
    explanation: 'Two complete sentences need a period (or ", and"), not just a comma.',
  },
  {
    id: 'g-b1-pp-dur',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Present Perfect Duration',
    band: 'B1',
    instruction: 'She started in 2022 and still lives there — pick the tense',
    prompt: 'Elena ___ in Porto since 2022 and runs a small studio.',
    blankSentence: 'Elena ___ in Porto since 2022 and runs a small studio.',
    options: ['lives', 'is living', 'has lived', 'lived'],
    expectedAnswers: [
      'has lived',
      'has been living',
      'Elena has lived in Porto since 2022 and runs a small studio.',
      'Elena has been living in Porto since 2022 and runs a small studio.',
    ],
    explanation: 'Started in the past + still true + "since" → always use have/has.',
  },
  {
    id: 'g-b1-concession',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'tiles',
    concept: 'Concessive Clauses',
    band: 'B1',
    instruction: 'Tap the chunks to build one smooth sentence (no "but")',
    prompt: 'The prototype was simple, but it solved the problem.',
    chunks: ['it solved', 'Although', 'the problem.', 'the prototype', 'was simple,'],
    expectedAnswers: ['Although the prototype was simple, it solved the problem.'],
    explanation: '"Although" already shows contrast — never pair it with "but".',
  },
  {
    id: 'g-b2-ppc',
    mode: 'grammar',
    kind: 'error-repair',
    interaction: 'choice',
    concept: 'Present Perfect Continuous',
    band: 'B2',
    instruction: 'Researchers are doing the action — pick active ongoing form',
    prompt: 'Researchers ___ the effects of sleep on memory for a decade.',
    blankSentence: 'Researchers ___ the effects of sleep on memory for a decade.',
    options: ['have been studied', 'have been studying', 'are studied', 'were studying'],
    expectedAnswers: [
      'have been studying',
      'Researchers have been studying the effects of sleep on memory for a decade.',
      'Researchers have been studying the effects of sleep on memory for over a decade.',
    ],
    explanation: 'Subject does the work = have been + -ing. (-ed makes it passive.)',
  },
  {
    id: 'g-b2-cond3',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Counterfactual Conditionals',
    band: 'B2',
    instruction: 'Imagine a different past result',
    prompt: 'If the team ___ the backup server, the migration would not have failed.',
    blankSentence: 'If the team ___ the backup server, the migration would not have failed.',
    options: ['would have tested', 'tested', 'had tested', 'has tested'],
    expectedAnswers: [
      'had tested',
      'If the team had tested the backup server, the migration would not have failed.',
      "If the team had tested the backup server, the migration wouldn't have failed.",
    ],
    explanation: 'Never put "would" right after "if". Past unreal = If + had + V3.',
  },
  {
    id: 'g-b2-pastperf',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Past Perfect Sequencing',
    band: 'B2',
    instruction: 'The keynote finished BEFORE we arrived — pick the tense',
    prompt: 'By the time we arrived at the hall, the keynote ___.',
    blankSentence: 'By the time we arrived at the hall, the keynote ___.',
    options: ['ended', 'has ended', 'had ended', 'was ending'],
    expectedAnswers: [
      'had ended',
      'had already ended',
      'By the time we arrived at the hall, the keynote had ended.',
      'By the time we arrived at the auditorium, the keynote had ended.',
    ],
    explanation: 'Earlier of two past events takes had + V3 (had ended).',
  },
  {
    id: 'g-b2-cond-tiles',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'tiles',
    concept: 'Counterfactual Conditionals',
    band: 'B2',
    instruction: 'Tap the chunks in order to express an unreal past',
    prompt: 'We left late, so we missed the train.',
    chunks: ['we would have', 'If we had', 'caught the train.', 'left earlier,'],
    expectedAnswers: ['If we had left earlier, we would have caught the train.'],
    explanation: 'Formula: If + had V3, subject + would have V3.',
  },
  {
    id: 'g-c1-inv',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'tiles',
    concept: 'Negative Inversion',
    band: 'C1',
    instruction: 'Build a formal inverted opening starting with "Seldom"',
    prompt: 'One seldom encounters such transparent cost data.',
    chunks: ['encounter', 'Seldom', 'does one', 'such transparent', 'cost data.'],
    expectedAnswers: [
      'Seldom does one encounter such transparent cost data.',
      'Seldom does one encounter such a transparent breakdown of long-term operating costs.',
    ],
    explanation: 'Negative word first → flip into question order (does + subject + base verb).',
  },
  {
    id: 'g-c1-participle',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Participle Clauses',
    band: 'C1',
    instruction: 'Shorten "After the board had reviewed..." cleanly',
    prompt: '___ three independent audits, the board approved the plan.',
    blankSentence: '___ three independent audits, the board approved the plan.',
    options: ['Having reviewed', 'Having review', 'Reviewed', 'Being reviewed'],
    expectedAnswers: [
      'Having reviewed',
      'Having reviewed three independent audits, the board approved the plan.',
      'Having reviewed three independent audits, the board approved the restructuring plan.',
    ],
    explanation: 'Having + V3 shows one completed action before the main verb.',
  },
  {
    id: 'g-c2-subj',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'choice',
    concept: 'Subjunctive & Formal Conditionals',
    band: 'C2',
    instruction: 'Pick the formal inverted conditional',
    prompt: '___ the central bank to tighten rules, smaller funds would merge.',
    blankSentence: '___ the central bank to tighten rules, smaller funds would merge.',
    options: ['If', 'Were', 'Was', 'Should'],
    expectedAnswers: [
      'Were',
      'Were the central bank to tighten rules, smaller funds would merge.',
      'Were the central bank to tighten liquidity requirements next quarter, smaller funds would consolidate.',
    ],
    explanation: 'Were + subject + to-verb is a crisp formal "if" for future hypotheses.',
  },
  {
    id: 'g-c2-cleft',
    mode: 'grammar',
    kind: 'transformation',
    interaction: 'tiles',
    concept: 'Discourse Clefting & Focus',
    band: 'C2',
    instruction: 'Put focus on the true cause ("unclear goals")',
    prompt: 'Unclear goals, not slow code, hurt the rollout.',
    chunks: ['not slow code,', 'What hurt', 'the rollout was', 'but unclear goals.'],
    expectedAnswers: [
      'What hurt the rollout was not slow code, but unclear goals.',
      'What undermined the rollout was not technical latency, but ambiguous governance.',
    ],
    explanation: 'A "What ... was not X, but Y" frame saves the punchline for the end.',
  },
];

const VOCABULARY_DRILL_BANK: readonly DrillSeed[] = [
  {
    id: 'v-a1-routine',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Everyday Verb Phrases',
    band: 'A1',
    instruction: 'Pick the natural meal verb',
    prompt: 'I usually ___ breakfast at 7:30 before heading out.',
    blankSentence: 'I usually ___ breakfast at 7:30 before heading out.',
    options: ['do', 'have', 'make up', 'take on'],
    expectedAnswers: ['have', 'I usually have breakfast at 7:30 before heading out.', 'I usually have breakfast at 7:30 before walking to the bus stop.'],
    explanation: 'Meals pair with have (or eat) — never "do breakfast".',
  },
  {
    id: 'v-a2-travel',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Transport & Travel Collocations',
    band: 'A2',
    instruction: 'Pick the natural transport verb',
    prompt: 'It started raining heavily, so we ___ a taxi back to the hotel.',
    blankSentence: 'It started raining heavily, so we ___ a taxi back to the hotel.',
    options: ['made', 'did', 'took', 'drove'],
    expectedAnswers: ['took', 'It started raining heavily, so we took a taxi back to the hotel.'],
    explanation: 'Public rides pair with take: take a taxi, bus, train, or flight.',
  },
  {
    id: 'v-b1-makedo-1',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Make vs Do Collocations',
    band: 'B1',
    instruction: 'Tap the verb that pairs with "mistakes"',
    prompt: 'Checking the numbers twice helped us avoid ___ careless mistakes.',
    blankSentence: 'Checking the numbers twice helped us avoid ___ careless mistakes.',
    options: ['doing', 'making', 'building', 'giving'],
    expectedAnswers: ['making', 'Checking the numbers twice helped us avoid making careless mistakes.', 'Checking the data twice helped us avoid making careless mistakes.'],
    explanation: 'Results & choices (mistake, decision, plan) use make — not do.',
  },
  {
    id: 'v-b1-prep',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Verb Preposition Collocations',
    band: 'B1',
    instruction: 'Pick the right preposition after "depends"',
    prompt: 'Our delivery timeline depends ___ how fast the supplier ships.',
    blankSentence: 'Our delivery timeline depends ___ how fast the supplier ships.',
    options: ['of', 'from', 'on', 'in'],
    expectedAnswers: ['on', 'Our delivery timeline depends on how fast the supplier ships.', 'Our delivery timeline depends on how quickly the supplier ships the sensors.'],
    explanation: 'Always depend ON, rely ON, count ON — never "of".',
  },
  {
    id: 'v-b1-develop',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Natural Verb Choice',
    band: 'B1',
    instruction: 'Pick the natural verb for medicine or science',
    prompt: 'The drug was originally ___ to help people with diabetes.',
    blankSentence: 'The drug was originally ___ to help people with diabetes.',
    options: ['built', 'developed', 'done', 'constructed'],
    expectedAnswers: ['developed', 'The drug was originally developed to help people with diabetes.'],
    explanation: 'We build houses, but we develop medicines, vaccines, and treatments.',
  },
  {
    id: 'v-b1-idiom-coin',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Natural Idioms & Phrases',
    band: 'B1',
    instruction: 'Pick the natural English expression',
    prompt: 'There is always ___ when a new drug gets popular fast.',
    blankSentence: 'There is always ___ when a new drug gets popular fast.',
    options: ['second side of coin', 'the other side of the coin', 'next side of coin', 'a back coin side'],
    expectedAnswers: ['the other side of the coin', 'There is always the other side of the coin when a new drug gets popular fast.'],
    explanation: 'Fixed phrase: "the other side of the coin" (with both "the"s!).',
  },
  {
    id: 'v-b2-makedo-2',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Make vs Do Collocations',
    band: 'B2',
    instruction: 'Pick the verb that collocates with "breakthrough"',
    prompt: 'After months of testing, the battery lab finally ___ a major breakthrough.',
    blankSentence: 'After months of testing, the battery lab finally ___ a major breakthrough.',
    options: ['did', 'made', 'took', 'put'],
    expectedAnswers: [
      'made',
      'achieved',
      'After months of testing, the battery lab finally made a major breakthrough.',
      'After months of testing, the battery lab finally achieved a major breakthrough.',
    ],
    explanation: 'Breakthrough = a new result → make (or achieve), never do.',
  },
  {
    id: 'v-b2-nounprep',
    mode: 'vocabulary',
    kind: 'collocation',
    interaction: 'choice',
    concept: 'Noun Preposition Collocations',
    band: 'B2',
    instruction: 'Pick the right preposition after "impact"',
    prompt: 'Remote work has had a lasting impact ___ downtown offices.',
    blankSentence: 'Remote work has had a lasting impact ___ downtown offices.',
    options: ['to', 'on', 'for', 'at'],
    expectedAnswers: ['on', 'Remote work has had a lasting impact on downtown offices.', 'Remote work has had a lasting impact on urban commercial real estate.'],
    explanation: 'Influence nouns (impact, effect, influence) always take ON.',
  },
  {
    id: 'v-b2-register',
    mode: 'vocabulary',
    kind: 'register-shift',
    interaction: 'choice',
    concept: 'Formal & Professional Register',
    band: 'B2',
    instruction: 'Upgrade "messed up" for a work email',
    prompt: 'Supply delays ___ the Q3 release schedule.',
    blankSentence: 'Supply delays ___ the Q3 release schedule.',
    options: ['messed up', 'disrupted', 'did bad to', 'broke down'],
    expectedAnswers: [
      'disrupted',
      'affected',
      'Supply delays disrupted the Q3 release schedule.',
      'Supply delays affected the Q3 release schedule.',
    ],
    explanation: 'One clean verb (disrupted / affected) beats casual phrasal verbs in reports.',
  },
  {
    id: 'v-c1-hedging',
    mode: 'vocabulary',
    kind: 'cloze',
    interaction: 'choice',
    concept: 'Academic Hedging & Precision Verbs',
    band: 'C1',
    instruction: 'Pick the verb meaning "reduce the harm of"',
    prompt: 'Coastal wetlands were restored to ___ the impact of storm surges.',
    blankSentence: 'Coastal wetlands were restored to ___ the impact of storm surges.',
    options: ['mitigate', 'delete', 'shrink down', 'cancel'],
    expectedAnswers: [
      'mitigate',
      'alleviate',
      'Coastal wetlands were restored to mitigate the impact of storm surges.',
      'New coastal wetlands were restored to mitigate the impact of seasonal storm surges.',
    ],
    explanation: '"Mitigate" naturally pairs with risk, harm, and impact.',
  },
  {
    id: 'v-c1-critique',
    mode: 'vocabulary',
    kind: 'register-shift',
    interaction: 'choice',
    concept: 'Pragmatic Hedging & Critique',
    band: 'C1',
    instruction: 'Upgrade "doesn’t say anything about" with measured tone',
    prompt: 'The report is ambitious, yet it ___ long-term maintenance costs.',
    blankSentence: 'The report is ambitious, yet it ___ long-term maintenance costs.',
    options: ['ignores totally', 'remains silent on', 'shuts up about', 'skips out on'],
    expectedAnswers: [
      'remains silent on',
      'The report is ambitious, yet it remains silent on long-term maintenance costs.',
      'The white paper is ambitious, yet it remains silent on long-term maintenance costs.',
    ],
    explanation: '"Remains silent on" gives calm, objective critique without sounding harsh.',
  },
  {
    id: 'v-c2-nuance',
    mode: 'vocabulary',
    kind: 'cloze',
    interaction: 'choice',
    concept: 'C2 Lexical Nuance',
    band: 'C2',
    instruction: 'Pick the verb meaning "hide or contradict what is really going on"',
    prompt: 'Her calm delivery ___ the urgency of the crisis behind closed doors.',
    blankSentence: 'Her calm delivery ___ the urgency of the crisis behind closed doors.',
    options: ['belied', 'betrayed', 'declared', 'echoed'],
    expectedAnswers: [
      'belied',
      'Her calm delivery belied the urgency of the crisis behind closed doors.',
      'Her calm, measured delivery belied the urgency of the liquidity crisis behind closed doors.',
    ],
    explanation: 'Belie = mask/contradict the truth. (Betray = accidentally reveal it.)',
  },
  {
    id: 'v-c2-obviate',
    mode: 'vocabulary',
    kind: 'register-shift',
    interaction: 'choice',
    concept: 'C2 Lexical Nuance',
    band: 'C2',
    instruction: 'Replace "made unnecessary" with one sharp verb',
    prompt: 'Automated checks ___ manual audits.',
    blankSentence: 'Automated checks ___ manual audits.',
    options: ['obviated', 'obligated', 'obscured', 'observed'],
    expectedAnswers: [
      'obviated',
      'Automated checks obviated manual audits.',
      'End-to-end cryptographic verification obviated manual reconciliation checks.',
    ],
    explanation: 'Obviate = remove the need for something in advance.',
  },
];

function selectFiveDrills(
  mode: 'grammar' | 'vocabulary',
  targetBand: CefrBand,
  focusConcepts: readonly string[],
  lessons: readonly LanguageLesson[],
  customTopic?: string,
): DrillItem[] {
  const bank = mode === 'grammar' ? GRAMMAR_DRILL_BANK : VOCABULARY_DRILL_BANK;
  const targetRank = cefrBandRank(targetBand);
  const conceptKeys = focusConcepts.map((c) => textIdentity(c)).filter(Boolean);
  const topicKey = customTopic ? textIdentity(customTopic) : '';

  // A new set should not simply repeat the last five questions. Prefer
  // recently missed items and vary prompts that were already answered well.
  const recent = new Map<string, number>();
  for (const lesson of lessons.filter((l) => l.mode === mode && l.status === 'reviewed').slice(0, 3)) {
    for (const item of lesson.drills) {
      const key = textIdentity(item.prompt);
      if (item.answer.trim() && !recent.has(key)) recent.set(key, item.correct === false ? 4 : -14);
    }
  }

  const scored = bank.map((seed) => {
    const dist = Math.abs(cefrBandRank(seed.band) - targetRank);
    const seedConceptKey = textIdentity(seed.concept);
    const matchesFocus = conceptKeys.some((k) => seedConceptKey.includes(k) || k.includes(seedConceptKey));
    const matchesTopic =
      topicKey.length >= 3 &&
      (seedConceptKey.includes(topicKey) ||
        topicKey.includes(seedConceptKey) ||
        textIdentity(seed.instruction).includes(topicKey));
    const priority = (matchesTopic ? 100 : 0) + (matchesFocus ? 50 : 0) - dist * 10 +
      (recent.get(textIdentity(seed.prompt)) ?? 0);
    return { seed, priority };
  });

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, 5).map(({ seed }, idx) => ({
    id: seed.id,
    index: idx + 1,
    kind: seed.kind,
    interaction: seed.interaction,
    concept: seed.concept,
    band: seed.band,
    instruction: seed.instruction,
    prompt: seed.prompt,
    ...(seed.blankSentence ? { blankSentence: seed.blankSentence } : {}),
    ...(seed.options ? { options: [...seed.options] } : {}),
    ...(seed.chunks ? { chunks: [...seed.chunks] } : {}),
    expectedAnswers: [...seed.expectedAnswers],
    explanation: seed.explanation,
    answer: '',
  }));
}

function writingWordRangeForBand(band: CefrBand): { min: number; max: number; register: string } {
  const rank = cefrBandRank(band);
  if (rank <= 1) return { min: 45, max: 80, register: 'Clear personal message or description' };
  if (rank <= 3) return { min: 140, max: 200, register: 'Structured analytical essay' };
  return { min: 220, max: 320, register: 'Nuanced critical synthesis' };
}

function buildWritingPromptText(topic: string, band: CefrBand): string {
  const { min, max, register } = writingWordRangeForBand(band);
  const rank = cefrBandRank(band);
  if (rank <= 1) {
    return `Write a clear, friendly note about **${topic}**. Describe one concrete example from your daily life and explain why it matters to you. *(Target: ${min}–${max} words · Register: ${register})*`;
  }
  if (rank <= 3) {
    return `A colleague disagrees with you about **${topic}**. Write them a short reply. Acknowledge one concern, give a concrete example and propose a next step. *(${min}–${max} words)*`;
  }
  return `Write a briefing on **${topic}** for a decision-maker. Compare two positions fairly, defend a recommendation and name one fact that would change your mind. *(${min}–${max} words)*`;
}

function buildSpeakingPromptAndPoints(topic: string, band: CefrBand): { prompt: string; talkingPoints: string[] } {
  const rank = cefrBandRank(band);
  if (rank <= 1) {
    return {
      prompt: `Speak for 45–60 seconds about **${topic}**. Take 15 seconds to glance at the talking points, then speak naturally without reading word for word.`,
      talkingPoints: [
        `What ${topic.toLowerCase()} looks like in your normal week`,
        'One specific detail or example you enjoy',
        'Why it is important or useful to you',
      ],
    };
  }
  if (rank <= 3) {
    return {
      prompt: `Speak for 60–90 seconds giving a structured viewpoint on **${topic}**. Take 15 seconds to plan your opening claim, contrast, and conclusion.`,
      talkingPoints: [
        'Your main observation or personal experience with this topic',
        'One important trade-off or opposing perspective to acknowledge',
        'A practical takeaway or recommendation',
      ],
    };
  }
  return {
    prompt: `Deliver a 90–120 second analytical briefing on **${topic}**. Frame the core tension, qualify key assumptions, and close with a decisive synthesis.`,
    talkingPoints: [
      'The primary structural shift or claim worth examining',
      'Where conventional wisdom oversimplifies the trade-offs',
      'Under what conditions your thesis holds strongest',
    ],
  };
}

export interface BuildExerciseOptions {
  folder?: string;
  date: string;
  mode: PracticeMode;
  profile?: LanguageProfile;
  studyNotes?: readonly StudyNoteSummary[];
  lessons?: readonly LanguageLesson[];
  topic?: string;
  dailyNoteTitle?: string;
  cefrTarget?: CefrBand;
  strand?: NationStrand;
  targetConcepts?: readonly string[];
}

/**
 * Builds a complete offline-ready `LanguageLesson` draft across any of the 4 practice modes
 * (`writing`, `grammar`, `vocabulary`, `speaking`), supporting custom user topics (e.g.
 * `"the future of AI"`) and due Error Ledger / Study Note Pushed Output targets.
 */
export function buildExerciseDraft(options: BuildExerciseOptions): LanguageLesson {
  const folder = cleanLanguageFolder(options.folder ?? 'English') || 'English';
  const paths = languagePaths(folder);
  const studyNotes = options.studyNotes ?? [];
  const lessons = options.lessons ?? [];
  const profile = options.profile;

  const skillBand: CefrBand =
    options.cefrTarget ??
    (options.mode === 'writing'
      ? profile?.writing.level
      : options.mode === 'grammar'
        ? profile?.grammar.level
        : options.mode === 'vocabulary'
          ? profile?.vocabulary.level
          : profile?.speaking.level) ??
    profile?.overall.level ??
    'B1';

  const dueFromProfile = (profile?.ledger ?? [])
    .filter((entry) => !entry.nextDue || entry.nextDue <= options.date)
    .filter((entry) =>
      options.mode === 'grammar'
        ? entry.category === 'Grammar'
        : options.mode === 'vocabulary'
          ? entry.category !== 'Grammar'
          : true,
    )
    .map((entry) => entry.concept);

  const rawFocusConcepts =
    options.targetConcepts && options.targetConcepts.length > 0
      ? [...options.targetConcepts]
      : dueFromProfile.slice(0, 2);

  const topic = options.topic?.trim()
    ? formatTopicTitle(options.topic)
    : options.mode === 'writing'
      ? selectFreshTopic(
          DEFAULT_WRITING_TOPICS[skillBand],
          lessons.filter((l) => l.mode === 'writing'),
          'Analytical Essay',
        )
      : options.mode === 'speaking'
        ? selectFreshTopic(
            DEFAULT_SPEAKING_TOPICS[skillBand],
            lessons.filter((l) => l.mode === 'speaking'),
            'Spoken Reflection',
          )
        : rawFocusConcepts[0] ?? `${skillBand} ${PRACTICE_MODE_LABELS[options.mode]} Focus`;

  const strand: NationStrand =
    options.strand ??
    (options.mode === 'grammar' || options.mode === 'vocabulary'
      ? 'language-focused-learning'
      : 'meaning-focused-output');

  const formattedTargetConcepts = rawFocusConcepts.map((c) => {
    const matched = findMatchingStudyNote(c, studyNotes);
    return matched ? formatWikilink(matched.path) : c;
  });

  const path = paths.lesson(options.date, options.mode, topic);
  const title = `${PRACTICE_MODE_LABELS[options.mode]}: ${topic}`;
  const dailyNoteLink = options.dailyNoteTitle ? formatWikilink(options.dailyNoteTitle) : undefined;

  if (options.mode === 'grammar' || options.mode === 'vocabulary') {
    const drills = selectFiveDrills(options.mode, skillBand, rawFocusConcepts, lessons, options.topic);
    const drillConcepts = [...new Set(drills.map((d) => d.concept))].slice(0, 3).map((c) => {
      const matched = findMatchingStudyNote(c, studyNotes);
      return matched ? formatWikilink(matched.path) : c;
    });
    return {
      path,
      language: 'en',
      mode: options.mode,
      strand,
      topic,
      title,
      cefrTarget: skillBand,
      status: 'draft',
      date: options.date,
      ...(dailyNoteLink ? { dailyNoteLink } : {}),
      wordCount: 0,
      targetConcepts: formattedTargetConcepts.length > 0 ? formattedTargetConcepts : drillConcepts,
      prompt:
        options.mode === 'grammar'
          ? `5 quick ${skillBand} grammar picks. Tap the right answer or arrange the tiles.`
          : `5 quick ${skillBand} word-choice picks. Tap the option that sounds most natural.`,
      pushedOutputTargets: [],
      response: '',
      drills,
    };
  }

  if (options.mode === 'speaking') {
    const spoken = buildSpeakingPromptAndPoints(topic, skillBand);
    return {
      path,
      language: 'en',
      mode: 'speaking',
      strand,
      topic,
      title,
      cefrTarget: skillBand,
      status: 'draft',
      date: options.date,
      ...(dailyNoteLink ? { dailyNoteLink } : {}),
      wordCount: 0,
      targetConcepts: formattedTargetConcepts,
      prompt: spoken.prompt,
      talkingPoints: spoken.talkingPoints,
      pushedOutputTargets: buildPushedTargetsForConcepts(skillBand, 'speaking', rawFocusConcepts, studyNotes),
      response: '',
      drills: [],
    };
  }

  return {
    path,
    language: 'en',
    mode: 'writing',
    strand,
    topic,
    title,
    cefrTarget: skillBand,
    status: 'draft',
    date: options.date,
    ...(dailyNoteLink ? { dailyNoteLink } : {}),
    wordCount: 0,
    targetConcepts: formattedTargetConcepts,
    prompt: buildWritingPromptText(topic, skillBand),
    pushedOutputTargets: buildPushedTargetsForConcepts(skillBand, 'writing', rawFocusConcepts, studyNotes),
    response: '',
    drills: [],
  };
}

// ---------------------------------------------------------------------------
// Deterministic Offline Grading & Heuristic Evaluation
// ---------------------------------------------------------------------------

function normalizeDrillAnswer(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .replace(/\bdoesn't\b/g, 'does not')
    .replace(/\bdon't\b/g, 'do not')
    .replace(/\bdidn't\b/g, 'did not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\bwouldn't\b/g, 'would not')
    .replace(/\bhadn't\b/g, 'had not')
    .replace(/\bhasn't\b/g, 'has not')
    .replace(/\bhaven't\b/g, 'have not')
    .replace(/\bisn't\b/g, 'is not')
    .replace(/\baren't\b/g, 'are not')
    .replace(/\bwasn't\b/g, 'was not')
    .replace(/\bweren't\b/g, 'were not')
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/[.?!,;:"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDrillAnswerCorrect(answer: string, expectedAnswers: readonly string[]): boolean {
  const norm = normalizeDrillAnswer(answer);
  if (!norm) return false;
  return expectedAnswers.some((exp) => normalizeDrillAnswer(exp) === norm);
}

function buildProposalForConcept(
  concept: string,
  category: LedgerCategory,
  band: CefrBand,
  explanation: string,
  learnerOriginal: string | undefined,
  learnerRevised: string | undefined,
  sourceLessonPath?: string,
): StudyNoteProposal {
  const contrastPairs: ContrastPair[] =
    learnerOriginal && learnerRevised
      ? [
          {
            incorrect: learnerOriginal,
            correct: learnerRevised,
            note: 'target pattern in context',
          },
        ]
      : [
          {
            incorrect: `Unmonitored ${concept.toLowerCase()} usage`,
            correct: `Calibrated ${band} ${concept.toLowerCase()} structure`,
          },
        ];

  return {
    title: concept,
    category,
    cefr: band,
    corePrinciple: explanation,
    ...(learnerOriginal ? { learnerOriginal } : {}),
    ...(learnerRevised ? { learnerRevised } : {}),
    contrastPairs,
    practiceCues: [
      `Write one original sentence applying ${concept} to your current work or studies.`,
      `Scan your next draft specifically for ${concept} before submitting.`,
    ],
    ...(sourceLessonPath ? { sourceLessonPath } : {}),
  };
}

export function gradeLessonDrills(
  lesson: LanguageLesson,
  studyNotes: readonly StudyNoteSummary[] = [],
): { lesson: LanguageLesson; feedback: LessonFeedback } {
  const categoryForMode: FeedbackCategory = lesson.mode === 'vocabulary' ? 'collocation' : 'grammar';
  const ledgerCatForMode: LedgerCategory = lesson.mode === 'vocabulary' ? 'Collocation' : 'Grammar';

  let correctCount = 0;
  const rawIssues: FeedbackIssue[] = [];
  const proposalsMap = new Map<string, StudyNoteProposal>();

  const gradedDrills: DrillItem[] = lesson.drills.map((drill) => {
    // Finishing a partial set never turns the unanswered prompts into mistakes.
    if (!drill.answer.trim()) return { ...drill, correct: undefined, feedback: undefined };
    const isCorrect =
      drill.expectedAnswers.length > 0
        ? isDrillAnswerCorrect(drill.answer, drill.expectedAnswers) ||
          (Boolean(drill.blankSentence?.includes('___')) &&
            isDrillAnswerCorrect(
              drill.blankSentence!.replace('___', drill.answer.trim()),
              drill.expectedAnswers,
            ))
        : countWords(drill.answer) >= 1;

    if (isCorrect) {
      correctCount += 1;
      return {
        ...drill,
        correct: true,
        feedback: drill.explanation || 'Accurate transformation.',
      };
    }

    const expectedPrimary = drill.expectedAnswers[0] ?? '';
    const feedbackMsg = expectedPrimary
      ? `Target: "${expectedPrimary}" — ${drill.explanation}`
      : drill.explanation || 'Review the target pattern and retry.';

    rawIssues.push({
      category: categoryForMode,
      concept: drill.concept,
      exactQuote: drill.answer.trim() || drill.prompt,
      occurrence: 1,
      ...(expectedPrimary ? { replacement: expectedPrimary } : {}),
      explanation: drill.explanation || 'Review this target form.',
      band: drill.band,
      suggestedStudyNoteTitle: drill.concept,
    });

    const existingNote = findMatchingStudyNote(drill.concept, studyNotes);
    if (!existingNote && !proposalsMap.has(textIdentity(drill.concept))) {
      proposalsMap.set(
        textIdentity(drill.concept),
        buildProposalForConcept(
          drill.concept,
          ledgerCatForMode,
          drill.band,
          drill.explanation || `Core ${drill.band} pattern for ${drill.concept}.`,
          drill.answer.trim() || drill.prompt,
          expectedPrimary || undefined,
          lesson.path,
        ),
      );
    }

    return {
      ...drill,
      correct: false,
      feedback: feedbackMsg,
    };
  });

  const firstCorrectDrill = gradedDrills.find((d) => d.correct === true);
  if (firstCorrectDrill) {
    rawIssues.push({
      category: 'strength',
      concept: firstCorrectDrill.concept,
      exactQuote: firstCorrectDrill.answer.trim() || firstCorrectDrill.prompt,
      occurrence: 1,
      explanation: `Clean, accurate deployment of ${firstCorrectDrill.concept}.`,
    });
  }

  const total = gradedDrills.filter((item) => item.correct !== undefined).length;
  const accuracy = total ? Math.round((correctCount / total) * 100) : 0;
  const score = accuracy;
  const resolvedIssues = resolveIssueRanges('', rawIssues, studyNotes);

  const feedback: LessonFeedback = {
    evaluationLabel: lesson.cefrTarget,
    cefrEstimate: lesson.cefrTarget,
    score,
    rubric: {
      range: Math.min(96, Math.max(30, score)),
      accuracy,
      coherence: Math.min(96, Math.max(40, score)),
      register: Math.min(96, Math.max(35, score)),
    },
    summary: `${correctCount} of ${total} attempts correct. ${gradedDrills.length - total} unanswered.`,
    issues: resolvedIssues,
    studyNoteProposals: [...proposalsMap.values()],
    source: 'deterministic',
  };

  const gradedLesson: LanguageLesson = {
    ...lesson,
    status: 'reviewed',
    score,
    errorsFound: total - correctCount,
    drills: gradedDrills,
    feedback,
  };

  return { lesson: gradedLesson, feedback };
}

/**
 * Deterministic offline grader for Grammar/Vocabulary micro-sets and heuristic + noticing-checklist
 * evaluator for Writing/Speaking submissions when Language review is unconnected.
 */
export function evaluateOfflineSubmission(
  lesson: LanguageLesson,
  studyNotes: readonly StudyNoteSummary[] = [],
): LessonFeedback {
  if (lesson.mode === 'grammar' || lesson.mode === 'vocabulary') {
    return gradeLessonDrills(lesson, studyNotes).feedback;
  }

  const prose = lesson.response.trim();
  const words = countWords(prose);
  const { min } = writingWordRangeForBand(lesson.cefrTarget);
  const targetWords = lesson.mode === 'speaking' ? Math.max(35, Math.round(min * 0.65)) : min;

  const detected = detectDeterministicIssues(prose, lesson.cefrTarget);
  const resolvedIssues = resolveIssueRanges(prose, detected, studyNotes);
  const errorIssues = resolvedIssues.filter((i) => i.category !== 'strength');

  const proposals: StudyNoteProposal[] = [];
  const seenConcepts = new Set<string>();
  for (const issue of errorIssues) {
    if (issue.existingStudyNotePath) continue;
    const key = textIdentity(issue.concept);
    if (seenConcepts.has(key)) continue;
    seenConcepts.add(key);
    proposals.push(
      buildProposalForConcept(
        issue.suggestedStudyNoteTitle ?? issue.concept,
        normalizeLedgerCategory(issue.category),
        issue.band ?? lesson.cefrTarget,
        issue.explanation,
        issue.exactQuote,
        issue.replacement,
        lesson.path,
      ),
    );
  }

  const lengthRatio = words === 0 ? 0 : Math.min(1.15, words / Math.max(20, targetWords));
  const uniqueRatio =
    words > 0
      ? new Set(
          prose
            .toLowerCase()
            .replace(/[^\p{L}\p{N}'’-]+/gu, ' ')
            .split(/\s+/)
            .filter(Boolean),
        ).size / words
      : 0;

  const metTargets = lesson.pushedOutputTargets.filter((t) => {
    if (t.met) return true;
    if (t.concept && prose.toLowerCase().includes(t.concept.toLowerCase())) return true;
    return false;
  }).length;

  const baseBandScore =
    lesson.cefrTarget === 'A1'
      ? 24
      : lesson.cefrTarget === 'A2'
        ? 38
        : lesson.cefrTarget === 'B1'
          ? 54
          : lesson.cefrTarget === 'B2'
            ? 68
            : lesson.cefrTarget === 'C1'
              ? 82
              : 92;

  const range = Math.round(Math.min(95, Math.max(20, baseBandScore - 6 + uniqueRatio * 18 + metTargets * 3)));
  const accuracy = Math.round(Math.min(95, Math.max(20, baseBandScore + 4 - errorIssues.length * 7)));
  const coherence = Math.round(
    Math.min(95, Math.max(20, baseBandScore - 8 + lengthRatio * 14 + (resolvedIssues.some((i) => i.category === 'strength') ? 6 : 0))),
  );
  const register = Math.round(Math.min(95, Math.max(20, baseBandScore - 4 + lengthRatio * 8)));
  const score = words === 0 ? 20 : Math.round((range + accuracy + coherence + register) / 4);

  const summary =
    words === 0
      ? 'Draft saved. Write a few lines and tap Finish & Check whenever you are ready.'
      : errorIssues.length > 0
        ? `Quick offline check (${words} words): ${errorIssues.length} ${errorIssues.length === 1 ? 'slip' : 'slips'} marked — click any red highlight to see the fix. Connect AI in Settings for deeper review.`
        : `No matches in the offline patterns (${words} words). Check whether the wording fits your audience.`;

  return {
    evaluationLabel: lesson.cefrTarget,
    cefrEstimate: cefrBandFromIndex(score),
    score,
    rubric: { range, accuracy, coherence, register },
    summary,
    issues: resolvedIssues,
    studyNoteProposals: proposals,
    source: 'deterministic',
  };
}

// ---------------------------------------------------------------------------
// Profile & Spaced Error Ledger Progression
// ---------------------------------------------------------------------------

function smoothSkillUpdate(current: SkillScore, lessonScore: number, weight = 0.24): SkillScore {
  const rawDelta = Math.round((lessonScore - current.index) * weight);
  const boundedDelta = Math.min(6, Math.max(-5, rawDelta));
  const nextIndex = Math.min(99, Math.max(10, current.index + boundedDelta));
  return {
    level: cefrBandFromIndex(nextIndex),
    index: nextIndex,
  };
}

function cleanConceptName(raw: string): string {
  if (!raw.trim().startsWith('[[')) return raw.trim();
  const withoutBrackets = raw.replace(/^\[\[/, '').replace(/\]\]$/, '');
  const pipeParts = withoutBrackets.split('|');
  const chosen = (pipeParts[1] ?? pipeParts[0] ?? '').trim();
  const slashParts = chosen.split('/');
  return (slashParts.at(-1) ?? chosen).replace(/\.md$/i, '').trim();
}

/**
 * Applies a completed/reviewed lesson and its feedback to the learner's `LanguageProfile`:
 * updates sub-skill mastery indices smoothly, increments `lessonsCompleted` and Four Strands
 * session counts, and advances (`1d -> 3d -> 7d -> 14d -> 30d`) or resets (`Stage 1`) Error Ledger items.
 */
export function applyFeedbackToProfile(
  profile: LanguageProfile,
  lesson: LanguageLesson,
  feedback: LessonFeedback,
  studyNotes: readonly StudyNoteSummary[] = [],
): LanguageProfile {
  const completeSet = lesson.drills.length > 0 && lesson.drills.every((drill) => drill.answer.trim() && drill.expectedAnswers.length);
  const grammar =
    lesson.mode === 'grammar' && completeSet
      ? smoothSkillUpdate(profile.grammar, feedback.rubric.accuracy, 0.26)
      : lesson.mode === 'writing'
        ? smoothSkillUpdate(profile.grammar, feedback.rubric.accuracy || feedback.score, 0.12)
        : profile.grammar;

  const vocabulary =
    lesson.mode === 'vocabulary' && completeSet
      ? smoothSkillUpdate(profile.vocabulary, feedback.rubric.accuracy, 0.26)
      : lesson.mode === 'writing'
        ? smoothSkillUpdate(profile.vocabulary, feedback.rubric.range || feedback.score, 0.12)
        : profile.vocabulary;

  const writing =
    lesson.mode === 'writing'
      ? smoothSkillUpdate(profile.writing, feedback.score, 0.25)
      : profile.writing;

  const speaking =
    lesson.mode === 'speaking'
      ? smoothSkillUpdate(profile.speaking, feedback.score, 0.26)
      : profile.speaking;

  const reading =
    lesson.strand === 'meaning-focused-input'
      ? smoothSkillUpdate(profile.reading, feedback.score, 0.18)
      : profile.reading;

  const overallIndex = Math.round(
    grammar.index * 0.22 +
      vocabulary.index * 0.22 +
      reading.index * 0.18 +
      writing.index * 0.23 +
      speaking.index * 0.15,
  );
  const overall: SkillScore = (lesson.mode === 'grammar' || lesson.mode === 'vocabulary') && !completeSet
    ? profile.overall
    : { level: cefrBandFromIndex(overallIndex), index: overallIndex };

  const fourStrands: FourStrandsCounts = {
    ...profile.fourStrands,
    [lesson.strand]: (profile.fourStrands[lesson.strand] ?? 0) + 1,
  };

  // Spaced Error Ledger updates
  const ledgerByKey = new Map<string, ErrorLedgerEntry>();
  const ledgerOrder: string[] = [];
  for (const entry of profile.ledger) {
    const key = textIdentity(entry.concept);
    if (!key) continue;
    ledgerByKey.set(key, { ...entry });
    ledgerOrder.push(key);
  }

  const errorKeysToday = new Set<string>();
  for (const issue of feedback.issues) {
    if (issue.category === 'strength') continue;
    const conceptName = cleanConceptName(issue.suggestedStudyNoteTitle ?? issue.concept);
    const key = textIdentity(conceptName);
    if (!key) continue;
    errorKeysToday.add(key);

    const existing = ledgerByKey.get(key);
    if (existing) {
      if (existing.lastSeen > lesson.date) continue;
      existing.stage = 1;
      existing.count += 1;
      existing.lastSeen = lesson.date;
      existing.nextDue = nextLedgerDueDate(lesson.date, 1);
    } else {
      const created: ErrorLedgerEntry = {
        concept: conceptName,
        category: normalizeLedgerCategory(issue.category),
        band: issue.band ?? lesson.cefrTarget,
        stage: 1,
        count: 1,
        lastSeen: lesson.date,
        nextDue: nextLedgerDueDate(lesson.date, 1),
      };
      ledgerByKey.set(key, created);
      ledgerOrder.push(key);
    }
  }

  // A prompt naming a target cannot demonstrate its use. Only a keyed
  // answer or positive feedback grounded in this response is eligible.
  const practicedCleanCandidates: string[] = [
    ...lesson.drills
      .filter((d) => d.correct && d.answer.trim() && d.expectedAnswers.length)
      .map((d) => cleanConceptName(d.concept)),
    ...feedback.issues
      .filter((i) => i.category === 'strength' && findIssueQuoteRange(lesson.response, i.exactQuote, i.occurrence))
      .map((i) => cleanConceptName(i.concept)),
  ];

  const advancedToday = new Set<string>();
  for (const rawConcept of practicedCleanCandidates) {
    const key = textIdentity(rawConcept);
    if (!key || errorKeysToday.has(key) || advancedToday.has(key)) continue;
    const existing = ledgerByKey.get(key);
    if (!existing || existing.nextDue > lesson.date || existing.lastSeen > lesson.date) continue;
    advancedToday.add(key);
    const nextStage = Math.min(SPACED_INTERVAL_DAYS.length, existing.stage + 1);
    existing.stage = nextStage;
    existing.lastSeen = lesson.date;
    existing.nextDue = nextLedgerDueDate(lesson.date, nextStage);
  }

  const nextLedger = linkLedgerToStudyNotes(
    ledgerOrder.flatMap((key) => {
      const item = ledgerByKey.get(key);
      return item ? [item] : [];
    }),
    studyNotes,
  );

  // Refresh Active Focus Targets from lowest-stage / highest-count ledger priorities.
  const sortedFocus = [...nextLedger].sort((a, b) => a.stage - b.stage || b.count - a.count);
  const activeFocusTargets =
    sortedFocus.length > 0
      ? sortedFocus.slice(0, 3).map((entry) =>
          entry.studyNotePath
            ? `Strengthen ${formatWikilink(entry.studyNotePath, entry.studyNoteTitle ?? entry.concept)} in ${entry.band} practice`
            : `Strengthen **${entry.concept}** (${entry.category} · ${entry.band})`,
        )
      : profile.activeFocusTargets;

  const nextBand = shiftCefrBand(overall.level, 1);
  const topGapNames = sortedFocus.slice(0, 3).map((e) => `**${e.concept}**`);
  const focusSummary =
    topGapNames.length > 0
      ? `Priority gaps: ${topGapNames.join(', ')}.`
      : `Consolidating **${overall.level} ${CEFR_BAND_NAMES[overall.level]}** toward **${nextBand} ${CEFR_BAND_NAMES[nextBand]}**.`;

  const lastPractice =
    !profile.lastPractice || lesson.date >= profile.lastPractice ? lesson.date : profile.lastPractice;

  return {
    ...profile,
    overall,
    grammar,
    vocabulary,
    reading,
    writing,
    speaking,
    lessonsCompleted: profile.lessonsCompleted + 1,
    lastPractice,
    focusSummary,
    activeFocusTargets,
    fourStrands,
    ledger: nextLedger,
  };
}
