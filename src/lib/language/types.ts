import type { Settings } from '../api';
import { folderProblem } from '../filePreferences';

export const TARGET_LANGUAGES = ['english'] as const;
export type TargetLanguageId = (typeof TARGET_LANGUAGES)[number];

export const TARGET_LANGUAGE_META: Readonly<
  Record<TargetLanguageId, { id: TargetLanguageId; code: string; name: string; defaultFolder: string }>
> = {
  english: {
    id: 'english',
    code: 'en',
    name: 'English',
    defaultFolder: 'English',
  },
};

export const PRACTICE_MODES = ['writing', 'grammar', 'vocabulary', 'speaking'] as const;
export type PracticeMode = (typeof PRACTICE_MODES)[number];

export const PRACTICE_MODE_LABELS: Readonly<Record<PracticeMode, string>> = {
  writing: 'Writing',
  grammar: 'Grammar',
  vocabulary: 'Vocabulary',
  speaking: 'Speaking',
};

export const CEFR_BANDS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrBand = (typeof CEFR_BANDS)[number];

export const CEFR_BAND_NAMES: Readonly<Record<CefrBand, string>> = {
  A1: 'Breakthrough',
  A2: 'Waystage',
  B1: 'Threshold',
  B2: 'Vantage',
  C1: 'Operational Proficiency',
  C2: 'Mastery',
};

export const NATION_STRANDS = [
  'meaning-focused-input',
  'meaning-focused-output',
  'language-focused-learning',
  'fluency',
] as const;
export type NationStrand = (typeof NATION_STRANDS)[number];

export const NATION_STRAND_LABELS: Readonly<Record<NationStrand, string>> = {
  'meaning-focused-input': 'Meaning-Focused Input',
  'meaning-focused-output': 'Meaning-Focused Output',
  'language-focused-learning': 'Language-Focused Learning',
  fluency: 'Fluency Development',
};

export const FEEDBACK_CATEGORIES = ['grammar', 'collocation', 'lexis', 'register', 'strength'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const LEDGER_CATEGORIES = ['Grammar', 'Collocation', 'Lexis', 'Register', 'Discourse'] as const;
export type LedgerCategory = (typeof LEDGER_CATEGORIES)[number];

export interface LanguageSettings {
  languages: Record<TargetLanguageId, boolean>;
  folders: Record<TargetLanguageId, string>;
  dailyGoalMinutes: number;
  dailyExercisesGoal: number;
  autoCheckOnFinish: boolean;
}

export const DEFAULT_LANGUAGE_SETTINGS: LanguageSettings = {
  languages: { english: true },
  folders: { english: 'English' },
  dailyGoalMinutes: 20,
  dailyExercisesGoal: 1,
  autoCheckOnFinish: true,
};

const FOLDER_ERROR = 'Choose a folder inside this vault, with no hidden folders or ../ segments.';

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function cleanLanguageFolder(folder: string): string {
  return folder.trim().replace(/^\/+|\/+$/g, '');
}

/**
 * Validates a vault-relative language folder path. Rejects empty paths, leading/trailing broken
 * segments, backslashes, hidden `.` directories, `..` traversal, and characters forbidden by Obsidian.
 */
export function languageFolderProblem(folder: string): string | undefined {
  const trimmed = folder.trim();
  if (!trimmed || trimmed.includes('\\')) return FOLDER_ERROR;
  const cleaned = cleanLanguageFolder(trimmed);
  if (!cleaned) return FOLDER_ERROR;
  return folderProblem(cleaned);
}

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
};

export function normalizeLanguageSettings(raw: unknown): LanguageSettings {
  const stored = asRecord(raw);
  const rawLanguages = asRecord(stored.languages);
  const rawFolders = asRecord(stored.folders);

  const rawEnglishFolder = typeof rawFolders.english === 'string' ? rawFolders.english : '';
  const englishFolder =
    rawEnglishFolder && !languageFolderProblem(rawEnglishFolder)
      ? cleanLanguageFolder(rawEnglishFolder)
      : DEFAULT_LANGUAGE_SETTINGS.folders.english;

  return {
    languages: {
      english:
        typeof rawLanguages.english === 'boolean'
          ? rawLanguages.english
          : DEFAULT_LANGUAGE_SETTINGS.languages.english,
    },
    folders: {
      english: englishFolder,
    },
    dailyGoalMinutes: clampInt(stored.dailyGoalMinutes, 5, 240, DEFAULT_LANGUAGE_SETTINGS.dailyGoalMinutes),
    dailyExercisesGoal: clampInt(stored.dailyExercisesGoal, 1, 20, DEFAULT_LANGUAGE_SETTINGS.dailyExercisesGoal),
    autoCheckOnFinish:
      typeof stored.autoCheckOnFinish === 'boolean'
        ? stored.autoCheckOnFinish
        : DEFAULT_LANGUAGE_SETTINGS.autoCheckOnFinish,
  };
}

export function savedLanguageSettings(settings: Settings, vaultRoot: string): LanguageSettings {
  const vault = asRecord(asRecord(settings.vaults)[vaultRoot]);
  return normalizeLanguageSettings(vault.language);
}

export function isCefrBand(value: unknown): value is CefrBand {
  return typeof value === 'string' && (CEFR_BANDS as readonly string[]).includes(value);
}

export function isPracticeMode(value: unknown): value is PracticeMode {
  return typeof value === 'string' && (PRACTICE_MODES as readonly string[]).includes(value);
}

export function isNationStrand(value: unknown): value is NationStrand {
  return typeof value === 'string' && (NATION_STRANDS as readonly string[]).includes(value);
}

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return typeof value === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(value);
}

export function cefrBandRank(band: CefrBand): number {
  return CEFR_BANDS.indexOf(band);
}

export function shiftCefrBand(band: CefrBand, delta: number): CefrBand {
  const next = Math.min(CEFR_BANDS.length - 1, Math.max(0, cefrBandRank(band) + delta));
  return CEFR_BANDS[next] ?? 'B1';
}

export function cefrBandFromIndex(index: number): CefrBand {
  const clamped = Math.min(100, Math.max(0, Math.round(index)));
  if (clamped < 28) return 'A1';
  if (clamped < 45) return 'A2';
  if (clamped < 61) return 'B1';
  if (clamped < 77) return 'B2';
  if (clamped < 90) return 'C1';
  return 'C2';
}

export function defaultIndexForBand(band: CefrBand): number {
  switch (band) {
    case 'A1':
      return 20;
    case 'A2':
      return 36;
    case 'B1':
      return 52;
    case 'B2':
      return 68;
    case 'C1':
      return 82;
    case 'C2':
      return 93;
  }
}

export function normalizeLedgerCategory(raw: string | undefined): LedgerCategory {
  const key = (raw ?? '').trim().toLowerCase();
  if (key === 'collocation' || key === 'collocations') return 'Collocation';
  if (key === 'lexis' || key === 'vocabulary' || key === 'lexical') return 'Lexis';
  if (key === 'register' || key === 'pragmatics' || key === 'style') return 'Register';
  if (key === 'discourse' || key === 'coherence' || key === 'cohesion') return 'Discourse';
  return 'Grammar';
}

export function feedbackCategoryFromLabel(raw: string | undefined): FeedbackCategory {
  const key = (raw ?? '').trim().toLowerCase();
  if (key === 'strength' || key === 'praise') return 'strength';
  if (key === 'collocation' || key === 'collocations') return 'collocation';
  if (key === 'lexis' || key === 'vocabulary' || key === 'lexical') return 'lexis';
  if (key === 'register' || key === 'pragmatics' || key === 'discourse' || key === 'style') return 'register';
  return 'grammar';
}

export interface SkillScore {
  level: CefrBand;
  /** Mastery index in 0..100 so intra-band progress (e.g. B2 62 -> B2 74) is visible. */
  index: number;
}

export interface ErrorLedgerEntry {
  concept: string;
  category: LedgerCategory;
  band: CefrBand;
  /** Expanding spaced-retrieval stage 1..5 (1d -> 3d -> 7d -> 14d -> 30d). */
  stage: number;
  count: number;
  /** YYYY-MM-DD */
  lastSeen: string;
  /** YYYY-MM-DD */
  nextDue: string;
  /** Verified vault path (without or with .md) only when an existing Study Note matches. */
  studyNotePath?: string;
  studyNoteTitle?: string;
}

export type FourStrandsCounts = Record<NationStrand, number>;

export interface LanguageProfile {
  language: string;
  languageName: string;
  overall: SkillScore;
  grammar: SkillScore;
  vocabulary: SkillScore;
  reading: SkillScore;
  writing: SkillScore;
  speaking: SkillScore;
  dailyGoalMinutes: number;
  lessonsCompleted: number;
  /** YYYY-MM-DD */
  lastPractice?: string;
  /** YYYY-MM-DD */
  assessedOn?: string;
  focusSummary?: string;
  activeFocusTargets: string[];
  fourStrands: FourStrandsCounts;
  ledger: ErrorLedgerEntry[];
  path?: string;
}

export type PlacementRoute = 'foundation' | 'independent' | 'proficient';
export type PlacementSkill = 'grammar' | 'vocabulary' | 'reading';

export interface PlacementItem {
  id: string;
  band: CefrBand;
  skill: PlacementSkill;
  stem: string;
  options: readonly [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  concept: string;
  category: LedgerCategory;
  constructDescription: string;
}

export interface PlacementWritingPrompt {
  tier: 1 | 2 | 3;
  bandRange: string;
  targetBands: readonly [CefrBand, CefrBand];
  minWords: number;
  maxWords: number;
  prompt: string;
}

export interface PlacementSkillBreakdown {
  skill: PlacementSkill;
  credited: number;
  max: number;
  level: CefrBand;
  index: number;
  missedItemIds: string[];
  missedConcepts: string[];
}

export interface PlacementResult {
  date: string;
  route: PlacementRoute;
  evaluation: 'deterministic' | 'ai-enhanced';
  objectiveScore: number;
  objectiveMax: number;
  overall: SkillScore;
  grammar: SkillScore;
  vocabulary: SkillScore;
  reading: SkillScore;
  writing: SkillScore;
  speaking: SkillScore;
  breakdown: Record<PlacementSkill, PlacementSkillBreakdown>;
  writingPrompt: PlacementWritingPrompt;
  writingResponse: string;
  writingFeedback?: LessonFeedback;
  summary: string;
  seededLedger: ErrorLedgerEntry[];
  profile: LanguageProfile;
}

export interface RubricScores {
  range: number;
  accuracy: number;
  coherence: number;
  register: number;
}

export interface FeedbackIssue {
  id?: string;
  category: FeedbackCategory;
  /** High-level grammatical, lexical, or stylistic concept (e.g. 'Present Perfect Continuous'). */
  concept: string;
  /** Optional fine-grained error tag from AI evaluation. */
  errorTag?: string;
  exactQuote: string;
  /** 1-based occurrence index of exactQuote inside ## Response. */
  occurrence: number;
  replacement?: string;
  explanation: string;
  /** Metalinguistic noticing prompt for Schmidt's two-step noticing flow. */
  noticingCue?: string;
  severity?: 'minor' | 'moderate' | 'major';
  band?: CefrBand;
  /** Populated ONLY when a matching note exists in `<folder>/Study Notes/`. */
  existingStudyNotePath?: string;
  existingStudyNoteTitle?: string;
  /** Populated when no matching Study Note exists yet, for conscious user-confirmed creation. */
  suggestedStudyNoteTitle?: string;
  /** [start, end] UTF-16 character offsets inside untouched ## Response prose when matched. */
  range?: [number, number];
}

export interface ContrastPair {
  incorrect: string;
  correct: string;
  note?: string;
}

export interface StudyNoteQuickRule {
  /** Short memorable formula, e.g. `MAKE + result` or `have/has been + verb-ing`. */
  pattern: string;
  /** Plain one-line explanation of when to use it. */
  meaning: string;
  /** Optional tiny italic example list, e.g. `mistake, decision, breakthrough`. */
  example?: string;
}

export interface StudyNoteQuickCheck {
  /** Sentence with `___` blank or short recall prompt. */
  question: string;
  /** 2–4 concise answer choices. */
  options: string[];
  /** 0-based index of the right choice. */
  correctIndex: number;
  /** One short plain-English takeaway shown after tapping. */
  why: string;
}

export interface StudyNoteWritingExample {
  original?: string;
  revised?: string;
}

export interface StudyNoteProposal {
  title: string;
  category: LedgerCategory;
  cefr: CefrBand;
  /** Ultra-short 1-line glanceable formula / mental anchor (e.g. `MAKE = result · DO = task`). */
  memoryHook?: string;
  corePrinciple: string;
  quickRules?: StudyNoteQuickRule[];
  learnerOriginal?: string;
  learnerRevised?: string;
  contrastPairs: ContrastPair[];
  watchOut?: string[];
  practiceCues: string[];
  quickChecks?: StudyNoteQuickCheck[];
  aliases?: string[];
  sourceLessonPath?: string;
}

export interface StudyNoteDocument extends StudyNoteSummary {
  memoryHook?: string;
  quickRules: StudyNoteQuickRule[];
  contrastPairs: ContrastPair[];
  watchOut: string[];
  writingExamples: StudyNoteWritingExample[];
  practiceCues: string[];
  quickChecks: StudyNoteQuickCheck[];
  /** Any additional custom H2 sections authored by the user in Obsidian, preserved verbatim. */
  extraMarkdown?: string;
}

export interface LearnerMistakeExample {
  original: string;
  replacement?: string;
  explanation?: string;
  date: string;
  lessonPath: string;
  lessonTitle: string;
}

export interface LearnerMistakeSummary {
  key: string;
  concept: string;
  category: LedgerCategory;
  band: CefrBand;
  count: number;
  stage: number;
  lastSeen: string;
  nextDue?: string;
  isDue: boolean;
  /** One-line plain-English takeaway (preferring real issue explanation or curated rule hook). */
  summary: string;
  memoryHook?: string;
  examples: LearnerMistakeExample[];
  existingStudyNotePath?: string;
  existingStudyNoteTitle?: string;
  suggestedStudyNoteTitle: string;
}

export interface LessonFeedback {
  evaluationLabel?: string;
  cefrEstimate: CefrBand;
  score: number;
  rubric: RubricScores;
  summary: string;
  issues: FeedbackIssue[];
  strengths?: string[];
  reformulation?: string;
  studyNoteProposals: StudyNoteProposal[];
  nextFocus?: string[];
  source?: 'deterministic' | 'ai';
}

export type DrillItemKind =
  | 'transformation'
  | 'error-repair'
  | 'collocation'
  | 'register-shift'
  | 'cloze';

export type DrillInteraction = 'choice' | 'tiles' | 'text';

export interface DrillItem {
  id: string;
  index: number;
  kind?: DrillItemKind;
  /** Interactive mode for Duolingo-style practice (`choice` by default when `options` are present). */
  interaction?: DrillInteraction;
  concept: string;
  band: CefrBand;
  instruction: string;
  prompt: string;
  /** Sentence containing `___` where the picked option slots in visually. */
  blankSentence?: string;
  /** 2–4 tap-to-pick choices (Duolingo multiple choice / fill-in-the-blank). */
  options?: string[];
  /** Word/phrase tiles for tap-to-build exercises. */
  chunks?: string[];
  /** @deprecated Legacy hint from older Markdown notes; intentionally not shown as a spoiler pill. */
  targetHint?: string;
  expectedAnswers: string[];
  explanation: string;
  answer: string;
  correct?: boolean;
  feedback?: string;
}

export interface PushedOutputTarget {
  label: string;
  met: boolean;
  concept?: string;
  studyNotePath?: string;
}

export type LanguageLessonStatus = 'draft' | 'completed' | 'reviewed';

export interface LanguageLesson {
  path: string;
  language: string;
  mode: PracticeMode;
  strand: NationStrand;
  topic: string;
  title: string;
  cefrTarget: CefrBand;
  status: LanguageLessonStatus;
  date: string;
  dailyNoteLink?: string;
  wordCount: number;
  score?: number;
  errorsFound?: number;
  durationSeconds?: number;
  targetConcepts: string[];
  prompt: string;
  talkingPoints?: string[];
  pushedOutputTargets: PushedOutputTarget[];
  /** Untouched learner prose (writing) or verbatim transcript (speaking). */
  response: string;
  selfNoticing?: string;
  drills: DrillItem[];
  feedback?: LessonFeedback;
}

export interface StudyNoteSummary {
  path: string;
  title: string;
  concept: string;
  category: LedgerCategory;
  cefr: CefrBand;
  created?: string;
  lastReviewed?: string;
  aliases: string[];
  sourceLessons: string[];
  corePrinciple?: string;
  examplesCount: number;
}

export interface LanguageAssessmentSummary {
  path: string;
  kind: 'placement' | 'check-in';
  date: string;
  evaluation: 'deterministic' | 'ai-enhanced';
  overall: SkillScore;
  objectiveScore: number;
  objectiveMax: number;
  grammarLevel: CefrBand;
  vocabularyLevel: CefrBand;
  readingLevel: CefrBand;
  writingLevel: CefrBand;
  route?: PlacementRoute;
  summary?: string;
  writingPromptTitle?: string;
  writingPrompt?: string;
  response?: string;
  feedback?: LessonFeedback;
}

export interface CurriculumOption {
  mode: PracticeMode;
  strand: NationStrand;
  title: string;
  topic: string;
  rationale: string;
  cefrTarget: CefrBand;
  targetConcepts: string[];
  linkedStudyNotes: StudyNoteSummary[];
  pushedOutputTargets: PushedOutputTarget[];
  estimatedMinutes: number;
}

export interface DailyCurriculumPlan {
  date: string;
  overall: SkillScore;
  strandCounts14d: FourStrandsCounts;
  underRepresentedStrand: NationStrand;
  dueEntries: ErrorLedgerEntry[];
  dueStudyNotes: StudyNoteSummary[];
  completedToday: LanguageLesson[];
  minutesCompletedToday: number;
  recommended: CurriculumOption;
  modeOptions: Record<PracticeMode, CurriculumOption>;
}

export interface LanguageVaultScan {
  folder: string;
  profile?: LanguageProfile;
  lessons: LanguageLesson[];
  studyNotes: StudyNoteSummary[];
  assessments: LanguageAssessmentSummary[];
  hasPlacement: boolean;
}

export type LanguageCommandIntent =
  | {
      kind: 'curriculum';
      command: 'language' | 'english';
      language: TargetLanguageId;
    }
  | {
      kind: 'placement';
      command: 'language' | 'english';
      language: TargetLanguageId;
    }
  | {
      kind: 'check';
      command: 'language' | 'english';
      language: TargetLanguageId;
      target?: string;
    }
  | {
      kind: 'exercise';
      command: 'language' | 'english';
      language: TargetLanguageId;
      mode: PracticeMode;
      topic: string;
      rawRequest: string;
    };
