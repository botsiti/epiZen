import type { VaultFile } from '../api';
import { addDays, formatDate, parseDate } from '../dates';
import { textIdentity } from '../text';
import {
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
): LanguageVaultScan {
  const root = cleanLanguageFolder(folder) || 'English';
  const layout = languagePaths(root);
  const rootLower = `${root.toLowerCase()}/`;
  const lessonsPrefix = `${layout.lessonsDir.toLowerCase()}/`;
  const studyNotesPrefix = `${layout.studyNotesDir.toLowerCase()}/`;
  const assessmentsPrefix = `${layout.assessmentsDir.toLowerCase()}/`;
  const profileLower = layout.profile.toLowerCase();

  const allPaths: string[] = [];
  for (const item of paths) {
    if (typeof item === 'string') {
      if (/\.md$/i.test(item)) allPaths.push(item);
    } else if ((!item.kind || item.kind === 'note') && /\.md$/i.test(item.path)) {
      allPaths.push(item.path);
    }
  }

  // 1. Parse Study Notes first so lessons, assessments, and profile links validate against live notes.
  const studyNotes: StudyNoteSummary[] = [];
  for (const path of allPaths) {
    if (!path.toLowerCase().startsWith(studyNotesPrefix)) continue;
    const text = texts.get(path);
    if (text === undefined) continue;
    const parsed = parseStudyNote(text, path);
    if (parsed) studyNotes.push(parsed);
  }
  studyNotes.sort((a, b) => a.title.localeCompare(b.title));

  // 2. Parse Profile.md.
  let profile: LanguageProfile | undefined;
  const profilePath = allPaths.find((p) => p.toLowerCase() === profileLower);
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
  for (const path of allPaths) {
    const lower = path.toLowerCase();
    if (!lower.startsWith(lessonsPrefix) && !lower.startsWith(rootLower)) continue;
    if (!lower.startsWith(lessonsPrefix)) continue;
    const text = texts.get(path);
    if (text === undefined) continue;
    const parsed = parseLesson(text, path);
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
  for (const path of allPaths) {
    if (!path.toLowerCase().startsWith(assessmentsPrefix)) continue;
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

function estimateLessonMinutes(lesson: LanguageLesson): number {
  if (lesson.durationSeconds !== undefined && lesson.durationSeconds > 0) {
    return Math.max(2, Math.round(lesson.durationSeconds / 60));
  }
  if (lesson.mode === 'grammar' || lesson.mode === 'vocabulary') {
    return Math.max(5, lesson.drills.length * 2);
  }
  return Math.max(6, Math.round(Math.max(60, lesson.wordCount) / 14));
}

const DEFAULT_WRITING_TOPICS: Readonly<Record<CefrBand, readonly string[]>> = {
  A1: ['My Morning Routine', 'A Favorite Place in My City', 'Weekend Plans with Friends'],
  A2: ['Learning a New Skill', 'Working or Studying from Home', 'A Memorable Short Trip'],
  B1: ['Digital Focus vs Distraction', 'Remote Collaboration Habits', 'How Books and Media Shape Taste'],
  B2: ['Deep Work in an Always-On Culture', 'Automation and Creative Craft', 'Designing Sustainable Cities'],
  C1: ['Human Judgment in the Age of AI', 'Institutional Trust and Open Science', 'The Economics of Attention'],
  C2: ['Epistemic Humility in Complex Systems', 'Aesthetic Taste vs Algorithmic Optimization', 'Regulatory Trade-offs in Frontier Tech'],
};

const DEFAULT_SPEAKING_TOPICS: Readonly<Record<CefrBand, readonly string[]>> = {
  A1: ['Introducing My Work and Daily Schedule', 'My Favorite Café or Park'],
  A2: ['A Useful Habit I Built Recently', 'How I Organize My Week'],
  B1: ['Balancing Deep Focus and Instant Messaging', 'A Project That Taught Me Something Unexpected'],
  B2: ['Remote Work Trade-offs for Creative Teams', 'Why Calm Software Matters'],
  C1: ['Defending Nuanced Trade-offs Under Uncertainty', 'How AI Tools Change Professional Standards'],
  C2: ['Rhetorical Framing in High-Stakes Decisions', 'Long-Term Cultural Effects of Synthetic Media'],
};

function selectFreshTopic(
  candidates: readonly string[],
  recentLessons: readonly LanguageLesson[],
  fallback: string,
): string {
  const recentSet = new Set(recentLessons.slice(0, 8).map((l) => textIdentity(l.topic)));
  return candidates.find((topic) => !recentSet.has(textIdentity(topic))) ?? candidates[0] ?? fallback;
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
  const minutesCompletedToday = completedToday.reduce((sum, l) => sum + estimateLessonMinutes(l), 0);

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
    title: `Grammar Lab: ${grammarTopic}`,
    topic: grammarTopic,
    rationale:
      dueGrammar.length > 0
        ? `Spaced retrieval due for ${dueGrammar[0]!.concept} (Stage ${dueGrammar[0]!.stage}).`
        : `5 contextualized ${profile.grammar.level} sentence transformations and error repairs.`,
    cefrTarget: profile.grammar.level,
    targetConcepts: grammarConcepts.length > 0 ? grammarConcepts : [grammarTopic],
    linkedStudyNotes: linkedFor(grammarConcepts),
    pushedOutputTargets: [],
    estimatedMinutes: 8,
  };

  const vocabConcepts = (dueLexis.length > 0 ? dueLexis : linkedLedger.filter((e) => e.category !== 'Grammar'))
    .slice(0, 2)
    .map((e) => e.concept);
  const vocabularyOption: CurriculumOption = {
    mode: 'vocabulary',
    strand: 'language-focused-learning',
    title: `Vocabulary & Nuance: ${vocabTopic}`,
    topic: vocabTopic,
    rationale:
      dueLexis.length > 0
        ? `Targets due ${dueLexis[0]!.category.toLowerCase()} pattern: ${dueLexis[0]!.concept}.`
        : `5 contextualized collocation and register calibration exercises at ${profile.vocabulary.level}.`,
    cefrTarget: profile.vocabulary.level,
    targetConcepts: vocabConcepts.length > 0 ? vocabConcepts : [vocabTopic],
    linkedStudyNotes: linkedFor(vocabConcepts),
    pushedOutputTargets: [],
    estimatedMinutes: 8,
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
  concept: string;
  band: CefrBand;
  instruction: string;
  prompt: string;
  targetHint?: string;
  expectedAnswers: readonly string[];
  explanation: string;
}

const GRAMMAR_DRILL_BANK: readonly DrillSeed[] = [
  {
    id: 'g-a1-aux',
    mode: 'grammar',
    kind: 'error-repair',
    concept: 'Present Simple Auxiliaries',
    band: 'A1',
    instruction: 'Repair the question so the present simple auxiliary agrees with the subject:',
    prompt: 'Where do your sister work on Saturdays?',
    targetHint: 'does',
    expectedAnswers: ['Where does your sister work on Saturdays?'],
    explanation: 'Third-person singular questions in the present simple require does + base verb.',
  },
  {
    id: 'g-a1-neg',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Present Simple Auxiliaries',
    band: 'A1',
    instruction: 'Rewrite as a negative sentence in the present simple:',
    prompt: 'Marco drinks coffee late in the evening.',
    targetHint: 'does not / doesn’t',
    expectedAnswers: [
      'Marco does not drink coffee late in the evening.',
      "Marco doesn't drink coffee late in the evening.",
    ],
    explanation: 'After does not / doesn’t, the main verb returns to its base form (drink, not drinks).',
  },
  {
    id: 'g-a2-past',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Past Continuous vs Simple Past',
    band: 'A2',
    instruction: 'Combine into one sentence using past continuous for the background action:',
    prompt: 'I walked through the park. Suddenly, my phone rang.',
    targetHint: 'was walking ... when',
    expectedAnswers: [
      'I was walking through the park when my phone suddenly rang.',
      'I was walking through the park when suddenly my phone rang.',
      'While I was walking through the park, my phone suddenly rang.',
      'While I was walking through the park, my phone rang.',
      'I was walking through the park when my phone rang.',
    ],
    explanation: 'Use was/were + verb-ing for the longer background activity interrupted by a simple past event.',
  },
  {
    id: 'g-a2-comp',
    mode: 'grammar',
    kind: 'error-repair',
    concept: 'Comparative Structures',
    band: 'A2',
    instruction: 'Correct the comparative adjective form in this sentence:',
    prompt: 'Taking the morning train is more faster than driving across town.',
    targetHint: 'faster',
    expectedAnswers: ['Taking the morning train is faster than driving across town.'],
    explanation: 'One-syllable adjectives form comparatives with -er (faster), never more + -er.',
  },
  {
    id: 'g-b1-pp-dur',
    mode: 'grammar',
    kind: 'error-repair',
    concept: 'Present Perfect Duration',
    band: 'B1',
    instruction: 'Fix the tense to express an action continuing from 2022 into the present:',
    prompt: 'Elena lives in Porto since 2022 and runs a small design studio.',
    targetHint: 'has lived / has been living',
    expectedAnswers: [
      'Elena has lived in Porto since 2022 and runs a small design studio.',
      'Elena has been living in Porto since 2022 and runs a small design studio.',
    ],
    explanation: 'English uses the present perfect (has lived / has been living) rather than present simple with since + start point.',
  },
  {
    id: 'g-b1-concession',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Concessive Clauses',
    band: 'B1',
    instruction: 'Rewrite as a single sentence beginning with Although (remove but):',
    prompt: 'The prototype was simple, but it solved the customer’s main problem.',
    targetHint: 'Although ...',
    expectedAnswers: [
      "Although the prototype was simple, it solved the customer's main problem.",
    ],
    explanation: 'Although introduces the concession clause; never pair although and but in the same sentence.',
  },
  {
    id: 'g-b2-ppc',
    mode: 'grammar',
    kind: 'error-repair',
    concept: 'Present Perfect Continuous',
    band: 'B2',
    instruction: 'Repair the verb phrase so the researchers are actively performing the ongoing action:',
    prompt: 'Researchers have been studied the effects of sleep on memory for over a decade.',
    targetHint: 'have been studying',
    expectedAnswers: [
      'Researchers have been studying the effects of sleep on memory for over a decade.',
    ],
    explanation: 'Have been + verb-ing expresses ongoing active work; been + past participle is passive.',
  },
  {
    id: 'g-b2-cond3',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Counterfactual Conditionals',
    band: 'B2',
    instruction: 'Rewrite as a counterfactual third conditional (`If the team had ...`):',
    prompt: 'The team did not test the backup server, so the migration failed.',
    targetHint: 'If the team had tested ...',
    expectedAnswers: [
      'If the team had tested the backup server, the migration would not have failed.',
      "If the team had tested the backup server, the migration wouldn't have failed.",
    ],
    explanation: 'Third conditionals pair If + past perfect (had tested) with would (not) have + past participle.',
  },
  {
    id: 'g-b2-pastperf',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Past Perfect Sequencing',
    band: 'B2',
    instruction: 'Rewrite using By the time + past simple and past perfect to clarify sequence:',
    prompt: 'First the keynote ended. Then we arrived at the auditorium.',
    targetHint: 'By the time we arrived ...',
    expectedAnswers: [
      'By the time we arrived at the auditorium, the keynote had ended.',
      'By the time we arrived at the auditorium, the keynote had already ended.',
    ],
    explanation: 'Past perfect (had ended) marks the earlier of two completed past events.',
  },
  {
    id: 'g-c1-inv',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Negative Inversion',
    band: 'C1',
    instruction: 'Rewrite for formal emphasis beginning with Seldom:',
    prompt: 'One seldom encounters such a transparent breakdown of long-term operating costs.',
    targetHint: 'Seldom does one ...',
    expectedAnswers: [
      'Seldom does one encounter such a transparent breakdown of long-term operating costs.',
    ],
    explanation: 'Fronting a negative or restrictive adverbial (Seldom, Rarely, Not only) triggers subject–auxiliary inversion.',
  },
  {
    id: 'g-c1-participle',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Participle Clauses',
    band: 'C1',
    instruction: 'Condense the opening clause using a perfect participle (`Having + past participle`):',
    prompt: 'After the board had reviewed three independent audits, it approved the restructuring plan.',
    targetHint: 'Having reviewed ...',
    expectedAnswers: [
      'Having reviewed three independent audits, the board approved the restructuring plan.',
    ],
    explanation: 'Having + past participle concisely expresses a completed prior action sharing the main clause subject.',
  },
  {
    id: 'g-c2-subj',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Subjunctive & Formal Conditionals',
    band: 'C2',
    instruction: 'Rewrite using formal inverted subjunctive (`Were ... to ...`):',
    prompt: 'If the central bank tightened liquidity requirements next quarter, smaller funds would consolidate.',
    targetHint: 'Were the central bank to ...',
    expectedAnswers: [
      'Were the central bank to tighten liquidity requirements next quarter, smaller funds would consolidate.',
    ],
    explanation: 'Were + subject + to-infinitive frames a hypothetical future condition with formal tentativeness.',
  },
  {
    id: 'g-c2-cleft',
    mode: 'grammar',
    kind: 'transformation',
    concept: 'Discourse Clefting & Focus',
    band: 'C2',
    instruction: 'Reframe as a formal wh-cleft beginning with What undermined the rollout was not ...:',
    prompt: 'Ambiguous governance, rather than technical latency, undermined the rollout.',
    targetHint: 'What undermined the rollout was not ... but ...',
    expectedAnswers: [
      'What undermined the rollout was not technical latency, but ambiguous governance.',
      'What undermined the rollout was not technical latency but ambiguous governance.',
    ],
    explanation: 'Contrastive wh-clefts sharpen analytical focus by delaying the decisive cause to clause-final position.',
  },
];

const VOCABULARY_DRILL_BANK: readonly DrillSeed[] = [
  {
    id: 'v-a1-routine',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Everyday Verb Phrases',
    band: 'A1',
    instruction: 'Replace the wrong verb so the daily routine phrase sounds natural:',
    prompt: 'I usually do breakfast at 7:30 before walking to the bus stop.',
    targetHint: 'have',
    expectedAnswers: ['I usually have breakfast at 7:30 before walking to the bus stop.'],
    explanation: 'Meals collocate with have (have breakfast / lunch / dinner), never do.',
  },
  {
    id: 'v-a2-travel',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Transport & Travel Collocations',
    band: 'A2',
    instruction: 'Repair the transport verb collocation in this sentence:',
    prompt: 'It started raining heavily, so we made a taxi back to the hotel.',
    targetHint: 'took',
    expectedAnswers: ['It started raining heavily, so we took a taxi back to the hotel.'],
    explanation: 'Modes of transport collocate with take (take a taxi / train / bus).',
  },
  {
    id: 'v-b1-makedo-1',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Make vs Do Collocations',
    band: 'B1',
    instruction: 'Correct the verb collocation with mistakes:',
    prompt: 'Checking the data twice helped us avoid doing careless mistakes.',
    targetHint: 'making',
    expectedAnswers: ['Checking the data twice helped us avoid making careless mistakes.'],
    explanation: 'Use make with mistakes, decisions, plans, and progress; use do with tasks, work, and research.',
  },
  {
    id: 'v-b1-prep',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Verb Preposition Collocations',
    band: 'B1',
    instruction: 'Fix the preposition following depend:',
    prompt: 'Our delivery timeline depends of how quickly the supplier ships the sensors.',
    targetHint: 'depends on',
    expectedAnswers: ['Our delivery timeline depends on how quickly the supplier ships the sensors.'],
    explanation: 'Verbs of reliance (depend, rely, count) take the preposition on, never of.',
  },
  {
    id: 'v-b2-makedo-2',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Make vs Do Collocations',
    band: 'B2',
    instruction: 'Repair the verb collocating with breakthrough:',
    prompt: 'After months of testing, the battery lab finally did a major breakthrough.',
    targetHint: 'made / achieved',
    expectedAnswers: [
      'After months of testing, the battery lab finally made a major breakthrough.',
      'After months of testing, the battery lab finally achieved a major breakthrough.',
    ],
    explanation: 'Breakthrough collocates with make or achieve, never do.',
  },
  {
    id: 'v-b2-nounprep',
    mode: 'vocabulary',
    kind: 'collocation',
    concept: 'Noun Preposition Collocations',
    band: 'B2',
    instruction: 'Correct the preposition after impact and rewrite cleanly:',
    prompt: 'Remote work has had a lasting impact to urban commercial real estate.',
    targetHint: 'impact on',
    expectedAnswers: ['Remote work has had a lasting impact on urban commercial real estate.'],
    explanation: 'Nouns of influence (impact, effect, influence) take on rather than to.',
  },
  {
    id: 'v-b2-register',
    mode: 'vocabulary',
    kind: 'register-shift',
    concept: 'Formal & Professional Register',
    band: 'B2',
    instruction: 'Rewrite in concise professional register using affected instead of messed up:',
    prompt: 'Supply delays messed up the Q3 release schedule.',
    targetHint: 'Supply delays affected ...',
    expectedAnswers: [
      'Supply delays affected the Q3 release schedule.',
      'Supply delays disrupted the Q3 release schedule.',
    ],
    explanation: 'Formal reports prefer precise single-word verbs (affected, disrupted) over casual phrasal verbs (messed up).',
  },
  {
    id: 'v-c1-hedging',
    mode: 'vocabulary',
    kind: 'cloze',
    concept: 'Academic Hedging & Precision Verbs',
    band: 'C1',
    instruction: 'Complete and write the full sentence using the precise verb meaning "reduce the severity of":',
    prompt: 'New coastal wetlands were restored to ___ the impact of seasonal storm surges.',
    targetHint: 'mitigate',
    expectedAnswers: [
      'New coastal wetlands were restored to mitigate the impact of seasonal storm surges.',
      'New coastal wetlands were restored to alleviate the impact of seasonal storm surges.',
    ],
    explanation: 'Mitigate collocates naturally with impact, risk, and harm in analytical and policy prose.',
  },
  {
    id: 'v-c1-critique',
    mode: 'vocabulary',
    kind: 'register-shift',
    concept: 'Pragmatic Hedging & Critique',
    band: 'C1',
    instruction: 'Replace "doesn’t say anything about" with the concise C1 adjective phrase "remains silent on":',
    prompt: 'The white paper is ambitious, yet it doesn’t say anything about long-term maintenance costs.',
    targetHint: 'remains silent on',
    expectedAnswers: [
      'The white paper is ambitious, yet it remains silent on long-term maintenance costs.',
    ],
    explanation: 'Remains (conspicuously) silent on delivers measured, objective critique in formal evaluation.',
  },
  {
    id: 'v-c2-nuance',
    mode: 'vocabulary',
    kind: 'cloze',
    concept: 'C2 Lexical Nuance',
    band: 'C2',
    instruction: 'Write the full sentence using the C2 verb meaning "disguise or contradict an underlying reality":',
    prompt: 'Her calm, measured delivery ___ the urgency of the liquidity crisis behind closed doors.',
    targetHint: 'belied',
    expectedAnswers: [
      'Her calm, measured delivery belied the urgency of the liquidity crisis behind closed doors.',
    ],
    explanation: 'Belie means to give a false impression of or mask an underlying truth (distinct from betray, which reveals it).',
  },
  {
    id: 'v-c2-obviate',
    mode: 'vocabulary',
    kind: 'register-shift',
    concept: 'C2 Lexical Nuance',
    band: 'C2',
    instruction: 'Rewrite concisely using obviated ("removed the need for"):',
    prompt: 'End-to-end cryptographic verification made manual reconciliation checks unnecessary.',
    targetHint: 'obviated the need for / obviated manual ...',
    expectedAnswers: [
      'End-to-end cryptographic verification obviated manual reconciliation checks.',
      'End-to-end cryptographic verification obviated the need for manual reconciliation checks.',
    ],
    explanation: 'Obviate concisely expresses anticipating and eliminating a procedural need or difficulty.',
  },
];

function selectFiveDrills(
  mode: 'grammar' | 'vocabulary',
  targetBand: CefrBand,
  focusConcepts: readonly string[],
  customTopic?: string,
): DrillItem[] {
  const bank = mode === 'grammar' ? GRAMMAR_DRILL_BANK : VOCABULARY_DRILL_BANK;
  const targetRank = cefrBandRank(targetBand);
  const conceptKeys = focusConcepts.map((c) => textIdentity(c)).filter(Boolean);
  const topicKey = customTopic ? textIdentity(customTopic) : '';

  const scored = bank.map((seed) => {
    const dist = Math.abs(cefrBandRank(seed.band) - targetRank);
    const seedConceptKey = textIdentity(seed.concept);
    const matchesFocus = conceptKeys.some((k) => seedConceptKey.includes(k) || k.includes(seedConceptKey));
    const matchesTopic =
      topicKey.length >= 3 &&
      (seedConceptKey.includes(topicKey) ||
        topicKey.includes(seedConceptKey) ||
        textIdentity(seed.instruction).includes(topicKey));
    const priority = (matchesTopic ? 100 : 0) + (matchesFocus ? 50 : 0) - dist * 10;
    return { seed, priority };
  });

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, 5).map(({ seed }, idx) => ({
    id: seed.id,
    index: idx + 1,
    kind: seed.kind,
    concept: seed.concept,
    band: seed.band,
    instruction: seed.instruction,
    prompt: seed.prompt,
    ...(seed.targetHint ? { targetHint: seed.targetHint } : {}),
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
    return `Examine how **${topic}** shapes everyday work, habits, or society over the next few years. Weigh at least one benefit against one trade-off and defend your own view with a concrete example. *(Target: ${min}–${max} words · Register: ${register})*`;
  }
  return `Critically evaluate competing perspectives on **${topic}**. Synthesize structural benefits, second-order risks, and boundary conditions before defending a qualified thesis. *(Target: ${min}–${max} words · Register: ${register})*`;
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
    const drills = selectFiveDrills(options.mode, skillBand, rawFocusConcepts, options.topic);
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
          ? `Complete the 5 contextualized ${skillBand} grammar transformations and repairs below. Write full sentences so structure and meaning stay connected.`
          : `Complete the 5 contextualized ${skillBand} collocation and register exercises below. Write full natural sentences.`,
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
    const answered = drill.answer.trim().length > 0;
    const isCorrect =
      drill.expectedAnswers.length > 0
        ? isDrillAnswerCorrect(drill.answer, drill.expectedAnswers)
        : answered && countWords(drill.answer) >= 4;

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
      noticingCue: drill.targetHint
        ? `Notice how "${drill.targetHint}" restructures the clause.`
        : 'Compare your verb/collocation choice with the target frame.',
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

  const total = Math.max(1, gradedDrills.length);
  const accuracy = Math.round((correctCount / total) * 100);
  const score = Math.round(Math.min(98, Math.max(20, accuracy * 0.85 + 12)));
  const resolvedIssues = resolveIssueRanges('', rawIssues, studyNotes);

  const feedback: LessonFeedback = {
    evaluationLabel: lesson.cefrTarget,
    cefrEstimate: score >= 80 ? lesson.cefrTarget : shiftCefrBand(lesson.cefrTarget, -1),
    score,
    rubric: {
      range: Math.min(96, Math.max(30, score)),
      accuracy,
      coherence: Math.min(96, Math.max(40, score)),
      register: Math.min(96, Math.max(35, score)),
    },
    summary: `Completed ${correctCount} of ${total} contextualized ${lesson.mode} items accurately (${accuracy}%).`,
    issues: resolvedIssues,
    studyNoteProposals: [...proposalsMap.values()],
    source: 'deterministic',
  };

  const gradedLesson: LanguageLesson = {
    ...lesson,
    status: 'reviewed',
    score,
    errorsFound: gradedDrills.length - correctCount,
    drills: gradedDrills,
    feedback,
  };

  return { lesson: gradedLesson, feedback };
}

/**
 * Deterministic offline grader for Grammar/Vocabulary micro-sets and heuristic + noticing-checklist
 * evaluator for Writing/Speaking submissions when Spike AI is unconnected.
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
      ? 'Draft saved offline. Add your response and run Finish & Check whenever you are ready.'
      : errorIssues.length > 0
        ? `Saved offline (${words} words) with deterministic pattern check: ${errorIssues.length} high-confidence pattern${errorIssues.length === 1 ? '' : 's'} flagged. Connect Spike AI in Settings anytime for deep inline discourse review.`
        : `Saved offline (${words} words). Length and baseline structure look clean for ${lesson.cefrTarget}; connect Spike AI in Settings anytime for deep inline error & collocation review.`;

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
  const grammar =
    lesson.mode === 'grammar'
      ? smoothSkillUpdate(profile.grammar, feedback.rubric.accuracy || feedback.score, 0.26)
      : lesson.mode === 'writing'
        ? smoothSkillUpdate(profile.grammar, feedback.rubric.accuracy || feedback.score, 0.12)
        : profile.grammar;

  const vocabulary =
    lesson.mode === 'vocabulary'
      ? smoothSkillUpdate(profile.vocabulary, feedback.rubric.range || feedback.score, 0.26)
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
  const overall: SkillScore = {
    level: cefrBandFromIndex(overallIndex),
    index: overallIndex,
  };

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

  // Advance stage for targeted or praised concepts that were deployed cleanly without error recurrence!
  const practicedCleanCandidates: string[] = [
    ...lesson.targetConcepts.map(cleanConceptName),
    ...lesson.pushedOutputTargets
      .filter((t) => t.met && t.concept)
      .map((t) => cleanConceptName(t.concept!)),
    ...lesson.drills.filter((d) => d.correct === true).map((d) => cleanConceptName(d.concept)),
    ...feedback.issues
      .filter((i) => i.category === 'strength')
      .map((i) => cleanConceptName(i.concept)),
  ];

  const advancedToday = new Set<string>();
  for (const rawConcept of practicedCleanCandidates) {
    const key = textIdentity(rawConcept);
    if (!key || errorKeysToday.has(key) || advancedToday.has(key)) continue;
    const existing = ledgerByKey.get(key);
    if (!existing) continue;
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
