import {
  buildRichStudyNoteProposal,
  countWords,
  findIssueQuoteRange,
  normalizeLedgerCategory,
  type CefrBand,
  type FeedbackIssue,
  type StudyNoteProposal,
} from '../../lib/language';
import { textIdentity } from '../../lib/text';

export function stripRawBackticks(raw: string): string {
  return raw.replace(/`([^`]+)`/g, '$1');
}

export interface EssayStats {
  words: number;
  errorCount: number;
  strengthCount: number;
  errorsPer100w: string;
  focusLabels: string[];
}

const SHORT_CATEGORY_LABEL: Readonly<Record<string, string>> = {
  grammar: 'grammar',
  collocation: 'word pairs',
  lexis: 'word choice',
  register: 'tone',
};

/**
 * Computes calm, scannable header pill statistics matching the reviewed-essay card layout
 * (`190 words · 5 errors · 2.6 / 100w · focus: articles, word pairs`).
 */
export function computeEssayStats(text: string, issues: readonly FeedbackIssue[]): EssayStats {
  const words = countWords(text);
  const errors = issues.filter((issue) => issue.category !== 'strength');
  const strengthCount = issues.length - errors.length;
  const errorCount = errors.length;
  const rate = words > 0 ? (errorCount / words) * 100 : 0;
  const errorsPer100w = rate === 0 ? '0' : rate < 10 ? rate.toFixed(1) : rate.toFixed(1);

  // Rank focus tags by frequency (prefer concise concept tags when repeating, fallback to categories).
  const counts = new Map<string, { label: string; n: number }>();
  for (const issue of errors) {
    const raw = (issue.concept || SHORT_CATEGORY_LABEL[issue.category] || issue.category)
      .replace(/\s*\([^)]*\)/g, '')
      .trim();
    const label = raw.length <= 24 ? raw.toLowerCase() : (SHORT_CATEGORY_LABEL[issue.category] ?? issue.category);
    const key = textIdentity(label);
    const prev = counts.get(key);
    if (prev) prev.n += 1;
    else counts.set(key, { label, n: 1 });
  }
  const focusLabels = [...counts.values()]
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .slice(0, 2)
    .map((entry) => entry.label);

  return {
    words,
    errorCount,
    strengthCount,
    errorsPer100w,
    focusLabels,
  };
}

export type ProseSegment =
  | {
      kind: 'text';
      key: string;
      text: string;
    }
  | {
      kind: 'issue';
      key: string;
      text: string;
      issueId: string;
      issue: FeedbackIssue;
      index: number;
    };

/**
 * Disambiguates a brand-new note path against existing vault paths and loaded note texts
 * (`Foo.md` -> `Foo (2).md` -> `Foo (3).md`) so a new exercise or assessment never
 * collides with or overwrites an existing note.
 */
export function disambiguateNewNotePath(
  basePath: string,
  filePaths: readonly string[],
  texts: ReadonlyMap<string, string>,
): string {
  const exists = (candidate: string): boolean => {
    if (texts.has(candidate)) return true;
    const lower = candidate.toLowerCase();
    for (const key of texts.keys()) {
      if (key.toLowerCase() === lower) return true;
    }
    return filePaths.some((p) => p.toLowerCase() === lower);
  };

  if (!exists(basePath)) return basePath;
  const stem = basePath.replace(/\.md$/i, '');
  let counter = 2;
  let candidate = `${stem} (${counter}).md`;
  while (exists(candidate) && counter < 500) {
    counter += 1;
    candidate = `${stem} (${counter}).md`;
  }
  return candidate;
}

export function feedbackIssueId(issue: FeedbackIssue, index: number): string {
  const custom = issue.id?.trim();
  if (custom) return custom;
  return `issue-${index}-${issue.category}-${Math.max(1, Math.floor(issue.occurrence || 1))}`;
}

interface ResolvedSpan {
  start: number;
  end: number;
  issueId: string;
  issue: FeedbackIssue;
  index: number;
}

/**
 * Splits untouched learner prose into plain text runs and non-overlapping interactive
 * highlight spans. Corrective spans (`grammar`, `collocation`, `lexis`, `register`) claim
 * character intervals before broad `strength` sentences so an overlapping praise sentence
 * never swallows a specific error highlight inside it.
 */
export function buildProseSegments(
  responseText: string,
  issues: readonly FeedbackIssue[],
): ProseSegment[] {
  if (!responseText) return [];
  if (issues.length === 0) {
    return [{ kind: 'text', key: 'text-0', text: responseText }];
  }

  const candidates: ResolvedSpan[] = [];
  issues.forEach((issue, index) => {
    const issueId = feedbackIssueId(issue, index);
    const directRange =
      issue.range &&
      issue.range[0] >= 0 &&
      issue.range[1] > issue.range[0] &&
      issue.range[1] <= responseText.length
        ? issue.range
        : findIssueQuoteRange(responseText, issue.exactQuote, issue.occurrence);
    if (!directRange) return;
    candidates.push({
      start: directRange[0],
      end: directRange[1],
      issueId,
      issue,
      index,
    });
  });

  if (candidates.length === 0) {
    return [{ kind: 'text', key: 'text-0', text: responseText }];
  }

  // Prioritize specific corrective spans over broad strength spans, then earlier offsets and tighter spans.
  const priorityOrder = [...candidates].sort((a, b) => {
    const aStrength = a.issue.category === 'strength' ? 1 : 0;
    const bStrength = b.issue.category === 'strength' ? 1 : 0;
    if (aStrength !== bStrength) return aStrength - bStrength;
    if (a.start !== b.start) return a.start - b.start;
    return a.end - a.start - (b.end - b.start);
  });

  const accepted: ResolvedSpan[] = [];
  for (const candidate of priorityOrder) {
    const overlaps = accepted.some(
      (existing) => candidate.start < existing.end && candidate.end > existing.start,
    );
    if (!overlaps) {
      accepted.push(candidate);
    }
  }

  accepted.sort((a, b) => a.start - b.start);

  const segments: ProseSegment[] = [];
  let cursor = 0;
  for (const span of accepted) {
    if (span.start > cursor) {
      segments.push({
        kind: 'text',
        key: `text-${cursor}`,
        text: responseText.slice(cursor, span.start),
      });
    }
    segments.push({
      kind: 'issue',
      key: `span-${span.issueId}-${span.start}`,
      text: responseText.slice(span.start, span.end),
      issueId: span.issueId,
      issue: span.issue,
      index: span.index,
    });
    cursor = span.end;
  }

  if (cursor < responseText.length) {
    segments.push({
      kind: 'text',
      key: `text-${cursor}`,
      text: responseText.slice(cursor),
    });
  }

  return segments;
}

/**
 * Finds an AI-authored Study Note proposal for an issue or synthesizes a pre-filled
 * proposal ready for conscious learner review in `StudyNoteSheet`.
 */
export function buildProposalFromIssue(
  issue: FeedbackIssue,
  fallbackBand: CefrBand,
  proposals: readonly StudyNoteProposal[] = [],
  sourceLessonPath?: string,
): StudyNoteProposal {
  const desiredTitle = (issue.suggestedStudyNoteTitle?.trim() || issue.concept.trim() || 'Study Note').trim();
  const desiredKey = textIdentity(desiredTitle);
  const conceptKey = textIdentity(issue.concept);

  const matched = proposals.find((proposal) => {
    const pKey = textIdentity(proposal.title);
    return (pKey && pKey === desiredKey) || (pKey && pKey === conceptKey);
  });

  return buildRichStudyNoteProposal({
    title: desiredTitle,
    category: normalizeLedgerCategory(issue.category),
    cefr: issue.band ?? fallbackBand,
    corePrinciple: issue.explanation.trim(),
    ...(issue.exactQuote.trim() ? { learnerOriginal: issue.exactQuote.trim() } : {}),
    ...(issue.replacement?.trim() ? { learnerRevised: issue.replacement.trim() } : {}),
    ...(issue.noticingCue?.trim() ? { noticingCue: issue.noticingCue.trim() } : {}),
    ...(sourceLessonPath ? { sourceLessonPath } : {}),
    ...(matched ? { existingProposal: matched } : {}),
  });
}
