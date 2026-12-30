import { parseDate } from '../dates';
import { frontmatterHeader } from '../frontmatter';
import { lineEnding, textIdentity } from '../text';
import { nextLedgerDueDate, SPACED_INTERVAL_DAYS } from './curriculum';
import { parseProfile, parseStudyNoteDocument } from './markdown';
import { starterConcepts } from './placement';
import { findRuleCardTemplate } from './ruleTemplates';
import { usagePrompt } from './usagePrompts';
import type { CefrBand, ErrorLedgerEntry, LanguageLesson, LanguageVaultScan, LearnerMistakeSummary, StudyNoteDocument } from './types';

interface Cue {
  source: string;
  cue: string;
  /** A verified span of a real response, or the incorrect side of a saved contrast. */
  original?: string;
  answers: string[];
  distractors?: readonly string[];
  explanation: string;
}

export interface RecallPattern extends Cue {
  key: string;
  concept: string;
  transfer: string;
  model: string;
  check: string;
  /** Only existing, due rows can change their schedule. */
  due?: ErrorLedgerEntry;
}

export type RecallRating = 'independent' | 'assisted' | 'skip';
export interface RecallResult {
  pattern: RecallPattern;
  recall: RecallRating;
  use: RecallRating;
}

export function starterRound(band: CefrBand): RecallPattern[] {
  return starterConcepts(band).flatMap((concept) => {
    const prompt = usagePrompt(concept);
    return prompt ? [{
      key: textIdentity(concept), concept, source: band + ' practice', ...prompt,
    }] : [];
  });
}

function fromLesson(mistake: LearnerMistakeSummary, lessons: ReadonlyMap<string, LanguageLesson>, date: string): Cue | undefined {
  for (const example of mistake.examples) {
    const lesson = lessons.get(example.lessonPath);
    if (!lesson || lesson.date > date || lesson.status !== 'reviewed') continue;
    if (lesson.mode !== 'writing' && lesson.mode !== 'speaking') continue;
    const answer = example.replacement?.trim();
    if (!answer || answer === example.original || answer.length > 180 || example.original.length > 180) continue;
    const issue = lesson.feedback?.issues.find((item) =>
      item.category !== 'strength' && item.exactQuote.trim() === example.original && item.replacement?.trim() === answer,
    );
    if (!issue?.range) continue;
    const [start, end] = issue.range;
    const original = lesson.response.slice(start, end);
    if (original !== example.original) continue;
    // Keep context local to the sentence, even in a very long transcript.
    const before = lesson.response.slice(Math.max(0, start - 100), start).split(/(?<=[.!?])\s+|\n/).at(-1) ?? '';
    const after = lesson.response.slice(end, end + 100).split(/(?<=[.!?])\s+|\n/)[0] ?? '';
    const cue = before + '___' + after;
    if (cue.split('___').length !== 2) continue;
    return {
      source: (lesson.mode === 'speaking' ? 'Your transcript' : 'Your writing') + ' · ' + lesson.date,
      cue,
      original,
      answers: [answer],
      explanation: issue.explanation,
    };
  }
  return undefined;
}

function fromNote(note: StudyNoteDocument): Cue | undefined {
  for (const item of note.quickChecks) {
    const answer = item.options[item.correctIndex]?.trim();
    if (answer && item.question.split('___').length === 2) {
      return {
        source: 'Study note', cue: item.question, answers: [answer], explanation: item.why,
        distractors: item.options.filter((_, i) => i !== item.correctIndex),
      };
    }
  }
  for (const pair of note.contrastPairs) {
    if (pair.incorrect && pair.correct && pair.incorrect !== pair.correct) {
      return {
        source: 'Study note', cue: '___', original: pair.incorrect,
        answers: [pair.correct], explanation: pair.note || note.corePrinciple || '',
      };
    }
  }
  return undefined;
}

/** Assemble a short mixed round. Never turn a generic practice target into a claimed learner error. */
export function buildRecallRound(
  scan: LanguageVaultScan,
  mistakes: readonly LearnerMistakeSummary[],
  texts: ReadonlyMap<string, string>,
  date: string,
  focusKey?: string,
): RecallPattern[] {
  const ledger = new Map(scan.profile?.ledger.map((entry) => [textIdentity(entry.concept), entry]));
  const lessons = new Map(scan.lessons.map((lesson) => [lesson.path, lesson]));
  const isDue = (mistake: LearnerMistakeSummary) => {
    const entry = ledger.get(mistake.key);
    return Boolean(entry && (!entry.nextDue || entry.nextDue <= date) && entry.lastSeen <= date);
  };
  const candidates = mistakes
    .filter((mistake) => (!focusKey || mistake.key === focusKey) && mistake.lastSeen <= date)
    .sort((a, b) => Number(isDue(b)) - Number(isDue(a)) ||
      (a.nextDue ?? '').localeCompare(b.nextDue ?? '') ||
      Number(Boolean(b.examples.length)) - Number(Boolean(a.examples.length)) ||
      b.count - a.count || a.stage - b.stage ||
      Number(Boolean(b.existingStudyNotePath)) - Number(Boolean(a.existingStudyNotePath)));

  const patterns: RecallPattern[] = [];
  for (const mistake of candidates) {
    if (patterns[0]?.due && !isDue(mistake)) break;
    const entry = ledger.get(mistake.key);
    const concept = entry?.concept ?? mistake.concept;
    const usage = usagePrompt(concept, mistake.stage);
    const sourcePath = mistake.existingStudyNotePath;
    const sourceText = sourcePath && texts.get(sourcePath);
    const note = sourcePath && sourceText ? parseStudyNoteDocument(sourceText, sourcePath) : undefined;
    const personal = fromLesson(mistake, lessons, date);
    const saved = note && fromNote(note);
    const standard: Cue | undefined = usage && {
      source: 'Practice', cue: usage.cue, answers: usage.answers, explanation: usage.explanation, distractors: usage.distractors,
    };
    // Vary the cue across successful reviews. Only use an exact template match for custom labels.
    const template = findRuleCardTemplate(concept);
    const variant = template && textIdentity(template.title) === mistake.key
      ? template.quickChecks.find((q) => q.question.split('___').length === 2) : undefined;
    const alternate: Cue | undefined = !usage?.varies && variant && variant.options[variant.correctIndex] ? {
      source: 'Practice', cue: variant.question, answers: [variant.options[variant.correctIndex]!], explanation: variant.why,
      distractors: variant.options.filter((_, i) => i !== variant.correctIndex),
    } : undefined;
    const cues = [personal, saved, standard, alternate].filter((cue): cue is Cue => Boolean(cue));
    if (!cues.length) continue;
    const cue = cues[(Math.max(1, Math.round(mistake.stage)) - 1) % cues.length]!;
    const due = isDue(mistake) ? entry : undefined;
    patterns.push({
      ...cue,
      key: mistake.key,
      concept,
      due,
      transfer: usage?.transfer ?? 'Use ' + concept + ' in a new sentence about a recent conversation.',
      model: usage?.model ?? cue.cue.replace('___', () => cue.answers[0]!),
      check: usage?.check ?? cue.explanation,
    });
    if (patterns.length === 3) break;
  }
  return patterns;
}

function matchesAny(pattern: RecallPattern, answer: string, options: readonly string[]): boolean {
  const normalize = (raw: string) => {
    const clean = raw.normalize('NFC').trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/\s+'(d|ve)\b/g, "'$1");
    return /punctuation|capitalization/i.test(pattern.concept) ? clean : clean.toLowerCase().replace(/[.?!]+$/, '');
  };
  const typed = normalize(answer);
  return !!typed && options.some((option) => {
    if (normalize(option) === typed) return true;
    const sentence = pattern.cue.split(/(?<=[.!?])\s+/).find((part) => part.includes('___')) ?? pattern.cue;
    return normalize(pattern.cue.replace('___', () => option)) === typed ||
      normalize(sentence.replace('___', () => option)) === typed;
  });
}

export function matchesRecallAnswer(pattern: RecallPattern, answer: string): boolean {
  return matchesAny(pattern, answer, pattern.answers);
}

/** A known distractor or the unchanged original is different from an unlisted alternative. */
export function repeatsRecallError(pattern: RecallPattern, answer: string): boolean {
  return matchesAny(pattern, answer, pattern.original ? [pattern.original] : pattern.distractors ?? []);
}

export function nextReview(result: RecallResult, date: string): ErrorLedgerEntry | undefined {
  const { pattern, recall, use } = result;
  if (!pattern.due || recall === 'skip' || use === 'skip') return undefined;
  const previous = pattern.due;
  if (previous.nextDue > date || previous.lastSeen > date || !Number.isInteger(previous.stage) ||
      (previous.nextDue && !parseDate(previous.nextDue, 'YYYY-MM-DD')) ||
      (previous.lastSeen && !parseDate(previous.lastSeen, 'YYYY-MM-DD'))) return undefined;
  const stage = recall === 'independent' && use === 'independent'
    ? Math.min(SPACED_INTERVAL_DAYS.length, previous.stage + 1) : 1;
  return { ...previous, stage, lastSeen: date, nextDue: nextLedgerDueDate(date, stage) };
}

const conflict = 'The review table in your profile changed or is ambiguous. Reopen practice to load the latest version.';

function ledgerHeading(lines: readonly string[]): number {
  let index = -1;
  let fence: string | undefined;
  let comment = false;
  for (const [i, line] of lines.entries()) {
    if (!comment) {
      const marker = /^ {0,3}([~]{3,}|[`]{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && marker === line.trim()) fence = undefined;
        continue;
      }
      if (marker) { fence = marker; continue; }
    }
    if (comment || line.includes('<!--')) {
      for (const token of line.matchAll(/<!--|-->/g)) comment = token[0] === '<!--';
      continue;
    }
    if (/^##[ \t]+Error & Concept Ledger\s*$/i.test(line)) {
      if (index >= 0) throw new Error(conflict);
      index = i;
    }
  }
  if (index === -1) throw new Error(conflict);
  return index;
}

/**
 * Change only Stage, Last Seen and Next Due on verified profile rows. Do not
 * reserialize a whole profile for a review. Note links can contain escaped pipes.
 */
export function updateRecallSchedule(source: string, results: readonly RecallResult[], date: string): string {
  const changes = new Map<string, { before: ErrorLedgerEntry; after: ErrorLedgerEntry }>();
  for (const result of results) {
    const after = nextReview(result, date);
    if (!after || !result.pattern.due) continue;
    const key = textIdentity(after.concept);
    if (changes.has(key)) throw new Error(conflict);
    changes.set(key, { before: result.pattern.due, after });
  }
  if (!changes.size) return source;
  const eol = lineEnding(source);
  if (!eol || !parseDate(date, 'YYYY-MM-DD') || !parseProfile(source)) throw new Error(conflict);
  const bodyStart = frontmatterHeader(source)?.bodyStart;
  if (!bodyStart) throw new Error(conflict);
  const lines = source.slice(bodyStart).split(eol);
  const head = ledgerHeading(lines);
  const header = lines[head + 1]?.split('|').map((field) => field.trim().toLowerCase()).join('|');
  if (header !== '|concept|category|band|stage|count|last seen|next due|study note|' ||
      !/^\s*\|(?:\s*:?-{3,}:?\s*\|){8}\s*$/.test(lines[head + 2] ?? '')) throw new Error(conflict);

  const found = new Set<string>();
  for (let i = head + 3; i < lines.length; i++) {
    const row = lines[i]!;
    if (!row.trim().startsWith('|')) break;
    const cells = row.split(/(?<!\\)\|/);
    const key = textIdentity(cells[1] ?? '');
    const change = changes.get(key);
    if (!change) continue;
    const { before, after } = change;
    if (found.has(key) || cells.length !== 10 || cells[4]?.trim() !== String(before.stage) ||
        cells[5]?.trim() !== String(before.count) || cells[6]?.trim() !== before.lastSeen ||
        cells[7]?.trim() !== before.nextDue || cells[2]?.trim() !== before.category ||
        cells[3]?.trim() !== before.band) throw new Error(conflict);
    found.add(key);
    for (const [index, value] of [[4, String(after.stage)], [6, after.lastSeen], [7, after.nextDue]] as const) {
      cells[index] = cells[index]!.replace(/^(\s*).*?(\s*)$/, (_, left, right) => left + value + right);
    }
    lines[i] = cells.join('|');
  }
  if (found.size !== changes.size) throw new Error(conflict);
  return source.slice(0, bodyStart) + lines.join(eol);
}
