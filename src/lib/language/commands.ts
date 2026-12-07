import type { LanguageCommandIntent, PracticeMode } from './types';

const COMMAND_PREFIX = /^\/(language|english)(?:\s+([\s\S]*))?$/i;

const PLACEMENT_RE =
  /^(?:test|placement(?:\s+test)?|level(?:\s+test|\s+check)?|diagnostic|assess(?:ment)?)$/i;

const CURRICULUM_RE = /^(?:today|curriculum|plan|daily|studio|open)$/i;

const CHECK_RE = /^(?:check|review|grade|evaluate)(?:\s+([\s\S]+))?$/i;

function stripTopicLeadIn(raw: string): string {
  return raw
    .trim()
    .replace(/^[:—–-]\s*/, '')
    .replace(
      /^(?:please\s+)?(?:let['’]?s\s+|can\s+we\s+|i\s+want\s+to\s+|i['’]?d\s+like\s+to\s+)?(?:do\s+|have\s+|create\s+|make\s+|start\s+|practice\s+)?/i,
      '',
    )
    .replace(
      /^(?:write|draft|compose)\s+(?:an?\s+|some\s+)?(?:short\s+|analytical\s+|formal\s+)?(?:essay|article|text|paragraph|piece|response|note)\s+(?:about|on|regarding|concerning)\s+/i,
      '',
    )
    .replace(/^(?:write|draft|talk|speak)\s+(?:about|on|regarding)\s+/i, '')
    .replace(
      /^(?:an?\s+)?(?:short\s+|analytical\s+|formal\s+)?(?:essay|exercise|drill|practice|prompt|session|topic)\s+(?:about|on|for|in)\s+/i,
      '',
    )
    .replace(/^(?:about|on|for)\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.?!]+$/, '')
    .trim();
}

/**
 * Extracts `{ mode, topic }` from a natural-language exercise request (with or without a slash prefix),
 * e.g. `"let's write an essay about the future of AI"` -> `{ mode: 'writing', topic: 'the future of AI' }`.
 */
export function parseCustomExerciseRequest(rawRequest: string): { mode: PracticeMode; topic: string } {
  const trimmed = rawRequest.trim();
  if (!trimmed) return { mode: 'writing', topic: '' };

  const explicitMode = /^(writing|essay|grammar|vocabulary|vocab|lexis|collocations?|speaking|speak|pronunciation)(?:\b|[:—–-])([\s\S]*)$/i.exec(
    trimmed,
  );
  if (explicitMode) {
    const head = (explicitMode[1] ?? '').toLowerCase();
    const tail = stripTopicLeadIn(explicitMode[2] ?? '');
    if (head === 'grammar') return { mode: 'grammar', topic: tail };
    if (head === 'vocabulary' || head === 'vocab' || head === 'lexis' || head.startsWith('collocation')) {
      return { mode: 'vocabulary', topic: tail };
    }
    if (head === 'speaking' || head === 'speak' || head === 'pronunciation') {
      return { mode: 'speaking', topic: tail };
    }
    return { mode: 'writing', topic: tail };
  }

  if (/\b(?:speak(?:ing)?|talk(?:ing)?\s+about|oral|dictat(?:e|ion)|cue\s+card)\b/i.test(trimmed)) {
    const cleaned = trimmed
      .replace(/^(?:please\s+)?(?:let['’]?s\s+)?(?:practice\s+)?speaking(?:\s+(?:about|on))?\s*/i, '')
      .trim();
    return { mode: 'speaking', topic: stripTopicLeadIn(cleaned) };
  }

  if (/\b(?:grammar|tense|tenses|conditionals?|inversion|subjunctive|clauses?|passive\s+voice)\b/i.test(trimmed) && !/\b(?:essay|write|article)\b/i.test(trimmed)) {
    return { mode: 'grammar', topic: stripTopicLeadIn(trimmed) };
  }

  if (/\b(?:vocab(?:ulary)?|collocations?|idioms?|phrasal\s+verbs?|lexis)\b/i.test(trimmed) && !/\b(?:essay|write|article)\b/i.test(trimmed)) {
    return { mode: 'vocabulary', topic: stripTopicLeadIn(trimmed) };
  }

  return {
    mode: 'writing',
    topic: stripTopicLeadIn(trimmed),
  };
}

/**
 * Parses `/language` and `/english` slash commands from Spike or the Language Studio command bar.
 * Returns `undefined` when `input` is not a `/language` or `/english` command.
 */
export function parseLanguageCommand(input: string): LanguageCommandIntent | undefined {
  const trimmed = input.trim();
  const match = COMMAND_PREFIX.exec(trimmed);
  if (!match) return undefined;

  const command = (match[1] ?? 'language').toLowerCase() as 'language' | 'english';
  let rest = (match[2] ?? '').trim();

  // `/language english ...` normalizes to targeting English with the remainder.
  if (command === 'language' && /^english(?:\b|\s)/i.test(rest)) {
    rest = rest.replace(/^english\b\s*/i, '').trim();
  }

  if (!rest || CURRICULUM_RE.test(rest)) {
    return {
      kind: 'curriculum',
      command,
      language: 'english',
    };
  }

  if (PLACEMENT_RE.test(rest)) {
    return {
      kind: 'placement',
      command,
      language: 'english',
    };
  }

  const checkMatch = CHECK_RE.exec(rest);
  if (checkMatch) {
    const target = checkMatch[1]?.trim();
    return {
      kind: 'check',
      command,
      language: 'english',
      ...(target ? { target } : {}),
    };
  }

  const { mode, topic } = parseCustomExerciseRequest(rest);
  return {
    kind: 'exercise',
    command,
    language: 'english',
    mode,
    topic,
    rawRequest: rest,
  };
}
