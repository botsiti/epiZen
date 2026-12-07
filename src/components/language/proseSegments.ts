import {
  findIssueQuoteRange,
  normalizeLedgerCategory,
  type CefrBand,
  type ContrastPair,
  type FeedbackIssue,
  type StudyNoteProposal,
} from '../../lib/language';
import { textIdentity } from '../../lib/text';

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

  if (matched) {
    return {
      ...matched,
      ...(matched.learnerOriginal ? {} : issue.exactQuote ? { learnerOriginal: issue.exactQuote } : {}),
      ...(matched.learnerRevised ? {} : issue.replacement ? { learnerRevised: issue.replacement } : {}),
      ...(matched.sourceLessonPath
        ? {}
        : sourceLessonPath
          ? { sourceLessonPath }
          : {}),
    };
  }

  const pairs: ContrastPair[] = [];
  if (issue.exactQuote.trim() && issue.replacement?.trim()) {
    pairs.push({
      incorrect: issue.exactQuote.trim(),
      correct: issue.replacement.trim(),
      note: 'from today’s draft',
    });
  } else {
    pairs.push({
      incorrect: '',
      correct: '',
    });
  }

  const cues: string[] = [];
  if (issue.noticingCue?.trim()) {
    cues.push(issue.noticingCue.trim());
  }
  cues.push(`Write one original sentence applying ${desiredTitle} to your current work or studies.`);

  return {
    title: desiredTitle,
    category: normalizeLedgerCategory(issue.category),
    cefr: issue.band ?? fallbackBand,
    corePrinciple:
      issue.explanation.trim() ||
      `Focus pattern for ${desiredTitle} (${issue.band ?? fallbackBand}).`,
    ...(issue.exactQuote.trim() ? { learnerOriginal: issue.exactQuote.trim() } : {}),
    ...(issue.replacement?.trim() ? { learnerRevised: issue.replacement.trim() } : {}),
    contrastPairs: pairs,
    practiceCues: cues,
    ...(sourceLessonPath ? { sourceLessonPath } : {}),
  };
}
