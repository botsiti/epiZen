import { parse } from 'yaml';
import { dailySections } from '../dailySections';
import { parseNote, type Properties } from '../frontmatter';
import { findWikilinks, noteTitle } from '../links';
import { lineEnding, textIdentity } from '../text';
import { countWords } from './placement';
import {
  CEFR_BAND_NAMES,
  cefrBandFromIndex,
  cleanLanguageFolder,
  defaultIndexForBand,
  feedbackCategoryFromLabel,
  isCefrBand,
  isNationStrand,
  isPracticeMode,
  NATION_STRAND_LABELS,
  NATION_STRANDS,
  normalizeLedgerCategory,
  PRACTICE_MODE_LABELS,
  shiftCefrBand,
  type CefrBand,
  type ContrastPair,
  type DrillInteraction,
  type DrillItem,
  type ErrorLedgerEntry,
  type FeedbackCategory,
  type FeedbackIssue,
  type FourStrandsCounts,
  type LanguageAssessmentSummary,
  type LanguageLesson,
  type LanguageLessonStatus,
  type LanguageProfile,
  type LedgerCategory,
  type LessonFeedback,
  type NationStrand,
  type PlacementResult,
  type PlacementRoute,
  type PracticeMode,
  type PushedOutputTarget,
  type RubricScores,
  type SkillScore,
  type StudyNoteDocument,
  type StudyNoteProposal,
  type StudyNoteQuickCheck,
  type StudyNoteQuickRule,
  type StudyNoteSummary,
  type StudyNoteWritingExample,
} from './types';

const FORBIDDEN_FILENAME_CHARS = /[\\/:*?"<>|#^[\]]+/g;

function stripControlChars(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? ' ' : ch;
  }
  return out;
}

/**
 * Produces a safe, NFC-normalized Obsidian note base name (without `.md`), stripping path
 * separators, traversal dots, leading dots, and characters forbidden in note names or wikilinks.
 * Preserves Cyrillic and all Unicode letters/digits.
 */
export function sanitizeLanguageFileName(raw: string): string {
  const cleaned = stripControlChars(raw.normalize('NFC'))
    .replace(FORBIDDEN_FILENAME_CHARS, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[\s.]+$/, '')
    .trim();

  if (!cleaned) return 'Untitled';
  if (cleaned.length <= 110) return cleaned;
  const sliced = cleaned.slice(0, 110).replace(/[\s.]+$/, '').trim();
  return sliced || 'Untitled';
}

export interface LanguageVaultPaths {
  root: string;
  profile: string;
  curriculumGuide: string;
  assessmentsDir: string;
  lessonsDir: string;
  studyNotesDir: string;
  placement: (date: string) => string;
  assessment: (date: string, kind?: 'placement' | 'check-in') => string;
  lesson: (date: string, mode: PracticeMode, topic: string) => string;
  studyNote: (concept: string) => string;
}

export function languagePaths(folder = 'English'): LanguageVaultPaths {
  const root = cleanLanguageFolder(folder) || 'English';
  return {
    root,
    profile: `${root}/Profile.md`,
    curriculumGuide: `${root}/Curriculum Guide.md`,
    assessmentsDir: `${root}/Assessments`,
    lessonsDir: `${root}/Lessons`,
    studyNotesDir: `${root}/Study Notes`,
    placement: (date: string) => `${root}/Assessments/${sanitizeLanguageFileName(date)} Placement.md`,
    assessment: (date: string, kind: 'placement' | 'check-in' = 'placement') =>
      `${root}/Assessments/${sanitizeLanguageFileName(date)} ${kind === 'placement' ? 'Placement' : 'Check-in'}.md`,
    lesson: (date: string, mode: PracticeMode, topic: string) =>
      `${root}/Lessons/${sanitizeLanguageFileName(date)} ${PRACTICE_MODE_LABELS[mode]} - ${sanitizeLanguageFileName(topic)}.md`,
    studyNote: (concept: string) => `${root}/Study Notes/${sanitizeLanguageFileName(concept)}.md`,
  };
}

export function stripMdExtension(path: string): string {
  return path.trim().replace(/\.md$/i, '');
}

export function formatWikilink(path: string, alias?: string, escapePipe = false): string {
  const target = stripMdExtension(path);
  const cleanAlias = alias?.replace(/[\r\n[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanAlias || cleanAlias === target) return `[[${target}]]`;
  return `[[${target}${escapePipe ? '\\|' : '|'}${cleanAlias}]]`;
}

function yamlScalar(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '""';
  const plainSafe =
    trimmed === value &&
    !/[\r\n\t]/.test(value) &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !value.includes(': ') &&
    !value.includes(' #');
  if (plainSafe) {
    try {
      const parsed: unknown = parse(`k: ${value}\n`);
      if (typeof parsed === 'object' && parsed !== null && (parsed as { k?: unknown }).k === value) {
        return value;
      }
    } catch {
      // Fall through to JSON string encoding.
    }
  }
  return JSON.stringify(value);
}

function propString(props: Properties, key: string): string | undefined {
  const val = props[key];
  if (typeof val === 'string') return val.trim() || undefined;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString().slice(0, 10);
  return undefined;
}

function propNumber(props: Properties, key: string): number | undefined {
  const val = props[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function propStringList(props: Properties, key: string): string[] {
  const val = props[key];
  if (Array.isArray(val)) {
    return val
      .flatMap((item) =>
        typeof item === 'string' ? [item.trim()] : typeof item === 'number' ? [String(item)] : [],
      )
      .filter(Boolean);
  }
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

function extractRawFrontmatterExtras(
  existingText: string,
  managedKeys: ReadonlySet<string>,
  eol: '\n' | '\r\n',
): string[] {
  const lines = existingText.split(eol);
  if (lines[0]?.trim() !== '---') return [];
  const closeIdx = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
  if (closeIdx < 0) return [];

  const extras: string[] = [];
  let keepingCurrentKey = false;
  for (let i = 1; i < closeIdx; i += 1) {
    const line = lines[i] ?? '';
    const keyMatch = /^([\w-]+)[ \t]*:/.exec(line);
    if (keyMatch) {
      const key = keyMatch[1] ?? '';
      keepingCurrentKey = !managedKeys.has(key);
      if (keepingCurrentKey) extras.push(line);
    } else if (keepingCurrentKey && (/^[ \t]+/.test(line) || /^-[ \t]/.test(line))) {
      extras.push(line);
    } else {
      keepingCurrentKey = false;
    }
  }
  return extras;
}

function extractUnhandledH2Sections(
  body: string,
  managedHeadings: ReadonlySet<string>,
  eol: '\n' | '\r\n',
): string[] {
  const lines = body.split(/\r?\n/);
  const kept: string[] = [];
  let currentTitle: string | undefined;
  let currentLines: string[] = [];

  const flush = () => {
    if (currentTitle && !managedHeadings.has(currentTitle.toLowerCase())) {
      while (currentLines.length > 0 && !currentLines.at(-1)?.trim()) currentLines.pop();
      if (currentLines.length > 0) kept.push(currentLines.join(eol));
    }
  };

  for (const line of lines) {
    const h2 = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (h2) {
      flush();
      currentTitle = (h2[1] ?? '').trim();
      currentLines = [line];
    } else if (currentTitle !== undefined) {
      currentLines.push(line);
    }
  }
  flush();
  return kept;
}

function splitTableRow(rawLine: string): string[] {
  const trimmed = rawLine.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseWikilinkCell(cell: string): { path?: string; title?: string } {
  const unescaped = cell.replace(/\\\|/g, '|').trim();
  if (!unescaped || unescaped === '—' || unescaped === '-') return {};
  const links = findWikilinks(unescaped);
  const first = links[0];
  if (!first || !first.target) return {};
  const target = first.target.trim();
  const withMd = /\.md$/i.test(target) ? target : `${target}.md`;
  return {
    path: withMd,
    title: first.alias ?? noteTitle(withMd),
  };
}

function feedbackCategoryLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'grammar':
      return 'Grammar';
    case 'collocation':
      return 'Collocation';
    case 'lexis':
      return 'Lexis';
    case 'register':
      return 'Register';
    case 'strength':
      return 'Strength';
  }
}

function unwrapQuotedToken(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('**') && s.endsWith('**') && s.length >= 4) {
    s = s.slice(2, -2).trim();
  }
  if (s.startsWith('`') && s.endsWith('`') && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith('“') && s.endsWith('”'))
  ) {
    if (s.length >= 2) s = s.slice(1, -1);
  }
  return s;
}

function escapeInlineCodeQuote(value: string): string {
  const oneLine = value.replace(/\r?\n/g, ' ').replace(/`/g, "'");
  return `\`"${oneLine}"\``;
}

/**
 * Matches a concept, title, path, or alias against existing `<folder>/Study Notes/*.md` summaries
 * (case-insensitive, NFC-normalized). Never guesses non-existent paths.
 */
export function findMatchingStudyNote(
  candidate: string | undefined,
  studyNotes: readonly StudyNoteSummary[],
): StudyNoteSummary | undefined {
  if (!candidate) return undefined;
  let cleaned = candidate.trim();
  if (!cleaned) return undefined;

  const links = findWikilinks(cleaned.replace(/\\\|/g, '|'));
  if (links[0]?.target) {
    cleaned = links[0].target;
  } else {
    cleaned = cleaned.replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0]?.split('#')[0] ?? cleaned;
  }
  cleaned = stripMdExtension(cleaned).trim();
  if (!cleaned) return undefined;

  const fullKey = textIdentity(cleaned);
  const baseKey = textIdentity(noteTitle(cleaned));

  for (const note of studyNotes) {
    const noteTitleKey = textIdentity(note.title);
    const noteConceptKey = textIdentity(note.concept);
    const notePathKey = textIdentity(stripMdExtension(note.path));
    if (
      noteTitleKey === fullKey ||
      noteTitleKey === baseKey ||
      noteConceptKey === fullKey ||
      noteConceptKey === baseKey ||
      notePathKey === fullKey
    ) {
      return note;
    }
    if (note.aliases.some((alias) => textIdentity(alias) === fullKey || textIdentity(alias) === baseKey)) {
      return note;
    }
  }
  return undefined;
}

function findVerbatimNth(haystack: string, needle: string, occurrence: number): [number, number] | undefined {
  if (!needle) return undefined;
  let from = 0;
  let count = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) return undefined;
    count += 1;
    if (count === occurrence) return [idx, idx + needle.length];
    from = idx + Math.max(1, needle.length);
  }
  return undefined;
}

function buildFlexibleQuoteRegex(quote: string): RegExp | undefined {
  const trimmed = quote.trim();
  if (!trimmed) return undefined;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return undefined;

  const escapedTokens = tokens.map((token) =>
    token
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/['’]/g, "['’]")
      .replace(/["“”]/g, '["“”]'),
  );
  return new RegExp(escapedTokens.join('\\s+'), 'giu');
}

export function findIssueQuoteRange(
  responseText: string,
  exactQuote: string,
  occurrence = 1,
): [number, number] | undefined {
  if (!responseText || !exactQuote) return undefined;
  const targetOccurrence = Math.max(1, Math.floor(Number.isFinite(occurrence) ? occurrence : 1));

  const tryAllStrategies = (occ: number): [number, number] | undefined => {
    const direct = findVerbatimNth(responseText, exactQuote, occ);
    if (direct) return direct;

    const unwrapped = unwrapQuotedToken(exactQuote);
    if (unwrapped && unwrapped !== exactQuote) {
      const unwrappedMatch = findVerbatimNth(responseText, unwrapped, occ);
      if (unwrappedMatch) return unwrappedMatch;
    }

    const lowerDirect = findVerbatimNth(
      responseText.toLowerCase(),
      (unwrapped || exactQuote).toLowerCase(),
      occ,
    );
    if (lowerDirect) return lowerDirect;

    const flex = buildFlexibleQuoteRegex(unwrapped || exactQuote);
    if (flex) {
      let count = 0;
      let match = flex.exec(responseText);
      while (match !== null) {
        const matchedText = match[0] ?? '';
        if (!matchedText) break;
        count += 1;
        if (count === occ) {
          return [match.index, match.index + matchedText.length];
        }
        match = flex.exec(responseText);
      }
    }
    return undefined;
  };

  return tryAllStrategies(targetOccurrence) ?? (targetOccurrence > 1 ? tryAllStrategies(1) : undefined);
}

/**
 * Resolves exact character ranges `[start, end]` inside untouched `## Response` prose and links
 * `existingStudyNotePath` / `existingStudyNoteTitle` ONLY when a real note exists in `studyNotes`
 * (preventing dead wikilinks).
 */
export function resolveIssueRanges(
  responseText: string,
  issues: readonly FeedbackIssue[],
  studyNotes: readonly StudyNoteSummary[] = [],
): FeedbackIssue[] {
  return issues.map((issue) => {
    const occurrence = Math.max(1, Math.floor(issue.occurrence || 1));
    const range = findIssueQuoteRange(responseText, issue.exactQuote, occurrence);

    const candidates = [
      issue.existingStudyNotePath,
      issue.existingStudyNoteTitle,
      issue.suggestedStudyNoteTitle,
      issue.concept,
      issue.errorTag,
    ];
    let matchedNote: StudyNoteSummary | undefined;
    for (const candidate of candidates) {
      matchedNote = findMatchingStudyNote(candidate, studyNotes);
      if (matchedNote) break;
    }

    const fallbackSuggested =
      !matchedNote && issue.category !== 'strength'
        ? (issue.suggestedStudyNoteTitle?.trim() ||
            (issue.existingStudyNoteTitle ? noteTitle(issue.existingStudyNoteTitle).trim() : '') ||
            issue.concept.trim() ||
            undefined)
        : undefined;

    const next: FeedbackIssue = {
      ...(issue.id ? { id: issue.id } : {}),
      category: issue.category,
      concept: issue.concept,
      ...(issue.errorTag ? { errorTag: issue.errorTag } : {}),
      exactQuote: issue.exactQuote,
      occurrence,
      ...(issue.replacement !== undefined ? { replacement: issue.replacement } : {}),
      explanation: issue.explanation,
      ...(issue.noticingCue ? { noticingCue: issue.noticingCue } : {}),
      ...(issue.severity ? { severity: issue.severity } : {}),
      ...(issue.band ? { band: issue.band } : {}),
      ...(matchedNote
        ? {
            existingStudyNotePath: matchedNote.path,
            existingStudyNoteTitle: matchedNote.title,
          }
        : {}),
      ...(fallbackSuggested ? { suggestedStudyNoteTitle: fallbackSuggested } : {}),
      ...(range ? { range } : {}),
    };
    return next;
  });
}

// ---------------------------------------------------------------------------
// 1.1 Profile.md
// ---------------------------------------------------------------------------

const PROFILE_MANAGED_KEYS = new Set([
  'type',
  'language',
  'language_name',
  'cefr_overall',
  'cefr_index',
  'grammar_level',
  'grammar_index',
  'vocabulary_level',
  'vocabulary_index',
  'reading_level',
  'reading_index',
  'writing_level',
  'writing_index',
  'speaking_level',
  'speaking_index',
  'daily_goal_minutes',
  'lessons_completed',
  'last_practice',
  'assessed_on',
  'tags',
]);

const PROFILE_MANAGED_SECTIONS = new Set([
  'active focus targets',
  'four strands balance (last 14 days)',
  'four strands balance',
  'error & concept ledger',
]);

export function serializeProfile(
  profile: LanguageProfile,
  folder = 'English',
  eol: '\n' | '\r\n' = '\n',
  extraFrontmatterLines: readonly string[] = [],
  extraSections: readonly string[] = [],
): string {
  const paths = languagePaths(folder);
  const langCode = profile.language || 'en';
  const langName = profile.languageName || 'English';
  const nextBand = shiftCefrBand(profile.overall.level, 1);
  const calloutHeader =
    profile.overall.level === 'C2'
      ? `> [!note] Current Focus · C2 ${CEFR_BAND_NAMES.C2}`
      : `> [!note] Current Focus · ${profile.overall.level} ${CEFR_BAND_NAMES[profile.overall.level]} → ${nextBand} ${CEFR_BAND_NAMES[nextBand]}`;
  const focusSummary =
    profile.focusSummary?.trim() ||
    `Consolidating **${profile.overall.level}** accuracy, collocation precision, and discourse range.`;

  const fmLines = [
    '---',
    'type: language-profile',
    `language: ${yamlScalar(langCode)}`,
    `language_name: ${yamlScalar(langName)}`,
    `cefr_overall: ${profile.overall.level}`,
    `cefr_index: ${Math.round(profile.overall.index)}`,
    `grammar_level: ${profile.grammar.level}`,
    `grammar_index: ${Math.round(profile.grammar.index)}`,
    `vocabulary_level: ${profile.vocabulary.level}`,
    `vocabulary_index: ${Math.round(profile.vocabulary.index)}`,
    `reading_level: ${profile.reading.level}`,
    `reading_index: ${Math.round(profile.reading.index)}`,
    `writing_level: ${profile.writing.level}`,
    `writing_index: ${Math.round(profile.writing.index)}`,
    `speaking_level: ${profile.speaking.level}`,
    `speaking_index: ${Math.round(profile.speaking.index)}`,
    `daily_goal_minutes: ${Math.round(profile.dailyGoalMinutes)}`,
    `lessons_completed: ${Math.round(profile.lessonsCompleted)}`,
    ...(profile.lastPractice ? [`last_practice: ${profile.lastPractice}`] : []),
    ...(profile.assessedOn ? [`assessed_on: ${profile.assessedOn}`] : []),
    'tags:',
    `  - language/${langCode}`,
    '  - language/profile',
    ...extraFrontmatterLines,
    '---',
  ];

  const targets =
    profile.activeFocusTargets.length > 0
      ? profile.activeFocusTargets.map((target) => `- ${target}`)
      : [`- Build consistent ${profile.overall.level} practice across writing, grammar, and lexis`];

  const strandLines = NATION_STRANDS.map((strand) => {
    const count = Math.max(0, Math.round(profile.fourStrands[strand] ?? 0));
    return `- **${NATION_STRAND_LABELS[strand]}:** ${count} ${count === 1 ? 'session' : 'sessions'}`;
  });

  const ledgerHeader = [
    '| Concept | Category | Band | Stage | Count | Last Seen | Next Due | Study Note |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const ledgerRows = profile.ledger.map((entry) => {
    const cleanConcept = entry.concept.replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
    const noteCell = entry.studyNotePath
      ? formatWikilink(
          entry.studyNotePath.includes('/') ? entry.studyNotePath : `${paths.studyNotesDir}/${entry.studyNotePath}`,
          entry.studyNoteTitle ?? entry.concept,
          true,
        )
      : '—';
    return `| ${cleanConcept} | ${entry.category} | ${entry.band} | ${Math.max(1, Math.min(5, Math.round(entry.stage)))} | ${Math.max(1, Math.round(entry.count))} | ${entry.lastSeen} | ${entry.nextDue} | ${noteCell} |`;
  });

  const bodyLines = [
    `# ${langName} Profile`,
    '',
    calloutHeader,
    ...focusSummary.split(/\r?\n/).map((line) => `> ${line}`),
    '',
    '## Active Focus Targets',
    ...targets,
    '',
    '## Four Strands Balance (Last 14 Days)',
    ...strandLines,
    '',
    '## Error & Concept Ledger',
    ...ledgerHeader,
    ...ledgerRows,
  ];

  if (extraSections.length > 0) {
    bodyLines.push('', ...extraSections);
  }

  return `${fmLines.join(eol)}${eol}${eol}${bodyLines.join(eol)}${eol}`;
}

function readSkillScore(props: Properties, levelKey: string, indexKey: string, fallbackBand: CefrBand): SkillScore {
  const rawLevel = propString(props, levelKey);
  const rawIndex = propNumber(props, indexKey);
  const level = isCefrBand(rawLevel) ? rawLevel : rawIndex !== undefined ? cefrBandFromIndex(rawIndex) : fallbackBand;
  const index = rawIndex !== undefined ? Math.min(100, Math.max(0, Math.round(rawIndex))) : defaultIndexForBand(level);
  return { level, index };
}

export function parseProfile(text: string, path?: string): LanguageProfile | undefined {
  const { properties, body, error } = parseNote(text);
  if (error) return undefined;
  const type = propString(properties, 'type');
  const rawOverall = propString(properties, 'cefr_overall');
  if (type !== 'language-profile' && !isCefrBand(rawOverall)) return undefined;

  const overall = readSkillScore(properties, 'cefr_overall', 'cefr_index', 'B1');
  const grammar = readSkillScore(properties, 'grammar_level', 'grammar_index', overall.level);
  const vocabulary = readSkillScore(properties, 'vocabulary_level', 'vocabulary_index', overall.level);
  const reading = readSkillScore(properties, 'reading_level', 'reading_index', overall.level);
  const writing = readSkillScore(properties, 'writing_level', 'writing_index', overall.level);
  const speaking = readSkillScore(
    properties,
    'speaking_level',
    'speaking_index',
    overall.level === 'A1' ? 'A1' : shiftCefrBand(overall.level, -1),
  );

  const lines = body.split(/\r?\n/);

  let focusSummary: string | undefined;
  const calloutIdx = lines.findIndex((line) => /^>\s*\[!note\]/i.test(line));
  if (calloutIdx >= 0) {
    const calloutLines: string[] = [];
    for (let i = calloutIdx + 1; i < lines.length && /^>/.test(lines[i] ?? ''); i += 1) {
      calloutLines.push((lines[i] ?? '').replace(/^>\s?/, ''));
    }
    focusSummary = calloutLines.join('\n').trim() || undefined;
  }

  const activeFocusTargets: string[] = [];
  const fourStrands: FourStrandsCounts = {
    'meaning-focused-input': 0,
    'meaning-focused-output': 0,
    'language-focused-learning': 0,
    fluency: 0,
  };
  const ledger: ErrorLedgerEntry[] = [];

  let currentH2 = '';
  for (const rawLine of lines) {
    const h2 = /^##[ \t]+(.+?)[ \t]*$/.exec(rawLine);
    if (h2) {
      currentH2 = (h2[1] ?? '').trim().toLowerCase();
      continue;
    }
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (currentH2 === 'active focus targets') {
      const bullet = /^[-*+][ \t]+(.+)$/.exec(trimmed);
      if (bullet?.[1]) activeFocusTargets.push(bullet[1].trim());
    } else if (currentH2.startsWith('four strands balance')) {
      const strandMatch = /^[-*+][ \t]+\*\*(.+?):\*\*[ \t]*(\d+)/i.exec(trimmed);
      if (strandMatch) {
        const label = (strandMatch[1] ?? '').trim().toLowerCase();
        const count = Number(strandMatch[2] ?? 0);
        if (label.includes('input')) fourStrands['meaning-focused-input'] = count;
        else if (label.includes('output')) fourStrands['meaning-focused-output'] = count;
        else if (label.includes('language-focused')) fourStrands['language-focused-learning'] = count;
        else if (label.includes('fluency')) fourStrands.fluency = count;
      }
    } else if (currentH2 === 'error & concept ledger' && trimmed.startsWith('|')) {
      const cells = splitTableRow(trimmed);
      if (cells.length < 7) continue;
      const concept = cells[0] ?? '';
      if (!concept || concept.toLowerCase() === 'concept' || /^-+$/.test(concept)) continue;
      const category = normalizeLedgerCategory(cells[1]);
      const rawBand = (cells[2] ?? '').trim();
      const band: CefrBand = isCefrBand(rawBand) ? rawBand : overall.level;
      const stage = Math.min(5, Math.max(1, Number(cells[3]) || 1));
      const count = Math.max(1, Number(cells[4]) || 1);
      const lastSeen = (cells[5] ?? '').trim();
      const nextDue = (cells[6] ?? '').trim();
      const noteLink = parseWikilinkCell(cells[7] ?? '');
      ledger.push({
        concept,
        category,
        band,
        stage,
        count,
        lastSeen,
        nextDue,
        ...(noteLink.path ? { studyNotePath: noteLink.path } : {}),
        ...(noteLink.title ? { studyNoteTitle: noteLink.title } : {}),
      });
    }
  }

  return {
    language: propString(properties, 'language') ?? 'en',
    languageName: propString(properties, 'language_name') ?? 'English',
    overall,
    grammar,
    vocabulary,
    reading,
    writing,
    speaking,
    dailyGoalMinutes: Math.min(240, Math.max(5, Math.round(propNumber(properties, 'daily_goal_minutes') ?? 20))),
    lessonsCompleted: Math.max(0, Math.round(propNumber(properties, 'lessons_completed') ?? 0)),
    ...(propString(properties, 'last_practice') ? { lastPractice: propString(properties, 'last_practice') } : {}),
    ...(propString(properties, 'assessed_on') ? { assessedOn: propString(properties, 'assessed_on') } : {}),
    ...(focusSummary ? { focusSummary } : {}),
    activeFocusTargets,
    fourStrands,
    ledger,
    ...(path ? { path } : {}),
  };
}

export function updateProfileMarkdown(existingText: string, profile: LanguageProfile, folder = 'English'): string {
  const eol = lineEnding(existingText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");
  const { body } = parseNote(existingText);
  const extraFm = extractRawFrontmatterExtras(existingText, PROFILE_MANAGED_KEYS, eol);
  const extraSections = extractUnhandledH2Sections(body, PROFILE_MANAGED_SECTIONS, eol);
  return serializeProfile(profile, folder, eol, extraFm, extraSections);
}

// ---------------------------------------------------------------------------
// Shared Feedback Section (`## Feedback` / `## Self-Noticing & Feedback`)
// ---------------------------------------------------------------------------

export function serializeFeedbackLines(
  feedback: LessonFeedback,
  options: { heading?: string; calloutTitlePrefix?: string; selfNoticing?: string } = {},
): string[] {
  const heading = options.heading ?? '## Feedback';
  const prefix = options.calloutTitlePrefix ?? 'Evaluation';
  const label = feedback.evaluationLabel ?? feedback.cefrEstimate;
  const lines: string[] = [heading];

  if (options.selfNoticing?.trim()) {
    lines.push(`- **Self-noticing:** ${options.selfNoticing.trim().replace(/\r?\n/g, ' ')}`, '');
  }

  lines.push(
    `> [!note] ${prefix} · ${label} (${Math.round(feedback.score)}/100)`,
    `> **Range:** ${Math.round(feedback.rubric.range)} · **Accuracy:** ${Math.round(feedback.rubric.accuracy)} · **Coherence:** ${Math.round(feedback.rubric.coherence)} · **Register:** ${Math.round(feedback.rubric.register)}`,
  );
  if (feedback.summary.trim()) {
    for (const summaryLine of feedback.summary.trim().split(/\r?\n/)) {
      lines.push(`> ${summaryLine}`);
    }
  }

  if (feedback.issues.length > 0) {
    lines.push('', '### Inline Notes');
    for (const issue of feedback.issues) {
      const catLabel = feedbackCategoryLabel(issue.category);
      const conceptLabel = issue.concept.trim() || catLabel;
      const quoted = escapeInlineCodeQuote(issue.exactQuote);
      const occSuffix =
        issue.category === 'strength' && (issue.occurrence ?? 1) === 1
          ? ''
          : ` *(occurrence ${Math.max(1, Math.floor(issue.occurrence || 1))})*`;
      const replacementPart =
        issue.replacement !== undefined && issue.category !== 'strength'
          ? ` → **"${issue.replacement.replace(/\r?\n/g, ' ').replace(/"/g, "'")}"**`
          : '';
      lines.push(`- **${catLabel} · ${conceptLabel}** — ${quoted}${replacementPart}${occSuffix}`);
      if (issue.explanation.trim()) {
        lines.push(`  - Why: ${issue.explanation.trim().replace(/\r?\n/g, ' ')}`);
      }
      if (issue.noticingCue?.trim()) {
        lines.push(`  - Try noticing: ${issue.noticingCue.trim().replace(/\r?\n/g, ' ')}`);
      }
      if (issue.existingStudyNotePath) {
        lines.push(
          `  - Study note: ${formatWikilink(issue.existingStudyNotePath, issue.existingStudyNoteTitle ?? issue.concept)}`,
        );
      } else if (issue.suggestedStudyNoteTitle?.trim() && issue.category !== 'strength') {
        lines.push(`  - Study note: *(suggested: ${issue.suggestedStudyNoteTitle.trim()})*`);
      }
    }
  }

  if (feedback.reformulation?.trim()) {
    lines.push('', '### Model Reformulation', feedback.reformulation.trim());
  }

  return lines;
}

export function parseFeedbackSection(sectionLines: readonly string[]): {
  feedback?: LessonFeedback;
  selfNoticing?: string;
} {
  let selfNoticing: string | undefined;
  let evaluationLabel: string | undefined;
  let cefrEstimate: CefrBand = 'B1';
  let score = 0;
  let hasCallout = false;
  const rubric: RubricScores = { range: 0, accuracy: 0, coherence: 0, register: 0 };
  const summaryLines: string[] = [];
  const issues: FeedbackIssue[] = [];
  const reformulationLines: string[] = [];

  let subHeading = '';
  let currentIssue: FeedbackIssue | undefined;

  const flushIssue = () => {
    if (currentIssue) {
      issues.push(currentIssue);
      currentIssue = undefined;
    }
  };

  for (let i = 0; i < sectionLines.length; i += 1) {
    const raw = sectionLines[i] ?? '';
    const trimmed = raw.trim();

    const h3 = /^###[ \t]+(.+?)[ \t]*$/.exec(trimmed);
    if (h3) {
      flushIssue();
      subHeading = (h3[1] ?? '').trim().toLowerCase();
      continue;
    }

    if (!subHeading) {
      const selfMatch = /^[-*+][ \t]+\*\*Self-noticing:\*\*[ \t]*(.+)$/i.exec(trimmed);
      if (selfMatch?.[1]) {
        selfNoticing = selfMatch[1].trim();
        continue;
      }
      const headerMatch = /^>\s*\[!note\][ \t]*(?:[^·]+·[ \t]*)?([A-C][12][+-]?)[ \t]*\((\d+)\s*\/\s*100\)/i.exec(
        trimmed,
      );
      if (headerMatch) {
        hasCallout = true;
        evaluationLabel = (headerMatch[1] ?? '').toUpperCase();
        const baseBand = evaluationLabel.slice(0, 2);
        if (isCefrBand(baseBand)) cefrEstimate = baseBand;
        score = Math.min(100, Math.max(0, Number(headerMatch[2] ?? 0)));
        continue;
      }
      if (/^>/.test(trimmed)) {
        hasCallout = true;
        const inner = trimmed.replace(/^>\s?/, '').trim();
        const rangeM = /\*\*Range:\*\*[ \t]*(\d+)/i.exec(inner);
        const accM = /\*\*Accuracy:\*\*[ \t]*(\d+)/i.exec(inner);
        const cohM = /\*\*Coherence:\*\*[ \t]*(\d+)/i.exec(inner);
        const regM = /\*\*Register:\*\*[ \t]*(\d+)/i.exec(inner);
        if (rangeM || accM || cohM || regM) {
          if (rangeM) rubric.range = Number(rangeM[1]);
          if (accM) rubric.accuracy = Number(accM[1]);
          if (cohM) rubric.coherence = Number(cohM[1]);
          if (regM) rubric.register = Number(regM[1]);
        } else if (inner && !/^\[!note\]/i.test(inner)) {
          summaryLines.push(inner);
        }
      }
      continue;
    }

    if (subHeading === 'inline notes') {
      const topBullet = /^[-*+][ \t]+\*\*(.+?)\*\*[ \t]*[—–-][ \t]*(.+)$/.exec(raw);
      if (topBullet && !/^[ \t]+[-*+]/.test(raw)) {
        flushIssue();
        const headerParts = (topBullet[1] ?? '').split('·').map((s) => s.trim());
        const category = feedbackCategoryFromLabel(headerParts[0]);
        const concept = headerParts.slice(1).join(' · ').trim() || headerParts[0] || 'Focus';
        let rest = (topBullet[2] ?? '').trim();

        let occurrence = 1;
        const occMatch = /[ \t]*\*\(occurrence[ \t]+(\d+)\)\*[ \t]*$/i.exec(rest);
        if (occMatch) {
          occurrence = Math.max(1, Number(occMatch[1]) || 1);
          rest = rest.slice(0, occMatch.index).trim();
        }

        let exactQuote: string;
        let replacement: string | undefined;
        const arrowIdx = rest.indexOf(' → ');
        const asciiArrowIdx = arrowIdx < 0 ? rest.indexOf(' -> ') : -1;
        if (arrowIdx >= 0) {
          exactQuote = unwrapQuotedToken(rest.slice(0, arrowIdx));
          replacement = unwrapQuotedToken(rest.slice(arrowIdx + 3));
        } else if (asciiArrowIdx >= 0) {
          exactQuote = unwrapQuotedToken(rest.slice(0, asciiArrowIdx));
          replacement = unwrapQuotedToken(rest.slice(asciiArrowIdx + 4));
        } else {
          exactQuote = unwrapQuotedToken(rest);
        }

        currentIssue = {
          category,
          concept,
          exactQuote,
          occurrence,
          ...(replacement !== undefined ? { replacement } : {}),
          explanation: '',
        };
        continue;
      }

      const subBullet = /^[ \t]+[-*+][ \t]+(Why|Try noticing|Study note):[ \t]*(.+)$/i.exec(raw);
      if (subBullet && currentIssue) {
        const field = (subBullet[1] ?? '').toLowerCase();
        const val = (subBullet[2] ?? '').trim();
        if (field === 'why') {
          currentIssue.explanation = val;
        } else if (field === 'try noticing') {
          currentIssue.noticingCue = val;
        } else if (field === 'study note') {
          const suggested = /^\*\(suggested:[ \t]*(.+?)\)\*$/i.exec(val);
          if (suggested?.[1]) {
            currentIssue.suggestedStudyNoteTitle = suggested[1].trim();
          } else {
            const linked = parseWikilinkCell(val);
            if (linked.path) {
              currentIssue.existingStudyNotePath = linked.path;
              if (linked.title) currentIssue.existingStudyNoteTitle = linked.title;
            }
          }
        }
      }
    } else if (subHeading === 'model reformulation') {
      if (trimmed || reformulationLines.length > 0) {
        reformulationLines.push(raw);
      }
    }
  }
  flushIssue();

  if (!hasCallout && issues.length === 0) {
    return { ...(selfNoticing ? { selfNoticing } : {}) };
  }

  return {
    ...(selfNoticing ? { selfNoticing } : {}),
    feedback: {
      ...(evaluationLabel ? { evaluationLabel } : {}),
      cefrEstimate,
      score,
      rubric,
      summary: summaryLines.join('\n').trim(),
      issues,
      ...(reformulationLines.join('\n').trim()
        ? { reformulation: reformulationLines.join('\n').trim() }
        : {}),
      studyNoteProposals: [],
    },
  };
}

// ---------------------------------------------------------------------------
// 1.2 Assessments/YYYY-MM-DD Placement.md
// ---------------------------------------------------------------------------

export function serializePlacementAssessment(
  result: PlacementResult,
  folder = 'English',
  eol: '\n' | '\r\n' = '\n',
): string {
  const langLabel = result.profile.languageName || cleanLanguageFolder(folder) || 'English';
  const fm = [
    '---',
    'type: language-assessment',
    'language: en',
    'kind: placement',
    `date: ${result.date}`,
    `evaluation: ${result.evaluation}`,
    `cefr_overall: ${result.overall.level}`,
    `cefr_index: ${Math.round(result.overall.index)}`,
    `objective_score: ${result.objectiveScore}`,
    `objective_max: ${result.objectiveMax}`,
    `grammar_level: ${result.grammar.level}`,
    `vocabulary_level: ${result.vocabulary.level}`,
    `reading_level: ${result.reading.level}`,
    `writing_level: ${result.writing.level}`,
    `route: ${result.route}`,
    'tags:',
    '  - language/en',
    '  - language/assessment',
    '---',
  ];

  const formatBreakdownLine = (label: string, b: PlacementResult['breakdown']['grammar']) => {
    const missedSuffix =
      b.missedItemIds.length > 0
        ? ` — missed ${b.missedItemIds.map((id, idx) => `\`${id}\` (${b.missedConcepts[idx] ?? 'target'})`).join(', ')}`
        : '';
    return `- **${label}:** ${b.credited} / ${b.max} (${b.level})${missedSuffix}`;
  };

  const body = [
    `# ${langLabel} Placement Assessment`,
    '',
    `> [!note] Baseline Result · ${result.overall.level} (${Math.round(result.overall.index)}/100)`,
    `> ${result.summary.replace(/\r?\n/g, ' ')}`,
    '',
    '## Objective Diagnostic',
    formatBreakdownLine('Grammar & Syntax', result.breakdown.grammar),
    formatBreakdownLine('Lexis & Collocations', result.breakdown.vocabulary),
    formatBreakdownLine('Reading & Register', result.breakdown.reading),
    '',
    `## Writing Prompt (Tier ${result.writingPrompt.tier} · ${result.writingPrompt.bandRange})`,
    result.writingPrompt.prompt,
    '',
    '## Response',
    result.writingResponse.trim(),
  ];

  if (result.writingFeedback) {
    body.push(
      '',
      ...serializeFeedbackLines(result.writingFeedback, {
        heading: '## Feedback',
        calloutTitlePrefix: 'Writing Rubric',
      }),
    );
  }

  return `${fm.join(eol)}${eol}${eol}${body.join(eol)}${eol}`;
}

export function parseAssessment(text: string, path: string): LanguageAssessmentSummary | undefined {
  const { properties, body, error } = parseNote(text);
  if (error) return undefined;
  const type = propString(properties, 'type');
  if (type !== 'language-assessment') return undefined;

  const overall = readSkillScore(properties, 'cefr_overall', 'cefr_index', 'B1');
  const rawRoute = propString(properties, 'route');
  const route: PlacementRoute | undefined =
    rawRoute === 'foundation' || rawRoute === 'independent' || rawRoute === 'proficient'
      ? rawRoute
      : undefined;
  const rawKind = propString(properties, 'kind');
  const kind: 'placement' | 'check-in' = rawKind === 'check-in' ? 'check-in' : 'placement';
  const rawEval = propString(properties, 'evaluation');
  const evaluation: 'deterministic' | 'ai-enhanced' =
    rawEval === 'ai-enhanced' ? 'ai-enhanced' : 'deterministic';

  const lines = body.split(/\r?\n/);
  let summary: string | undefined;
  const calloutIdx = lines.findIndex((line) => /^>\s*\[!note\]/i.test(line));
  if (calloutIdx >= 0) {
    const calloutBody: string[] = [];
    for (let i = calloutIdx + 1; i < lines.length && /^>/.test(lines[i] ?? ''); i += 1) {
      calloutBody.push((lines[i] ?? '').replace(/^>\s?/, ''));
    }
    summary = calloutBody.join('\n').trim() || undefined;
  }

  const sections = splitH2Sections(lines);
  const writingPromptEntry = sections.find((s) => s.title.toLowerCase().startsWith('writing prompt'));
  const responseEntry = sections.find((s) => s.title.toLowerCase() === 'response');
  const feedbackEntry = sections.find((s) => s.title.toLowerCase() === 'feedback');

  const response = responseEntry ? trimSectionLines(responseEntry.lines).join('\n') : undefined;
  const parsedFb = feedbackEntry ? parseFeedbackSection(feedbackEntry.lines).feedback : undefined;
  const feedback =
    parsedFb && response !== undefined
      ? { ...parsedFb, issues: resolveIssueRanges(response, parsedFb.issues) }
      : parsedFb;

  const gLevel = propString(properties, 'grammar_level');
  const vLevel = propString(properties, 'vocabulary_level');
  const rLevel = propString(properties, 'reading_level');
  const wLevel = propString(properties, 'writing_level');

  return {
    path,
    kind,
    date: propString(properties, 'date') ?? '',
    evaluation,
    overall,
    objectiveScore: Math.max(0, Math.round(propNumber(properties, 'objective_score') ?? 0)),
    objectiveMax: Math.max(1, Math.round(propNumber(properties, 'objective_max') ?? 18)),
    grammarLevel: isCefrBand(gLevel) ? gLevel : overall.level,
    vocabularyLevel: isCefrBand(vLevel) ? vLevel : overall.level,
    readingLevel: isCefrBand(rLevel) ? rLevel : overall.level,
    writingLevel: isCefrBand(wLevel) ? wLevel : overall.level,
    ...(route ? { route } : {}),
    ...(summary ? { summary } : {}),
    ...(writingPromptEntry ? { writingPromptTitle: writingPromptEntry.title } : {}),
    ...(writingPromptEntry ? { writingPrompt: trimSectionLines(writingPromptEntry.lines).join('\n') } : {}),
    ...(response !== undefined ? { response } : {}),
    ...(feedback ? { feedback } : {}),
  };
}

export function updatePlacementFeedbackMarkdown(
  existingText: string,
  feedback: LessonFeedback,
  updates: { overall?: SkillScore; writingLevel?: CefrBand; evaluation?: 'deterministic' | 'ai-enhanced' } = {},
): string {
  const eol = lineEnding(existingText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");
  let next = existingText;
  next = replaceScalarFrontmatterLine(next, 'evaluation', updates.evaluation ?? 'ai-enhanced', eol);
  if (updates.overall) {
    next = replaceScalarFrontmatterLine(next, 'cefr_overall', updates.overall.level, eol);
    next = replaceScalarFrontmatterLine(next, 'cefr_index', String(Math.round(updates.overall.index)), eol);
  }
  if (updates.writingLevel) {
    next = replaceScalarFrontmatterLine(next, 'writing_level', updates.writingLevel, eol);
  }

  const fbBlock = serializeFeedbackLines(feedback, {
    heading: '## Feedback',
    calloutTitlePrefix: 'Writing Rubric',
  }).join(eol);

  const lines = next.split(eol);
  const fmClose = findFrontmatterClose(lines);
  const fbHeadingIdx = lines.findIndex((line, i) => i > fmClose && /^##[ \t]+Feedback[ \t]*$/i.test(line));
  if (fbHeadingIdx >= 0) {
    let fbEnd = lines.length;
    for (let i = fbHeadingIdx + 1; i < lines.length; i += 1) {
      if (/^##[ \t]+/.test(lines[i] ?? '')) {
        fbEnd = i;
        break;
      }
    }
    const trailing = fbEnd < lines.length ? ['', ...lines.slice(fbEnd)] : [''];
    lines.splice(fbHeadingIdx, fbEnd - fbHeadingIdx, ...fbBlock.split(eol), ...trailing);
    return lines.join(eol);
  }

  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  lines.push('', ...fbBlock.split(eol), '');
  return lines.join(eol);
}

function findFrontmatterClose(lines: readonly string[]): number {
  if ((lines[0] ?? '').trim() !== '---') return -1;
  return lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
}

function replaceScalarFrontmatterLine(
  text: string,
  key: string,
  value: string,
  eol: '\n' | '\r\n',
): string {
  const lines = text.split(eol);
  const close = findFrontmatterClose(lines);
  if (close < 0) return text;
  const idx = lines.findIndex((line, i) => i > 0 && i < close && new RegExp(`^${key}[ \\t]*:`).test(line));
  const formatted = `${key}: ${value}`;
  if (idx >= 0) {
    lines[idx] = formatted;
  } else {
    lines.splice(close, 0, formatted);
  }
  return lines.join(eol);
}

function splitH2Sections(lines: readonly string[]): { title: string; lines: string[] }[] {
  const sections: { title: string; lines: string[] }[] = [];
  let current: { title: string; lines: string[] } | undefined;
  for (const line of lines) {
    const h2 = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (h2) {
      current = { title: (h2[1] ?? '').trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return sections;
}

function trimSectionLines(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !(lines[start] ?? '').trim()) start += 1;
  while (end > start && !(lines[end - 1] ?? '').trim()) end -= 1;
  return lines.slice(start, end);
}

// ---------------------------------------------------------------------------
// 1.3 Lessons/YYYY-MM-DD <Mode> - <Topic>.md
// ---------------------------------------------------------------------------

const LESSON_MANAGED_KEYS = new Set([
  'type',
  'language',
  'mode',
  'strand',
  'topic',
  'cefr_target',
  'status',
  'date',
  'daily_note',
  'word_count',
  'score',
  'errors_found',
  'duration_seconds',
  'target_concepts',
  'tags',
]);

const LESSON_MANAGED_SECTIONS = new Set([
  'prompt',
  'response',
  'transcript',
  'exercises',
  'feedback',
  'self-noticing & feedback',
]);

function serializeDrillsLines(drills: readonly DrillItem[]): string[] {
  const lines: string[] = ['## Exercises'];
  drills.forEach((drill, idx) => {
    if (idx > 0) lines.push('');
    const num = drill.index || idx + 1;
    const cleanComment = (val: string) => val.replace(/-->/g, '').replace(/\r?\n/g, ' ').trim();
    const commentParts: string[] = [];
    if (drill.expectedAnswers.length > 0) {
      commentParts.push(`key: ${drill.expectedAnswers.map(cleanComment).join(' | ')}`);
    }
    if (drill.explanation.trim()) {
      commentParts.push(`why: ${cleanComment(drill.explanation)}`);
    }
    if (drill.interaction && drill.interaction !== 'text') {
      commentParts.push(`mode: ${drill.interaction}`);
    }
    if (drill.blankSentence?.trim()) {
      commentParts.push(`blank: ${cleanComment(drill.blankSentence)}`);
    }
    if (drill.options && drill.options.length > 0) {
      commentParts.push(`opts: ${drill.options.map(cleanComment).join(' | ')}`);
    }
    if (drill.chunks && drill.chunks.length > 0) {
      commentParts.push(`tiles: ${drill.chunks.map(cleanComment).join(' | ')}`);
    }
    const expectedComment = commentParts.length > 0 ? ` <!-- ${commentParts.join(' ;; ')} -->` : '';
    lines.push(`${num}. **[${drill.band}] ${drill.concept}** — ${drill.instruction}${expectedComment}`);
    lines.push(`   ${(drill.blankSentence || drill.prompt).replace(/\r?\n/g, ' ')}`);
    if (drill.options && drill.options.length > 0) {
      lines.push(`   - Options: ${drill.options.map((o) => `\`${o.replace(/`/g, "'")}\``).join(' · ')}`);
    }
    lines.push(`   > Answer:${drill.answer ? ` ${drill.answer.replace(/\r?\n/g, ' ')}` : ''}`);
    if (drill.feedback) {
      const prefix = drill.correct === true ? '✓ ' : drill.correct === false ? '→ ' : '';
      lines.push(`   > Feedback: ${prefix}${drill.feedback.replace(/\r?\n/g, ' ')}`);
    }
  });
  return lines;
}

function parseDrillsLines(sectionLines: readonly string[], fallbackBand: CefrBand): DrillItem[] {
  const drills: DrillItem[] = [];
  let current: DrillItem | undefined;

  const flush = () => {
    if (current) {
      drills.push(current);
      current = undefined;
    }
  };

  for (const raw of sectionLines) {
    const trimmed = raw.trim();
    const itemMatch = /^(\d+)\.[ \t]+\*\*(?:\[([A-C][12])\][ \t]*)?(.+?)\*\*[ \t]*[—–-][ \t]*(.+)$/.exec(trimmed);
    if (itemMatch) {
      flush();
      const index = Number(itemMatch[1]) || drills.length + 1;
      const rawBand = itemMatch[2];
      const band: CefrBand = isCefrBand(rawBand) ? rawBand : fallbackBand;
      const concept = (itemMatch[3] ?? 'Practice').trim();
      let instructionRest = (itemMatch[4] ?? '').trim();

      let expectedAnswers: string[] = [];
      let explanation = '';
      let interaction: DrillInteraction | undefined;
      let blankSentence: string | undefined;
      let options: string[] | undefined;
      let chunks: string[] | undefined;

      const commentMatch = /<!--[ \t]*(.*?)[ \t]*-->/.exec(instructionRest);
      if (commentMatch?.[1]) {
        const segments = commentMatch[1].split(/[ \t]*;;[ \t]*/);
        for (const seg of segments) {
          const colonIdx = seg.indexOf(':');
          if (colonIdx < 0) continue;
          const k = seg.slice(0, colonIdx).trim().toLowerCase();
          const v = seg.slice(colonIdx + 1).trim();
          if (!v) continue;
          if (k === 'key') {
            expectedAnswers = v.split('|').map((s) => s.trim()).filter(Boolean);
          } else if (k === 'why') {
            explanation = v;
          } else if (k === 'mode' && (v === 'choice' || v === 'tiles' || v === 'text')) {
            interaction = v;
          } else if (k === 'blank') {
            blankSentence = v;
          } else if (k === 'opts') {
            const parsedOpts = v.split('|').map((s) => s.trim()).filter(Boolean);
            if (parsedOpts.length >= 2) options = parsedOpts;
          } else if (k === 'tiles') {
            const parsedTiles = v.split('|').map((s) => s.trim()).filter(Boolean);
            if (parsedTiles.length >= 2) chunks = parsedTiles;
          }
        }
        instructionRest = instructionRest.replace(commentMatch[0], '').trim();
      }

      let targetHint: string | undefined;
      const hintMatch = /\*\(Hint:[ \t]*(.+?)\)\*[ \t]*$/i.exec(instructionRest);
      if (hintMatch?.[1]) {
        targetHint = hintMatch[1].trim();
        instructionRest = instructionRest.slice(0, hintMatch.index).trim();
      }

      current = {
        id: `drill-${index}`,
        index,
        ...(interaction ? { interaction } : {}),
        concept,
        band,
        instruction: instructionRest,
        prompt: '',
        ...(blankSentence ? { blankSentence } : {}),
        ...(options ? { options } : {}),
        ...(chunks ? { chunks } : {}),
        ...(targetHint ? { targetHint } : {}),
        expectedAnswers,
        explanation,
        answer: '',
      };
      continue;
    }

    if (!current || !trimmed) continue;

    const optionsBullet = /^[-*+][ \t]+Options:[ \t]*(.+)$/i.exec(trimmed);
    if (optionsBullet?.[1]) {
      if (!current.options || current.options.length === 0) {
        const extracted = [...optionsBullet[1].matchAll(/`([^`]+)`/g)]
          .map((m) => (m[1] ?? '').trim())
          .filter(Boolean);
        if (extracted.length >= 2) {
          current.options = extracted;
          if (!current.interaction) current.interaction = 'choice';
        }
      }
      continue;
    }

    const answerMatch = /^>\s*Answer:[ \t]*(.*)$/i.exec(trimmed);
    if (answerMatch) {
      current.answer = (answerMatch[1] ?? '').trim();
      continue;
    }

    const feedbackMatch = /^>\s*Feedback:[ \t]*(.*)$/i.exec(trimmed);
    if (feedbackMatch) {
      const rawFb = (feedbackMatch[1] ?? '').trim();
      if (rawFb.startsWith('✓ ')) {
        current.correct = true;
        current.feedback = rawFb.slice(2).trim();
      } else if (rawFb.startsWith('→ ')) {
        current.correct = false;
        current.feedback = rawFb.slice(2).trim();
      } else {
        current.feedback = rawFb;
      }
      continue;
    }

    if (!current.prompt) {
      current.prompt = trimmed;
    } else {
      current.prompt = `${current.prompt} ${trimmed}`;
    }
  }
  flush();
  return drills;
}

export function serializeLesson(
  lesson: LanguageLesson,
  folder = 'English',
  eol: '\n' | '\r\n' = '\n',
  extraFrontmatterLines: readonly string[] = [],
  extraSections: readonly string[] = [],
): string {
  const rootFolder = cleanLanguageFolder(folder) || 'English';
  const langCode = lesson.language || (rootFolder.toLowerCase() === 'english' ? 'en' : 'en');
  const wordCount =
    lesson.mode === 'grammar' || lesson.mode === 'vocabulary'
      ? lesson.drills.reduce((acc, d) => acc + countWords(d.answer), 0)
      : countWords(lesson.response);
  const errorsFound =
    lesson.feedback !== undefined
      ? lesson.feedback.issues.filter((i) => i.category !== 'strength').length
      : lesson.errorsFound;
  const score = lesson.feedback !== undefined ? Math.round(lesson.feedback.score) : lesson.score;

  const fmLines: string[] = [
    '---',
    'type: language-lesson',
    `language: ${yamlScalar(langCode)}`,
    `mode: ${lesson.mode}`,
    `strand: ${lesson.strand}`,
    `topic: ${yamlScalar(lesson.topic)}`,
    `cefr_target: ${lesson.cefrTarget}`,
    `status: ${lesson.status}`,
    `date: ${lesson.date}`,
    ...(lesson.dailyNoteLink ? [`daily_note: ${yamlScalar(lesson.dailyNoteLink)}`] : []),
    `word_count: ${wordCount}`,
    ...(score !== undefined ? [`score: ${Math.round(score)}`] : []),
    ...(errorsFound !== undefined ? [`errors_found: ${Math.round(errorsFound)}`] : []),
    ...(lesson.durationSeconds !== undefined
      ? [`duration_seconds: ${Math.max(0, Math.round(lesson.durationSeconds))}`]
      : []),
  ];

  if (lesson.targetConcepts.length > 0) {
    fmLines.push('target_concepts:', ...lesson.targetConcepts.map((c) => `  - ${yamlScalar(c)}`));
  }

  fmLines.push(
    'tags:',
    `  - language/${langCode}`,
    `  - language/${lesson.mode}`,
    ...extraFrontmatterLines,
    '---',
  );

  const headingTitle = lesson.title.trim() || `${PRACTICE_MODE_LABELS[lesson.mode]}: ${lesson.topic}`;
  const bodyLines: string[] = [`# ${headingTitle}`, '', '## Prompt', lesson.prompt.trim()];

  if (lesson.talkingPoints && lesson.talkingPoints.length > 0) {
    bodyLines.push('', '### Talking Points', ...lesson.talkingPoints.map((pt) => `- ${pt}`));
  }

  if (lesson.pushedOutputTargets.length > 0) {
    bodyLines.push(
      '',
      '### Pushed Output Targets',
      ...lesson.pushedOutputTargets.map((t) => `- [${t.met ? 'x' : ' '}] ${t.label}`),
    );
  }

  if (lesson.mode === 'grammar' || lesson.mode === 'vocabulary') {
    bodyLines.push('', ...serializeDrillsLines(lesson.drills));
    if (lesson.feedback) {
      bodyLines.push('', ...serializeFeedbackLines(lesson.feedback, { heading: '## Feedback' }));
    }
  } else if (lesson.mode === 'speaking') {
    bodyLines.push('', '## Transcript');
    if (lesson.response) {
      bodyLines.push(...lesson.response.split(/\r?\n/));
    }
    if (lesson.feedback || lesson.selfNoticing) {
      bodyLines.push('');
      if (lesson.feedback) {
        bodyLines.push(
          ...serializeFeedbackLines(lesson.feedback, {
            heading: '## Self-Noticing & Feedback',
            ...(lesson.selfNoticing ? { selfNoticing: lesson.selfNoticing } : {}),
          }),
        );
      } else if (lesson.selfNoticing) {
        bodyLines.push(
          '## Self-Noticing & Feedback',
          `- **Self-noticing:** ${lesson.selfNoticing.trim().replace(/\r?\n/g, ' ')}`,
        );
      }
    }
  } else {
    bodyLines.push('', '## Response');
    if (lesson.response) {
      bodyLines.push(...lesson.response.split(/\r?\n/));
    }
    if (lesson.feedback) {
      bodyLines.push('', ...serializeFeedbackLines(lesson.feedback, { heading: '## Feedback' }));
    }
  }

  if (extraSections.length > 0) {
    bodyLines.push('', ...extraSections);
  }

  return `${fmLines.join(eol)}${eol}${eol}${bodyLines.join(eol)}${eol}`;
}

export function parseLesson(text: string, path: string): LanguageLesson | undefined {
  const { properties, body, error } = parseNote(text);
  if (error) return undefined;
  const type = propString(properties, 'type');
  const rawMode = propString(properties, 'mode');
  if (type !== 'language-lesson' && !isPracticeMode(rawMode)) return undefined;

  const mode: PracticeMode = isPracticeMode(rawMode) ? rawMode : 'writing';
  const rawStrand = propString(properties, 'strand');
  const strand: NationStrand = isNationStrand(rawStrand)
    ? rawStrand
    : mode === 'grammar' || mode === 'vocabulary'
      ? 'language-focused-learning'
      : 'meaning-focused-output';

  const rawTarget = propString(properties, 'cefr_target');
  const cefrTarget: CefrBand = isCefrBand(rawTarget) ? rawTarget : 'B1';

  const rawStatus = propString(properties, 'status');
  const status: LanguageLessonStatus =
    rawStatus === 'reviewed' || rawStatus === 'completed' || rawStatus === 'draft' ? rawStatus : 'draft';

  const topic = propString(properties, 'topic') ?? noteTitle(path);
  const lines = body.split(/\r?\n/);
  const h1Match = /^#[ \t]+(.+?)[ \t]*$/.exec(lines.find((l) => /^#[ \t]+/.test(l)) ?? '');
  const title = h1Match?.[1]?.trim() ?? `${PRACTICE_MODE_LABELS[mode]}: ${topic}`;

  const sections = splitH2Sections(lines);
  const promptSection = sections.find((s) => s.title.toLowerCase() === 'prompt');
  const responseSection =
    sections.find((s) => s.title.toLowerCase() === 'response') ??
    sections.find((s) => s.title.toLowerCase() === 'transcript');
  const exercisesSection = sections.find((s) => s.title.toLowerCase() === 'exercises');
  const feedbackSection =
    sections.find((s) => s.title.toLowerCase() === 'feedback') ??
    sections.find((s) => s.title.toLowerCase() === 'self-noticing & feedback');

  let prompt = '';
  const talkingPoints: string[] = [];
  const pushedOutputTargets: PushedOutputTarget[] = [];

  if (promptSection) {
    const promptLines: string[] = [];
    let sub = '';
    for (const raw of promptSection.lines) {
      const h3 = /^###[ \t]+(.+?)[ \t]*$/.exec(raw.trim());
      if (h3) {
        sub = (h3[1] ?? '').trim().toLowerCase();
        continue;
      }
      if (!sub) {
        promptLines.push(raw);
      } else if (sub === 'talking points') {
        const bullet = /^[-*+][ \t]+(.+)$/.exec(raw.trim());
        if (bullet?.[1]) talkingPoints.push(bullet[1].trim());
      } else if (sub === 'pushed output targets') {
        const task = /^[-*+][ \t]+\[([ xX])\][ \t]+(.+)$/.exec(raw.trim());
        if (task) {
          const label = (task[2] ?? '').trim();
          const link = parseWikilinkCell(label);
          pushedOutputTargets.push({
            label,
            met: (task[1] ?? ' ').toLowerCase() === 'x',
            ...(link.path ? { studyNotePath: link.path } : {}),
            ...(link.title ? { concept: link.title } : {}),
          });
        }
      }
    }
    prompt = trimSectionLines(promptLines).join('\n');
  }

  const response = responseSection ? trimSectionLines(responseSection.lines).join('\n') : '';
  const drills = exercisesSection ? parseDrillsLines(exercisesSection.lines, cefrTarget) : [];
  const parsedFb = feedbackSection ? parseFeedbackSection(feedbackSection.lines) : {};
  const feedback =
    parsedFb.feedback && (mode === 'writing' || mode === 'speaking')
      ? { ...parsedFb.feedback, issues: resolveIssueRanges(response, parsedFb.feedback.issues) }
      : parsedFb.feedback;

  const score = propNumber(properties, 'score') ?? feedback?.score;
  const errorsFound = propNumber(properties, 'errors_found');
  const durationSeconds = propNumber(properties, 'duration_seconds');
  const dailyNoteLink = propString(properties, 'daily_note');

  return {
    path,
    language: propString(properties, 'language') ?? 'en',
    mode,
    strand,
    topic,
    title,
    cefrTarget,
    status,
    date: propString(properties, 'date') ?? '',
    ...(dailyNoteLink ? { dailyNoteLink } : {}),
    wordCount:
      propNumber(properties, 'word_count') ??
      (mode === 'grammar' || mode === 'vocabulary'
        ? drills.reduce((acc, d) => acc + countWords(d.answer), 0)
        : countWords(response)),
    ...(score !== undefined ? { score: Math.round(score) } : {}),
    ...(errorsFound !== undefined ? { errorsFound: Math.round(errorsFound) } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds: Math.round(durationSeconds) } : {}),
    targetConcepts: propStringList(properties, 'target_concepts'),
    prompt,
    ...(talkingPoints.length > 0 ? { talkingPoints } : {}),
    pushedOutputTargets,
    response,
    ...(parsedFb.selfNoticing ? { selfNoticing: parsedFb.selfNoticing } : {}),
    drills,
    ...(feedback ? { feedback } : {}),
  };
}

export function updateLessonMarkdown(existingText: string, lesson: LanguageLesson, folder = 'English'): string {
  const eol = lineEnding(existingText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");
  const { body } = parseNote(existingText);
  const extraFm = extractRawFrontmatterExtras(existingText, LESSON_MANAGED_KEYS, eol);
  const extraSections = extractUnhandledH2Sections(body, LESSON_MANAGED_SECTIONS, eol);
  return serializeLesson(lesson, folder, eol, extraFm, extraSections);
}

// ---------------------------------------------------------------------------
// 1.4 Study Notes/<Concept>.md & Curriculum Guide.md
// ---------------------------------------------------------------------------

export function isLanguageStudyNote(properties: Properties): boolean {
  return propString(properties, 'type')?.toLowerCase() === 'language-study-note';
}

export function isLanguageLessonNote(properties: Properties): boolean {
  return propString(properties, 'type')?.toLowerCase() === 'language-lesson';
}

const STUDY_NOTE_MANAGED_SECTIONS = new Set([
  'quick rules',
  'contrast pairs',
  'watch out',
  'from my writing',
  'practice cues',
  'quick check',
]);

export function serializeStudyNote(
  proposal: StudyNoteProposal,
  options: { folder?: string; date?: string; eol?: '\n' | '\r\n' } = {},
): string {
  const eol = options.eol ?? '\n';
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const title = proposal.title.trim() || 'Study Note';
  const category: LedgerCategory = proposal.category;
  const cleanHook = proposal.memoryHook?.replace(/\r?\n/g, ' ').trim();

  const fmLines: string[] = [
    '---',
    'type: language-study-note',
    'language: en',
    `concept: ${yamlScalar(title)}`,
    `category: ${category}`,
    `cefr: ${proposal.cefr}`,
    `created: ${date}`,
    `last_reviewed: ${date}`,
    ...(cleanHook ? [`memory_hook: ${yamlScalar(cleanHook)}`] : []),
  ];

  if (proposal.aliases && proposal.aliases.length > 0) {
    fmLines.push(
      'aliases:',
      ...proposal.aliases.map((a) => a.trim()).filter(Boolean).map((a) => `  - ${yamlScalar(a)}`),
    );
  }
  if (proposal.sourceLessonPath) {
    fmLines.push('source_lessons:', `  - ${yamlScalar(formatWikilink(proposal.sourceLessonPath))}`);
  }
  fmLines.push('tags:', '  - language/en', '  - language/study-note', '---');

  const bodyLines: string[] = [
    `# ${title}`,
    '',
    '> [!note] Core Principle',
    ...proposal.corePrinciple
      .trim()
      .split(/\r?\n/)
      .map((line) => `> ${line}`),
  ];

  const validRules = (proposal.quickRules ?? []).filter(
    (r) => r.pattern.trim().length > 0 || r.meaning.trim().length > 0,
  );
  if (validRules.length > 0) {
    bodyLines.push('', '## Quick Rules');
    for (const rule of validRules) {
      const pat = rule.pattern.replace(/\r?\n/g, ' ').replace(/`/g, "'").trim();
      const meaning = rule.meaning.replace(/\r?\n/g, ' ').trim();
      const ex = rule.example?.replace(/\r?\n/g, ' ').trim();
      const exSuffix = ex ? ` *(${ex})*` : '';
      if (pat && meaning) {
        bodyLines.push(`- \`${pat}\` — ${meaning}${exSuffix}`);
      } else if (pat) {
        bodyLines.push(`- \`${pat}\`${exSuffix}`);
      } else {
        bodyLines.push(`- ${meaning}${exSuffix}`);
      }
    }
  }

  const validPairs = proposal.contrastPairs.filter(
    (p) => p.incorrect.trim().length > 0 || p.correct.trim().length > 0,
  );
  if (validPairs.length > 0) {
    bodyLines.push('', '## Contrast Pairs');
    for (const pair of validPairs) {
      linesForContrastPair(pair, bodyLines);
    }
  }

  const validWatchOut = (proposal.watchOut ?? []).map((w) => w.replace(/\r?\n/g, ' ').trim()).filter(Boolean);
  if (validWatchOut.length > 0) {
    bodyLines.push('', '## Watch Out', ...validWatchOut.map((item) => `- ${item}`));
  }

  bodyLines.push('', '## From My Writing');
  if (proposal.learnerOriginal?.trim() || proposal.learnerRevised?.trim()) {
    if (proposal.learnerOriginal?.trim()) {
      bodyLines.push(`- **Original:** "${proposal.learnerOriginal.trim().replace(/\r?\n/g, ' ')}"`);
    }
    if (proposal.learnerRevised?.trim()) {
      bodyLines.push(`- **Revised:** "${proposal.learnerRevised.trim().replace(/\r?\n/g, ' ')}"`);
    }
  } else {
    bodyLines.push('- *(Add sentences from your essays here as you notice this pattern.)*');
  }

  const validCues = proposal.practiceCues.map((c) => c.replace(/\r?\n/g, ' ').trim()).filter(Boolean);
  if (validCues.length > 0) {
    bodyLines.push('', '## Practice Cues', ...validCues.map((cue) => `- ${cue}`));
  }

  const validChecks = (proposal.quickChecks ?? []).filter(
    (q) => q.question.trim().length > 0 && q.options.filter((o) => o.trim()).length >= 2,
  );
  if (validChecks.length > 0) {
    bodyLines.push('', '## Quick Check');
    for (const check of validChecks) {
      bodyLines.push(`- **Q:** ${check.question.replace(/\r?\n/g, ' ').trim()}`);
      const opts = check.options.map((o) => o.replace(/\r?\n/g, ' ').trim()).filter(Boolean);
      const safeCorrect = Math.min(Math.max(0, check.correctIndex), opts.length - 1);
      opts.forEach((opt, idx) => {
        bodyLines.push(`  - [${idx === safeCorrect ? 'x' : ' '}] ${opt}`);
      });
      if (check.why.trim()) {
        bodyLines.push(`  - Why: ${check.why.replace(/\r?\n/g, ' ').trim()}`);
      }
    }
  }

  return `${fmLines.join(eol)}${eol}${eol}${bodyLines.join(eol)}${eol}`;
}

function linesForContrastPair(pair: ContrastPair, out: string[]): void {
  const suffix = pair.note?.trim() ? ` (${pair.note.trim()})` : '';
  if (pair.incorrect.trim()) {
    out.push(`- ✗ *${pair.incorrect.trim().replace(/\r?\n/g, ' ')}*`);
  }
  if (pair.correct.trim()) {
    out.push(`- ✓ *${pair.correct.trim().replace(/\r?\n/g, ' ')}*${suffix}`);
  }
}

function stripOuterEmphasis(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('*') && s.endsWith('*') && !s.startsWith('**') && s.length >= 2) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseQuickRulesLines(lines: readonly string[]): StudyNoteQuickRule[] {
  const rules: StudyNoteQuickRule[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    const bullet = /^[-*+][ \t]+(.+)$/.exec(trimmed);
    if (!bullet?.[1]) continue;
    let rest = bullet[1].trim();
    let example: string | undefined;
    const exMatch = /[ \t]+\*\((.+?)\)\*[ \t]*$/.exec(rest);
    if (exMatch?.[1]) {
      example = exMatch[1].trim();
      rest = rest.slice(0, exMatch.index).trim();
    }
    const codeMatch = /^`([^`]+)`(?:[ \t]*[—–-][ \t]*(.*))?$/.exec(rest);
    if (codeMatch?.[1]) {
      rules.push({
        pattern: codeMatch[1].trim(),
        meaning: (codeMatch[2] ?? '').trim(),
        ...(example ? { example } : {}),
      });
      continue;
    }
    const boldMatch = /^\*\*(.+?)\*\*(?:[ \t]*[:—–-][ \t]*(.*))?$/.exec(rest);
    if (boldMatch?.[1]) {
      rules.push({
        pattern: boldMatch[1].trim(),
        meaning: (boldMatch[2] ?? '').trim(),
        ...(example ? { example } : {}),
      });
      continue;
    }
    const dashMatch = /^(.+?)[ \t]+[—–][ \t]+(.+)$/.exec(rest);
    if (dashMatch?.[1] && dashMatch[2]) {
      rules.push({
        pattern: dashMatch[1].trim(),
        meaning: dashMatch[2].trim(),
        ...(example ? { example } : {}),
      });
      continue;
    }
    rules.push({ pattern: '', meaning: rest, ...(example ? { example } : {}) });
  }
  return rules;
}

function parseContrastPairsLines(lines: readonly string[]): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  let pendingIncorrect: string | undefined;

  for (const raw of lines) {
    const trimmed = raw.trim();
    const bad = /^[-*+][ \t]+[✗✘x×][ \t]+(.+)$/i.exec(trimmed);
    if (bad?.[1] && /^[✗✘×]/.test(trimmed.replace(/^[-*+][ \t]+/, ''))) {
      if (pendingIncorrect !== undefined) {
        pairs.push({ incorrect: pendingIncorrect, correct: '' });
      }
      let text = bad[1].trim();
      const noteM = /[ \t]+\(([^()]+)\)[ \t]*$/.exec(text);
      if (noteM) text = text.slice(0, noteM.index).trim();
      pendingIncorrect = stripOuterEmphasis(text);
      continue;
    }
    const good = /^[-*+][ \t]+[✓✔][ \t]+(.+)$/.exec(trimmed);
    if (good?.[1]) {
      let text = good[1].trim();
      let note: string | undefined;
      const noteM = /[ \t]+\(([^()]+)\)[ \t]*$/.exec(text);
      if (noteM?.[1]) {
        note = noteM[1].trim();
        text = text.slice(0, noteM.index).trim();
      }
      pairs.push({
        incorrect: pendingIncorrect ?? '',
        correct: stripOuterEmphasis(text),
        ...(note ? { note } : {}),
      });
      pendingIncorrect = undefined;
      continue;
    }
    // Also support single-line `wrong -> right` bullets authored manually.
    const arrow = /^[-*+][ \t]+(.+?)[ \t]+(?:→|->)[ \t]+(.+)$/.exec(trimmed);
    if (arrow?.[1] && arrow[2]) {
      if (pendingIncorrect !== undefined) {
        pairs.push({ incorrect: pendingIncorrect, correct: '' });
        pendingIncorrect = undefined;
      }
      pairs.push({
        incorrect: stripOuterEmphasis(arrow[1]),
        correct: stripOuterEmphasis(arrow[2]),
      });
    }
  }
  if (pendingIncorrect !== undefined) {
    pairs.push({ incorrect: pendingIncorrect, correct: '' });
  }
  return pairs;
}

function parseWritingExamplesLines(lines: readonly string[]): StudyNoteWritingExample[] {
  const examples: StudyNoteWritingExample[] = [];
  let pendingOriginal: string | undefined;

  const unwrap = (raw: string) => raw.trim().replace(/^["“]+|["”]+$/g, '').trim();

  for (const raw of lines) {
    const trimmed = raw.trim();
    const orig = /^[-*+][ \t]+\*\*Original:\*\*[ \t]*(.+)$/i.exec(trimmed);
    if (orig?.[1]) {
      if (pendingOriginal !== undefined) {
        examples.push({ original: pendingOriginal });
      }
      pendingOriginal = unwrap(orig[1]);
      continue;
    }
    const rev = /^[-*+][ \t]+\*\*Revised:\*\*[ \t]*(.+)$/i.exec(trimmed);
    if (rev?.[1]) {
      examples.push({
        ...(pendingOriginal !== undefined ? { original: pendingOriginal } : {}),
        revised: unwrap(rev[1]),
      });
      pendingOriginal = undefined;
    }
  }
  if (pendingOriginal !== undefined) {
    examples.push({ original: pendingOriginal });
  }
  return examples;
}

function parseQuickChecksLines(lines: readonly string[]): StudyNoteQuickCheck[] {
  const checks: StudyNoteQuickCheck[] = [];
  let current: { question: string; options: string[]; correctIndex: number; why: string } | undefined;

  const flush = () => {
    if (current && current.question && current.options.length >= 2) {
      checks.push({
        question: current.question,
        options: current.options,
        correctIndex: current.correctIndex >= 0 ? current.correctIndex : 0,
        why: current.why,
      });
    }
    current = undefined;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const qMatch = /^[-*+][ \t]+\*\*Q:\*\*[ \t]*(.+)$/i.exec(raw.trimStart());
    if (qMatch?.[1] && !/^[ \t]+[-*+]/.test(raw)) {
      flush();
      current = { question: qMatch[1].trim(), options: [], correctIndex: -1, why: '' };
      continue;
    }
    if (!current) continue;
    const optMatch = /^[ \t]+[-*+][ \t]+\[([ xX])\][ \t]+(.+)$/.exec(raw);
    if (optMatch?.[2]) {
      const idx = current.options.length;
      current.options.push(optMatch[2].trim());
      if ((optMatch[1] ?? '').toLowerCase() === 'x' && current.correctIndex < 0) {
        current.correctIndex = idx;
      }
      continue;
    }
    const whyMatch = /^[ \t]+[-*+][ \t]+Why:[ \t]*(.+)$/i.exec(raw);
    if (whyMatch?.[1]) {
      current.why = whyMatch[1].trim();
    }
  }
  flush();
  return checks;
}

function parsePlainBullets(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (/^[-*+][ \t]+\*\(Add sentences/i.test(trimmed)) continue;
    const m = /^[-*+][ \t]+(.+)$/.exec(trimmed);
    if (m?.[1]?.trim()) out.push(m[1].trim());
  }
  return out;
}

/**
 * Parses a full `type: language-study-note` Markdown note for Epizen's visual `StudyNotePage`
 * renderer. Backward-compatible with v0.25.0 notes and preserves extra custom H2 sections.
 */
export function parseStudyNoteDocument(text: string, path: string): StudyNoteDocument | undefined {
  const { properties, body, error } = parseNote(text);
  if (error) return undefined;
  const title = noteTitle(path);
  if (!title) return undefined;

  const concept = propString(properties, 'concept') ?? title;
  const category = normalizeLedgerCategory(propString(properties, 'category'));
  const rawCefr = propString(properties, 'cefr');
  const cefr: CefrBand = isCefrBand(rawCefr) ? rawCefr : 'B1';
  const aliases = propStringList(properties, 'aliases');
  const sourceLessons = propStringList(properties, 'source_lessons');
  const memoryHook = propString(properties, 'memory_hook');

  const lines = body.split(/\r?\n/);
  let corePrinciple: string | undefined;
  const calloutIdx = lines.findIndex((line) => /^>\s*\[!note\]/i.test(line));
  if (calloutIdx >= 0) {
    const cLines: string[] = [];
    for (let i = calloutIdx + 1; i < lines.length && /^>/.test(lines[i] ?? ''); i += 1) {
      cLines.push((lines[i] ?? '').replace(/^>\s?/, ''));
    }
    corePrinciple = cLines.join('\n').trim() || undefined;
  }

  const sections = splitH2Sections(lines);
  const byTitle = (name: string) => sections.find((s) => s.title.toLowerCase() === name);

  const quickRules = parseQuickRulesLines(byTitle('quick rules')?.lines ?? []);
  const contrastPairs = parseContrastPairsLines(byTitle('contrast pairs')?.lines ?? []);
  const watchOut = parsePlainBullets(byTitle('watch out')?.lines ?? []);
  const fromWritingLines = byTitle('from my writing')?.lines ?? [];
  const writingExamples = parseWritingExamplesLines(fromWritingLines);
  const practiceCues = parsePlainBullets(byTitle('practice cues')?.lines ?? []);
  const quickChecks = parseQuickChecksLines(byTitle('quick check')?.lines ?? []);

  const examplesCount = fromWritingLines.filter((line) =>
    /^[-*+][ \t]+\*\*(Original|Revised):\*\*/i.test(line.trim()),
  ).length;

  const extraSections = extractUnhandledH2Sections(body, STUDY_NOTE_MANAGED_SECTIONS, '\n');
  const extraMarkdown = extraSections.length > 0 ? extraSections.join('\n\n') : undefined;

  return {
    path,
    title,
    concept,
    category,
    cefr,
    ...(propString(properties, 'created') ? { created: propString(properties, 'created') } : {}),
    ...(propString(properties, 'last_reviewed') ? { lastReviewed: propString(properties, 'last_reviewed') } : {}),
    aliases,
    sourceLessons,
    ...(corePrinciple ? { corePrinciple } : {}),
    ...(memoryHook ? { memoryHook } : {}),
    examplesCount,
    quickRules,
    contrastPairs,
    watchOut,
    writingExamples,
    practiceCues,
    quickChecks,
    ...(extraMarkdown ? { extraMarkdown } : {}),
  };
}

export function parseStudyNote(text: string, path: string): StudyNoteSummary | undefined {
  const doc = parseStudyNoteDocument(text, path);
  if (!doc) return undefined;
  return {
    path: doc.path,
    title: doc.title,
    concept: doc.concept,
    category: doc.category,
    cefr: doc.cefr,
    ...(doc.created ? { created: doc.created } : {}),
    ...(doc.lastReviewed ? { lastReviewed: doc.lastReviewed } : {}),
    aliases: doc.aliases,
    sourceLessons: doc.sourceLessons,
    ...(doc.corePrinciple ? { corePrinciple: doc.corePrinciple } : {}),
    examplesCount: doc.examplesCount,
  };
}

/**
 * Conditionally appends a learner's `Original -> Revised` sentence pair under `## From My Writing`
 * in an existing Study Note while preserving `lineEnding(existingText)` and every untouched line
 * byte-for-byte. No-op if the original sentence is already recorded.
 */
export function appendExampleToStudyNote(existingText: string, original: string, revised: string): string {
  const eol = lineEnding(existingText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");

  const cleanOriginal = original.replace(/\r?\n/g, ' ').trim().replace(/^["“]+|["”]+$/g, '');
  const cleanRevised = revised.replace(/\r?\n/g, ' ').trim().replace(/^["“]+|["”]+$/g, '');
  if (!cleanOriginal && !cleanRevised) return existingText;

  const originalLine = cleanOriginal ? `- **Original:** "${cleanOriginal}"` : undefined;
  const revisedLine = cleanRevised ? `- **Revised:** "${cleanRevised}"` : undefined;
  const toInsert = [originalLine, revisedLine].filter((l): l is string => Boolean(l));

  if (cleanOriginal && existingText.includes(`"${cleanOriginal}"`)) {
    return existingText;
  }

  const lines = existingText.split(eol);
  const fmClose = findFrontmatterClose(lines);
  const sectionIdx = lines.findIndex(
    (line, i) => i > fmClose && /^##[ \t]+From My Writing[ \t]*$/i.test(line),
  );

  if (sectionIdx >= 0) {
    let nextSectionIdx = lines.length;
    for (let i = sectionIdx + 1; i < lines.length; i += 1) {
      if (/^##[ \t]+/.test(lines[i] ?? '')) {
        nextSectionIdx = i;
        break;
      }
    }

    // Replace the placeholder bullet if present.
    const placeholderIdx = lines.findIndex(
      (line, i) =>
        i > sectionIdx &&
        i < nextSectionIdx &&
        /^[-*+][ \t]+\*\(Add sentences from your essays here/i.test(line.trim()),
    );
    if (placeholderIdx >= 0) {
      lines.splice(placeholderIdx, 1, ...toInsert);
      return lines.join(eol);
    }

    let insertAt = nextSectionIdx;
    while (insertAt > sectionIdx + 1 && !(lines[insertAt - 1] ?? '').trim()) {
      insertAt -= 1;
    }
    lines.splice(insertAt, 0, ...toInsert);
    return lines.join(eol);
  }

  // No `## From My Writing` heading yet: insert before `## Contrast Pairs` or at the end.
  const contrastIdx = lines.findIndex(
    (line, i) => i > fmClose && /^##[ \t]+Contrast Pairs[ \t]*$/i.test(line),
  );
  if (contrastIdx >= 0) {
    lines.splice(contrastIdx, 0, '## From My Writing', ...toInsert, '');
    return lines.join(eol);
  }

  const hadTrailingEmpty = lines.at(-1) === '';
  if (hadTrailingEmpty) lines.pop();
  if (lines.length > 0 && (lines.at(-1) ?? '').trim() !== '') lines.push('');
  lines.push('## From My Writing', ...toInsert);
  if (hadTrailingEmpty) lines.push('');
  return lines.join(eol);
}

export function serializeCurriculumGuide(
  options: {
    folder?: string;
    profile?: LanguageProfile;
    studyNotes?: readonly StudyNoteSummary[];
    eol?: '\n' | '\r\n';
  } = {},
): string {
  const eol = options.eol ?? '\n';
  const paths = languagePaths(options.folder ?? 'English');
  const overall = options.profile?.overall.level ?? 'B1';
  const studyNotes = options.studyNotes ?? [];

  const fm = [
    '---',
    'type: language-curriculum-guide',
    'language: en',
    'tags:',
    '  - language/en',
    '  - language/guide',
    '---',
  ];

  const noteBullets =
    studyNotes.length > 0
      ? studyNotes.map((n) => `- ${formatWikilink(n.path, n.title)} *(${n.category} · ${n.cefr})*`)
      : ['- *(Create conscious Study Notes from your lesson feedback as patterns emerge.)*'];

  const body = [
    `# ${paths.root} Curriculum Guide`,
    '',
    `> [!note] Living Syllabus · Current Baseline ${overall}`,
    `> Linked to ${formatWikilink(paths.profile, `${paths.root} Profile`)}. Practice rotates across Paul Nation's Four Strands and expanding spaced retrieval (\`1d → 3d → 7d → 14d → 30d\`).`,
    '',
    '## Four Strands Architecture',
    '- **Meaning-Focused Input:** Analytical reading, register comparison, and model reformulations.',
    '- **Meaning-Focused Output:** Essays, structured arguments, and spoken cue-card responses with Pushed Output targets.',
    '- **Language-Focused Learning:** Contextualized grammar transformations, collocation repairs, and Focused Corrective Feedback.',
    '- **Fluency Development:** Timed quick-writes and 60–90s spoken bursts on familiar topics.',
    '',
    '## Study Notes Index',
    ...noteBullets,
  ];

  return `${fm.join(eol)}${eol}${eol}${body.join(eol)}${eol}`;
}

// ---------------------------------------------------------------------------
// 1.5 Daily Note Linking (`**Language:** [[path|label]]`)
// ---------------------------------------------------------------------------

/**
 * Inserts or updates `**Language:** [[lessonPath|label]]` inside a Daily Note without altering
 * any other line, frontmatter property, or line ending (`\n` vs `\r\n`).
 * Exact byte-for-byte no-op if `lessonPath` is already linked on the `**Language:**` line.
 */
export function upsertDailyNoteLanguageLink(
  dailyNoteText: string,
  lessonPath: string,
  label?: string,
): string {
  const eol = lineEnding(dailyNoteText);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");

  const targetNoExt = stripMdExtension(lessonPath);
  if (!targetNoExt) return dailyNoteText;

  const targetIdentity = textIdentity(targetNoExt);
  const wikilink = formatWikilink(targetNoExt, label);

  const lines = dailyNoteText.split(eol);
  const fmClose = findFrontmatterClose(lines);
  const bodyStart = fmClose >= 0 ? fmClose + 1 : 0;

  // 1. Existing `**Language:**` line in body.
  const existingIdx = lines.findIndex(
    (line, i) => i >= bodyStart && /^\*\*Language:\*\*/i.test(line.trim()),
  );
  if (existingIdx >= 0) {
    const currentLine = lines[existingIdx] ?? '';
    const existingLinks = findWikilinks(currentLine);
    const alreadyPresent = existingLinks.some(
      (link) =>
        textIdentity(stripMdExtension(link.target)) === targetIdentity ||
        textIdentity(noteTitle(link.target)) === targetIdentity,
    );
    if (alreadyPresent) return dailyNoteText;

    const leading = /^[ \t]*/.exec(currentLine)?.[0] ?? '';
    const afterPrefix = currentLine.trim().replace(/^\*\*Language:\*\*[ \t]*/i, '');
    lines[existingIdx] = afterPrefix
      ? `${currentLine.trimEnd()}, ${wikilink}`
      : `${leading}**Language:** ${wikilink}`;
    return lines.join(eol);
  }

  const newLine = `**Language:** ${wikilink}`;

  // 2. Alongside existing `**Listened:**` or `**Watched:**` lines.
  let lastMediaIdx = -1;
  for (let i = bodyStart; i < lines.length; i += 1) {
    if (/^\*\*(Listened|Watched):\*\*/i.test((lines[i] ?? '').trim())) {
      lastMediaIdx = i;
    }
  }
  if (lastMediaIdx >= 0) {
    lines.splice(lastMediaIdx + 1, 0, newLine);
    return lines.join(eol);
  }

  // 3. Immediately before `**Gratitude practice:**`.
  const gratitudeIdx = lines.findIndex(
    (line, i) => i >= bodyStart && /^\*\*Gratitude practice:\*\*/i.test(line.trim()),
  );
  if (gratitudeIdx >= 0) {
    lines.splice(gratitudeIdx, 0, newLine);
    return lines.join(eol);
  }

  // 4. Before `### stream of consc...` (preserving the blank line above the heading).
  const plainLines = lines.map((l) => l.replace(/\r$/, ''));
  const sections = dailySections(plainLines);
  const streamIdx =
    sections.stream >= bodyStart
      ? sections.stream
      : lines.findIndex((line, i) => i >= bodyStart && /^#{1,6}[ \t]+stream of consc/i.test(line.trim()));

  if (streamIdx >= 0) {
    if (streamIdx > bodyStart && (lines[streamIdx - 1] ?? '').trim() === '') {
      lines.splice(streamIdx - 1, 0, '', newLine);
    } else {
      lines.splice(streamIdx, 0, newLine, '');
    }
    return lines.join(eol);
  }

  // 5. Fallback: append cleanly at the end of the Daily Note.
  const hadTrailingNewline = dailyNoteText.endsWith(eol);
  if (hadTrailingNewline && lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length > bodyStart && (lines.at(-1) ?? '').trim() !== '') {
    lines.push('');
  }
  lines.push(newLine);
  if (hadTrailingNewline) {
    lines.push('');
  }
  return lines.join(eol);
}
