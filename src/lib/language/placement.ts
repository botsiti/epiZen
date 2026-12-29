import {
  CEFR_BAND_NAMES,
  CEFR_BANDS,
  cefrBandFromIndex,
  cefrBandRank,
  defaultIndexForBand,
  shiftCefrBand,
  type CefrBand,
  type ErrorLedgerEntry,
  type FeedbackIssue,
  type LanguageProfile,
  type LessonFeedback,
  type PlacementItem,
  type PlacementResult,
  type PlacementRoute,
  type PlacementSkill,
  type PlacementSkillBreakdown,
  type PlacementWritingPrompt,
  type SkillScore,
} from './types';

export const PLACEMENT_ITEMS: readonly PlacementItem[] = [
  {
    id: 'A1-G',
    band: 'A1',
    skill: 'grammar',
    stem: '"Where ___ your brother work?" — "In a small café near the station."',
    options: ['is', 'do', 'does', 'are'],
    correctIndex: 2,
    concept: 'Present Simple Auxiliaries',
    category: 'Grammar',
    constructDescription: 'Present simple 3rd-person auxiliary',
  },
  {
    id: 'A1-V',
    band: 'A1',
    skill: 'vocabulary',
    stem: '"I usually ___ breakfast at seven o\'clock before I leave home."',
    options: ['have', 'do', 'go', 'take'],
    correctIndex: 0,
    concept: 'Everyday Verb Phrases',
    category: 'Collocation',
    constructDescription: 'Basic daily-routine verb collocations',
  },
  {
    id: 'A1-R',
    band: 'A1',
    skill: 'reading',
    stem: 'Notice: "Library closed Sunday. Open Monday–Saturday, 9:00–18:00." When can you borrow a book?',
    options: ['Sunday morning', 'Tuesday afternoon', 'Every evening at 20:00', 'Only on Mondays'],
    correctIndex: 1,
    concept: 'Basic Factual Scanning',
    category: 'Register',
    constructDescription: 'Scanning concrete time/day notices',
  },
  {
    id: 'A2-G',
    band: 'A2',
    skill: 'grammar',
    stem: '"We ___ walking home when it suddenly started to rain."',
    options: ['did', 'are', 'have', 'were'],
    correctIndex: 3,
    concept: 'Past Continuous vs Simple Past',
    category: 'Grammar',
    constructDescription: 'Past continuous background framing',
  },
  {
    id: 'A2-V',
    band: 'A2',
    skill: 'vocabulary',
    stem: '"I missed the early train, so I had to ___ a taxi to the airport."',
    options: ['make', 'take', 'bring', 'carry'],
    correctIndex: 1,
    concept: 'Transport & Travel Collocations',
    category: 'Collocation',
    constructDescription: 'Transport collocations',
  },
  {
    id: 'A2-R',
    band: 'A2',
    skill: 'reading',
    stem: 'Email: "Hi Sam, I can\'t make Tuesday\'s meeting after all—could we move it to Thursday afternoon?" Why is Alex writing?',
    options: [
      'To cancel the project',
      'To reschedule their meeting',
      'To invite Sam to dinner',
      "To ask for Thursday's notes",
    ],
    correctIndex: 1,
    concept: 'Everyday Pragmatics',
    category: 'Register',
    constructDescription: 'Pragmatic intent in routine correspondence',
  },
  {
    id: 'B1-G',
    band: 'B1',
    skill: 'grammar',
    stem: '"She ___ in Lisbon since 2021, and she still loves the neighborhood."',
    options: ['lives', 'lived', 'has lived', 'is living'],
    correctIndex: 2,
    concept: 'Present Perfect Duration',
    category: 'Grammar',
    constructDescription: 'Present perfect with since duration',
  },
  {
    id: 'B1-V',
    band: 'B1',
    skill: 'vocabulary',
    stem: '"If we double-check the figures now, we won\'t ___ careless mistakes later."',
    options: ['do', 'make', 'build', 'take'],
    correctIndex: 1,
    concept: 'Make vs Do Collocations',
    category: 'Collocation',
    constructDescription: 'Make vs do core collocations',
  },
  {
    id: 'B1-R',
    band: 'B1',
    skill: 'reading',
    stem: '"While the documentary moves slowly at first, its final twenty minutes make it well worth watching." What is the reviewer\'s overall opinion?',
    options: [
      'Only watch the first 20 minutes',
      'It is too slow to enjoy',
      'Despite a slow start, he recommends it',
      'It should have been twenty minutes longer',
    ],
    correctIndex: 2,
    concept: 'Concessive Clauses',
    category: 'Discourse',
    constructDescription: 'Concession & overall stance',
  },
  {
    id: 'B2-G',
    band: 'B2',
    skill: 'grammar',
    stem: '"If the team ___ the backup server last week, yesterday\'s outage wouldn\'t have happened."',
    options: ['tested', 'would test', 'has tested', 'had tested'],
    correctIndex: 3,
    concept: 'Counterfactual Conditionals',
    category: 'Grammar',
    constructDescription: 'Third conditional counterfactuals',
  },
  {
    id: 'B2-V',
    band: 'B2',
    skill: 'vocabulary',
    stem: '"After months of failed prototypes, the lab finally ___ a major breakthrough."',
    options: ['did', 'made', 'formed', 'took'],
    correctIndex: 1,
    concept: 'Make vs Do Collocations',
    category: 'Collocation',
    constructDescription: 'Abstract achievement collocations',
  },
  {
    id: 'B2-R',
    band: 'B2',
    skill: 'reading',
    stem: 'Which sentence is most appropriate in a formal report to a client?',
    options: [
      'Lots of bugs popped up last month.',
      'We messed up the timeline a bit.',
      'Several integration delays affected the Q3 schedule.',
      'You guys need to send the files ASAP.',
    ],
    correctIndex: 2,
    concept: 'Formal & Professional Register',
    category: 'Register',
    constructDescription: 'Formal vs colloquial register control',
  },
  {
    id: 'C1-G',
    band: 'C1',
    skill: 'grammar',
    stem: '"Seldom ___ such a coherent synthesis of empirical data and historical context."',
    options: ['one encounters', 'we have encountered', 'does one encounter', 'is encountering'],
    correctIndex: 2,
    concept: 'Negative Inversion',
    category: 'Grammar',
    constructDescription: 'Subject–auxiliary inversion after negative adverbials',
  },
  {
    id: 'C1-V',
    band: 'C1',
    skill: 'vocabulary',
    stem: '"New coastal wetlands were planted to ___ the impact of seasonal storm surges."',
    options: ['mitigate', 'aggravate', 'evade', 'abstain'],
    correctIndex: 0,
    concept: 'Academic Hedging & Precision Verbs',
    category: 'Lexis',
    constructDescription: 'Formal verb precision & semantic nuance',
  },
  {
    id: 'C1-R',
    band: 'C1',
    skill: 'reading',
    stem: '"The committee\'s proposal is admirably ambitious, though conspicuously silent on how the recurrent costs will be funded." The author implies the proposal is:',
    options: [
      'Ready for immediate approval',
      'Visionary in scope but financially incomplete',
      'Entirely lacking in ambition',
      'Overly focused on minor budget details',
    ],
    correctIndex: 1,
    concept: 'Pragmatic Hedging & Critique',
    category: 'Register',
    constructDescription: 'Qualified critique & implicature',
  },
  {
    id: 'C2-G',
    band: 'C2',
    skill: 'grammar',
    stem: '"___ the regulator to tighten capital requirements next quarter, smaller lenders would face immediate consolidation."',
    options: ['Should', 'Had', 'Were', 'Supposing'],
    correctIndex: 2,
    concept: 'Subjunctive & Formal Conditionals',
    category: 'Grammar',
    constructDescription: 'Inverted subjunctive Were + S + to-infinitive',
  },
  {
    id: 'C2-V',
    band: 'C2',
    skill: 'vocabulary',
    stem: '"Her outwardly conciliatory keynote ___ a fierce determination to overhaul the board."',
    options: ['belied', 'betrayed to', 'colluded', 'forestalled'],
    correctIndex: 0,
    concept: 'C2 Lexical Nuance',
    category: 'Lexis',
    constructDescription: 'High-register lexical nuance (belie vs betray)',
  },
  {
    id: 'C2-R',
    band: 'C2',
    skill: 'reading',
    stem: '"To call the three-hour onboarding form \'streamlined\' requires an unusually generous elasticity of definition." The tone of this remark is:',
    options: ['Enthusiastically supportive', 'Neutrally descriptive', 'Dryly ironic', 'Urgently alarmed'],
    correctIndex: 2,
    concept: 'Stylistic Irony & Tone',
    category: 'Register',
    constructDescription: 'Irony, understatement & stylistic register',
  },
];

export const PLACEMENT_ITEMS_BY_ID: ReadonlyMap<string, PlacementItem> = new Map(
  PLACEMENT_ITEMS.map((item) => [item.id, item]),
);

export function getPlacementItem(id: string): PlacementItem | undefined {
  return PLACEMENT_ITEMS_BY_ID.get(id);
}

export const STAGE_1_IDS = ['A2-G', 'A2-V', 'B1-G', 'B1-V', 'B1-R', 'B2-G'] as const;

export const STAGE_2_IDS_BY_ROUTE: Readonly<Record<PlacementRoute, readonly string[]>> = {
  foundation: ['A1-G', 'A1-V', 'A1-R', 'A2-R', 'B2-V', 'B2-R'],
  independent: ['A2-R', 'B2-V', 'B2-R', 'C1-G', 'C1-V', 'C1-R'],
  proficient: ['B2-V', 'B2-R', 'C1-G', 'C1-V', 'C1-R', 'C2-G', 'C2-V', 'C2-R'],
};

export const BASAL_IDS_BY_ROUTE: Readonly<Record<PlacementRoute, readonly string[]>> = {
  foundation: [],
  independent: ['A1-G', 'A1-V', 'A1-R'],
  proficient: ['A1-G', 'A1-V', 'A1-R', 'A2-R'],
};

export function getStage1Items(): PlacementItem[] {
  return STAGE_1_IDS.flatMap((id) => {
    const item = PLACEMENT_ITEMS_BY_ID.get(id);
    return item ? [item] : [];
  });
}

export function scoreStage1(answers: Readonly<Record<string, number>>): number {
  let score = 0;
  for (const id of STAGE_1_IDS) {
    const item = PLACEMENT_ITEMS_BY_ID.get(id);
    if (item && answers[id] === item.correctIndex) score += 1;
  }
  return score;
}

export function selectPlacementRoute(answersOrStage1Score: Readonly<Record<string, number>> | number): PlacementRoute {
  const score = typeof answersOrStage1Score === 'number' ? answersOrStage1Score : scoreStage1(answersOrStage1Score);
  if (score <= 2) return 'foundation';
  if (score <= 4) return 'independent';
  return 'proficient';
}

export function getStage2ItemsForRoute(route: PlacementRoute): PlacementItem[] {
  return STAGE_2_IDS_BY_ROUTE[route].flatMap((id) => {
    const item = PLACEMENT_ITEMS_BY_ID.get(id);
    return item ? [item] : [];
  });
}

/**
 * Selects the Stage 2 adaptive discrimination block and route ('foundation' | 'independent' | 'proficient')
 * from Stage 1 answers.
 */
export function selectStage2Items(answers: Readonly<Record<string, number>>): {
  route: PlacementRoute;
  stage1Score: number;
  items: PlacementItem[];
} {
  const stage1Score = scoreStage1(answers);
  const route = selectPlacementRoute(stage1Score);
  return {
    route,
    stage1Score,
    items: getStage2ItemsForRoute(route),
  };
}

export const PLACEMENT_WRITING_PROMPTS: readonly PlacementWritingPrompt[] = [
  {
    tier: 1,
    bandRange: 'A1–A2',
    targetBands: ['A1', 'A2'],
    minWords: 35,
    maxWords: 70,
    prompt:
      'Write a short message to a new English-speaking friend about your typical morning and one place in your city you enjoy visiting, and why.',
  },
  {
    tier: 2,
    bandRange: 'B1–B2',
    targetBands: ['B1', 'B2'],
    minWords: 90,
    maxWords: 150,
    prompt:
      'Many people say smartphones and instant notifications make deep work harder, while others find digital tools essential. Share your experience and argue whether technology helps or hurts your daily focus.',
  },
  {
    tier: 3,
    bandRange: 'C1–C2',
    targetBands: ['C1', 'C2'],
    minWords: 130,
    maxWords: 220,
    prompt:
      'As AI systems take over routine drafting and analysis, some argue human expertise will atrophy, while others believe standards of judgment and taste will rise. Evaluate both perspectives and defend a nuanced position.',
  },
];

export function selectWritingPrompt(
  bandOrTier: CefrBand | 1 | 2 | 3,
  tierOffset: -1 | 0 | 1 = 0,
): PlacementWritingPrompt {
  const baseTier: 1 | 2 | 3 =
    typeof bandOrTier === 'number'
      ? bandOrTier
      : bandOrTier === 'A1' || bandOrTier === 'A2'
        ? 1
        : bandOrTier === 'B1' || bandOrTier === 'B2'
          ? 2
          : 3;
  const clamped = Math.min(3, Math.max(1, baseTier + tierOffset)) as 1 | 2 | 3;
  return PLACEMENT_WRITING_PROMPTS[clamped - 1] ?? PLACEMENT_WRITING_PROMPTS[1]!;
}

function rawObjectiveBandAndIndex(totalScore: number): SkillScore {
  const s = Math.min(18, Math.max(0, Math.round(totalScore)));
  if (s <= 3) return { level: 'A1', index: 10 + s * 6 };
  if (s <= 6) return { level: 'A2', index: 28 + (s - 4) * 7 };
  if (s <= 9) return { level: 'B1', index: 46 + (s - 7) * 6 };
  if (s <= 12) return { level: 'B2', index: 62 + (s - 10) * 6 };
  if (s <= 15) return { level: 'C1', index: 78 + (s - 13) * 5 };
  return { level: 'C2', index: 91 + (s - 16) * 3 };
}

const BAND_CEILING_INDEX: Readonly<Record<CefrBand, number>> = {
  A1: 27,
  A2: 44,
  B1: 60,
  B2: 76,
  C1: 89,
  C2: 99,
};

function skillScoreFromCount(credited: number, maxRankAllowed: number): SkillScore {
  const s = Math.min(6, Math.max(0, Math.round(credited)));
  const raw: SkillScore =
    s <= 1
      ? { level: 'A1', index: 14 + s * 10 }
      : s === 2
        ? { level: 'A2', index: 36 }
        : s === 3
          ? { level: 'B1', index: 52 }
          : s === 4
            ? { level: 'B2', index: 68 }
            : s === 5
              ? { level: 'C1', index: 82 }
              : { level: 'C2', index: 94 };
  const rawRank = cefrBandRank(raw.level);
  if (rawRank <= maxRankAllowed) return raw;
  const cappedBand = CEFR_BANDS[Math.max(0, Math.min(CEFR_BANDS.length - 1, maxRankAllowed))] ?? 'A1';
  return { level: cappedBand, index: Math.min(raw.index, BAND_CEILING_INDEX[cappedBand]) };
}

const C1_MARKERS = [
  'whereas',
  'albeit',
  'nonetheless',
  'nevertheless',
  'provided that',
  'insofar as',
  'notwithstanding',
  'consequently',
  'conversely',
  'to the extent that',
];

const B1_B2_MARKERS = [
  'although',
  'however',
  'while',
  'therefore',
  'furthermore',
  'moreover',
  'despite',
  'unless',
  'even though',
  'in contrast',
];

const A2_MARKERS = ['because', 'when', 'before', 'after', 'since', 'so that'];

interface HeuristicPattern {
  regex: RegExp;
  category: FeedbackIssue['category'];
  concept: string;
  band: CefrBand;
  replace: (match: RegExpExecArray) => string;
  explanation: string;
  noticingCue: string;
}

export const DETERMINISTIC_PROSE_PATTERNS: readonly HeuristicPattern[] = [
  {
    // Passive forms such as “has been studied for years” can be correct.
    // Mark transitive verbs only when a following object suggests an active reading.
    regex: /\b(have|has)\s+been\s+(worked(?=\s+(?:as|well|hard|together)\b)|studied(?=\s+(?!(?:by|in|over|at|as|since|during|for|before|and|with|under|from|on|to|throughout|extensively|widely|carefully)\b)\w)|functioned|happened|occurred)\b/gi,
    category: 'grammar',
    concept: 'Present Perfect Continuous',
    band: 'B2',
    replace: (m) => {
      const form = m[2]?.toLowerCase();
      const progressive = form === 'studied' ? 'studying' : (form ?? 'worked').replace(/ed$/, '') + 'ing';
      return `${m[1] ?? 'have'} been ${progressive}`;
    },
    explanation: 'If the subject is doing the work, use have or has been + -ing. Use the participle for a passive meaning.',
    noticingCue: 'Who is doing the action? Subject = -ing. Someone else = -ed.',
  },
  {
    regex: /\b(do|did|does|doing|done)\s+((?:an?\s+)?(?:major\s+)?)(breakthrough|mistake|mistakes|decision|decisions|progress|effort)\b/gi,
    category: 'collocation',
    concept: 'Make vs Do Collocations',
    band: 'B1',
    replace: (m) => {
      const verb = (m[1] ?? 'do').toLowerCase();
      const mapped =
        verb === 'did'
          ? 'made'
          : verb === 'does'
            ? 'makes'
            : verb === 'doing'
              ? 'making'
              : verb === 'done'
                ? 'made'
                : 'make';
      const cap = (m[1] ?? '')[0] === (m[1] ?? '')[0]?.toUpperCase() ? mapped[0]!.toUpperCase() + mapped.slice(1) : mapped;
      const noun = m[3]?.toLowerCase();
      const modifier = m[2]?.includes('major') ? 'major ' : '';
      const article = noun === 'effort' && !modifier ? 'an ' :
        ['mistake', 'decision', 'breakthrough', 'effort'].includes(noun ?? '') ? 'a ' : '';
      return `${cap} ${article}${modifier}${m[3] ?? ''}`;
    },
    explanation: 'New results (mistake, decision, breakthrough) use make, not do.',
    noticingCue: 'Does something new exist afterward? Yes = make. Just a task = do.',
  },
  {
    regex: /\bimpact\s+to\b/gi,
    category: 'collocation',
    concept: 'Noun Preposition Collocations',
    band: 'B2',
    replace: () => 'impact on',
    explanation: 'When you mean an effect on something, the usual phrase is impact on.',
    noticingCue: 'Remember as one chunk: impact-on, effect-on, influence-on.',
  },
  {
    regex: /\bdepend(s|ed|ing)?\s+of\b/gi,
    category: 'collocation',
    concept: 'Verb Preposition Collocations',
    band: 'B1',
    replace: (m) => `depend${m[1] ?? ''} on`,
    explanation: 'Depend always pairs with on, never of.',
    noticingCue: 'Same family: depend on, rely on, count on.',
  },
  {
    regex: /\bmore\s+(faster|sadder|bigger|better|worse|easier|harder|smaller|older|younger|sad|fast|big)\b/gi,
    category: 'grammar',
    concept: 'Comparative Structures',
    band: 'A2',
    replace: (m) => {
      const w = (m[1] ?? '').toLowerCase();
      if (w === 'sad') return 'sadder';
      if (w === 'fast') return 'faster';
      if (w === 'big') return 'bigger';
      return m[1] ?? w;
    },
    explanation: 'Use the comparative form by itself here. For example, fast becomes faster.',
    noticingCue: '1 syllable = -er. 2+ syllables = more. Never both.',
  },
  {
    regex: /\b([Ii]n)\s+(USA|UK|United States|United Kingdom)\b/g,
    category: 'grammar',
    concept: 'Articles (a / an / the)',
    band: 'B1',
    replace: (m) => `${m[1] ?? 'in'} the ${m[2] ?? 'USA'}`,
    explanation: 'Countries with States or Kingdom always need "the".',
    noticingCue: 'Always say: the USA, the UK, the Netherlands.',
  },
  {
    regex: /\b(to|for|in)\s+the\s+society\b(?!\s+(?:that|which|we|you|of|they|in|where)\b)/gi,
    category: 'grammar',
    concept: 'Articles (a / an / the)',
    band: 'B1',
    replace: (m) => `${m[1] ?? 'for'} society`,
    explanation: 'Society in general does not take "the".',
    noticingCue: 'General concept (society, nature, life) → drop "the".',
  },
  {
    regex: /\b(informations|advices|equipments|feedbacks)\b/gi,
    category: 'grammar',
    concept: 'Countable vs Uncountable Nouns',
    band: 'B1',
    replace: (m) => (m[1] ?? '').slice(0, -1),
    explanation: 'Uncountable noun — it stays singular and never gets -s.',
    noticingCue: 'No -s on information, advice, feedback, research, equipment.',
  },
  {
    regex: /\bsince\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|many|several|a few)\s+(years?|months?|weeks?|days?|hours?)\b/gi,
    category: 'grammar',
    concept: 'Present Perfect Duration',
    band: 'B1',
    replace: (m) => `for ${m[1] ?? ''} ${m[2] ?? ''}`,
    explanation: 'Use "for" with a length of time. "Since" is only for a start point (since 2022).',
    noticingCue: 'How long = for. When it started = since.',
  },
  {
    regex: /\ba\s+lot\s+of\s+(big\s+)?(changes|things|problems|issues)\b/gi,
    category: 'register',
    concept: 'Formal & Professional Register',
    band: 'B2',
    replace: (m) => `substantial ${m[2] ?? 'shifts'}`,
    explanation: 'Swap casual "a lot of" for one sharper word in essays.',
    noticingCue: 'One precise word hits harder than "a lot of big...".',
  },
];

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function movingWindowTtr(words: string[], windowSize = 25): number {
  if (words.length === 0) return 0;
  if (words.length <= windowSize) {
    return new Set(words).size / words.length;
  }
  let sum = 0;
  const windows = words.length - windowSize + 1;
  for (let i = 0; i < windows; i += 1) {
    const slice = words.slice(i, i + windowSize);
    sum += new Set(slice).size / windowSize;
  }
  return sum / windows;
}

export function detectDeterministicIssues(text: string, targetBand: CefrBand): FeedbackIssue[] {
  const issues: FeedbackIssue[] = [];
  const targetRank = cefrBandRank(targetBand);
  for (const pattern of DETERMINISTIC_PROSE_PATTERNS) {
    if (pattern.category === 'register' && targetRank < cefrBandRank('B2')) continue;
    const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
    const seenQuotes = new Map<string, number>();
    let match = regex.exec(text);
    while (match !== null) {
      const exactQuote = match[0] ?? '';
      if (exactQuote) {
        const occ = (seenQuotes.get(exactQuote) ?? 0) + 1;
        seenQuotes.set(exactQuote, occ);
        issues.push({
          category: pattern.category,
          concept: pattern.concept,
          exactQuote,
          occurrence: occ,
          replacement: pattern.replace(match),
          explanation: pattern.explanation,
          noticingCue: pattern.noticingCue,
          band: pattern.band,
          suggestedStudyNoteTitle: pattern.concept,
          range: [match.index, match.index + exactQuote.length],
        });
      }
      if (issues.length >= 8) break;
      match = regex.exec(text);
    }
    if (issues.length >= 8) break;
  }

  // Detect one concrete strength sentence with contrastive/concessive framing if present.
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24 && s.length <= 180);
  const strongSentence = sentences.find((s) =>
    /\b(however|although|whereas|albeit|while|nonetheless|therefore|consequently)\b/i.test(s),
  );
  if (strongSentence) {
    const idx = text.indexOf(strongSentence);
    issues.push({
      category: 'strength',
      concept: 'Cohesion & Discourse Framing',
      exactQuote: strongSentence,
      occurrence: 1,
      explanation: 'Clear discourse transition linking contrasting ideas smoothly.',
      ...(idx >= 0 ? { range: [idx, idx + strongSentence.length] as [number, number] } : {}),
    });
  }

  return issues;
}

export function scoreWritingHeuristic(
  text: string,
  prompt: PlacementWritingPrompt,
  objectiveBand: CefrBand,
): { score: SkillScore; feedback?: LessonFeedback } {
  const trimmed = text.trim();
  const words = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'’-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const wordCount = words.length;
  const objRank = cefrBandRank(objectiveBand);

  if (wordCount < 8) {
    const fallbackBand = shiftCefrBand(objectiveBand, -1);
    return {
      score: { level: fallbackBand, index: defaultIndexForBand(fallbackBand) },
    };
  }

  const lower = trimmed.toLowerCase();
  const c1Count = C1_MARKERS.filter((m) => lower.includes(m)).length;
  const b2Count = B1_B2_MARKERS.filter((m) => lower.includes(m)).length;
  const a2Count = A2_MARKERS.filter((m) => lower.includes(m)).length;

  const sentences = trimmed
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const meanSentenceWords = sentences.length > 0 ? wordCount / sentences.length : wordCount;
  const mattr = movingWindowTtr(words, 25);

  const lengthRatio = Math.min(1.15, wordCount / Math.max(25, prompt.minWords));
  const issues = detectDeterministicIssues(trimmed, objectiveBand);
  const errorCount = issues.filter((i) => i.category !== 'strength').length;

  const rangeScore = Math.round(
    Math.min(96, Math.max(18, 24 + mattr * 52 + Math.min(18, c1Count * 8 + b2Count * 4 + a2Count * 2))),
  );
  const coherenceScore = Math.round(
    Math.min(
      96,
      Math.max(
        20,
        28 +
          Math.min(22, meanSentenceWords * 1.35) +
          Math.min(24, c1Count * 9 + b2Count * 5 + a2Count * 3) +
          Math.min(16, lengthRatio * 14),
      ),
    ),
  );
  const mechanicsPenalty = (/^[a-z]/.test(trimmed) ? 6 : 0) + (!/[.!?]["'”’)]*$/.test(trimmed) ? 5 : 0);
  const accuracyScore = Math.round(
    Math.min(
      95,
      Math.max(
        20,
        defaultIndexForBand(objectiveBand) + 6 - errorCount * 8 - mechanicsPenalty + (lengthRatio >= 0.8 ? 4 : -4),
      ),
    ),
  );
  const registerScore = Math.round(
    Math.min(
      95,
      Math.max(
        20,
        26 +
          mattr * 42 +
          c1Count * 8 +
          b2Count * 4 -
          (/\b(gonna|wanna|kinda|sorta|u|ur|asap|guys)\b/i.test(trimmed) && prompt.tier >= 2 ? 12 : 0),
      ),
    ),
  );

  const rawWritingIndex = Math.round((rangeScore + accuracyScore + coherenceScore + registerScore) / 4);
  const rawBand = cefrBandFromIndex(rawWritingIndex);
  const rawRank = cefrBandRank(rawBand);

  // Provisional writing band is bounded within ±1 band of the objective diagnostic band.
  const boundedRank = Math.min(objRank + 1, Math.max(objRank - 1, rawRank));
  const boundedBand = CEFR_BANDS[Math.max(0, Math.min(CEFR_BANDS.length - 1, boundedRank))] ?? objectiveBand;
  const boundedIndex =
    boundedRank === rawRank
      ? rawWritingIndex
      : boundedRank < rawRank
        ? BAND_CEILING_INDEX[boundedBand]
        : Math.max(rawWritingIndex, defaultIndexForBand(boundedBand) - 6);

  const feedback: LessonFeedback = {
    evaluationLabel: boundedBand,
    cefrEstimate: boundedBand,
    score: boundedIndex,
    rubric: {
      range: rangeScore,
      accuracy: accuracyScore,
      coherence: coherenceScore,
      register: registerScore,
    },
    summary:
      errorCount > 0
        ? `Provisional offline check (${wordCount} words): solid ${boundedBand} structure with ${errorCount} pattern${errorCount === 1 ? '' : 's'} to notice.`
        : `Provisional offline check (${wordCount} words): clear ${boundedBand} control across sentence structure and vocabulary.`,
    issues,
    studyNoteProposals: [],
    source: 'deterministic',
  };

  return {
    score: { level: boundedBand, index: boundedIndex },
    feedback,
  };
}

export interface ScorePlacementInput {
  answers: Readonly<Record<string, number>>;
  writingResponse?: string;
  writingTier?: 1 | 2 | 3;
  date: string;
  dailyGoalMinutes?: number;
  route?: PlacementRoute;
}

export function scorePlacement(input: ScorePlacementInput): PlacementResult {
  const route = input.route ?? selectPlacementRoute(input.answers);
  const administeredSet = new Set<string>([...STAGE_1_IDS, ...STAGE_2_IDS_BY_ROUTE[route]]);
  const basalSet = new Set<string>(BASAL_IDS_BY_ROUTE[route]);

  const bandCredited: Record<CefrBand, number> = { A1: 0, A2: 0, B1: 0, B2: 0, C1: 0, C2: 0 };
  const skillCredited: Record<PlacementSkill, number> = { grammar: 0, vocabulary: 0, reading: 0 };
  const missedBySkill: Record<PlacementSkill, PlacementItem[]> = { grammar: [], vocabulary: [], reading: [] };
  const allMissedAdministered: PlacementItem[] = [];

  for (const item of PLACEMENT_ITEMS) {
    const hasExplicitAnswer = Object.hasOwn(input.answers, item.id);
    const isCorrect = hasExplicitAnswer
      ? input.answers[item.id] === item.correctIndex
      : basalSet.has(item.id);

    if (isCorrect) {
      bandCredited[item.band] += 1;
      skillCredited[item.skill] += 1;
    } else if (hasExplicitAnswer || administeredSet.has(item.id)) {
      missedBySkill[item.skill].push(item);
      allMissedAdministered.push(item);
    }
  }

  const objectiveScore = Object.values(bandCredited).reduce((acc, n) => acc + n, 0);
  const rawObjective = rawObjectiveBandAndIndex(objectiveScore);
  const rawObjectiveRank = cefrBandRank(rawObjective.level);

  // Floor-Mastery Guard: cannot place at band L unless achieving >= 2/3 on every lower band L-1.
  let maxAllowedRank = 0;
  while (maxAllowedRank < CEFR_BANDS.length - 1) {
    const currentBand = CEFR_BANDS[maxAllowedRank]!;
    if (bandCredited[currentBand] >= 2) {
      maxAllowedRank += 1;
    } else {
      break;
    }
  }

  const effectiveObjectiveRank = Math.min(rawObjectiveRank, maxAllowedRank);
  const objectiveBand = CEFR_BANDS[effectiveObjectiveRank] ?? 'A1';
  const objectiveIndex =
    effectiveObjectiveRank < rawObjectiveRank
      ? Math.min(rawObjective.index, BAND_CEILING_INDEX[objectiveBand])
      : rawObjective.index;

  const writingPrompt = input.writingTier
    ? selectWritingPrompt(input.writingTier)
    : selectWritingPrompt(objectiveBand);
  const writingResponse = input.writingResponse ?? '';
  const writingEval = scoreWritingHeuristic(writingResponse, writingPrompt, objectiveBand);

  const grammarScore = skillScoreFromCount(skillCredited.grammar, effectiveObjectiveRank + 1);
  const vocabularyScore = skillScoreFromCount(skillCredited.vocabulary, effectiveObjectiveRank + 1);
  const readingScore = skillScoreFromCount(skillCredited.reading, effectiveObjectiveRank + 1);
  const writingScore = writingEval.score;

  const hasSubstantiveWriting = countWords(writingResponse) >= 15;
  const blendedIndex = hasSubstantiveWriting
    ? Math.round(objectiveIndex * 0.75 + writingScore.index * 0.25)
    : objectiveIndex;
  const rawOverallBand = cefrBandFromIndex(blendedIndex);
  const guardedOverallRank = Math.min(cefrBandRank(rawOverallBand), maxAllowedRank);
  const overallBand = CEFR_BANDS[guardedOverallRank] ?? objectiveBand;
  const overallIndex =
    guardedOverallRank < cefrBandRank(rawOverallBand)
      ? Math.min(blendedIndex, BAND_CEILING_INDEX[overallBand])
      : blendedIndex;
  const overall: SkillScore = { level: overallBand, index: overallIndex };

  const speakingBand = overallBand === 'A1' ? 'A1' : shiftCefrBand(overallBand, -1);
  const speakingScore: SkillScore = {
    level: speakingBand,
    index: Math.max(12, overallIndex - 12),
  };

  // Seed Error & Concept Ledger from missed administered items at <= placed level + 1 band,
  // plus any deterministic writing issues detected in the sample.
  const ledgerMap = new Map<string, ErrorLedgerEntry>();
  const maxSeedRank = Math.min(CEFR_BANDS.length - 1, guardedOverallRank + 1);

  for (const missed of allMissedAdministered) {
    if (cefrBandRank(missed.band) > maxSeedRank) continue;
    const existing = ledgerMap.get(missed.concept);
    if (existing) {
      existing.count += 1;
    } else {
      ledgerMap.set(missed.concept, {
        concept: missed.concept,
        category: missed.category,
        band: missed.band,
        stage: 1,
        count: 1,
        lastSeen: input.date,
        nextDue: input.date,
      });
    }
  }

  for (const issue of writingEval.feedback?.issues ?? []) {
    if (issue.category === 'strength') continue;
    const existing = ledgerMap.get(issue.concept);
    if (existing) {
      existing.count += 1;
    } else {
      ledgerMap.set(issue.concept, {
        concept: issue.concept,
        category:
          issue.category === 'collocation'
            ? 'Collocation'
            : issue.category === 'lexis'
              ? 'Lexis'
              : issue.category === 'register'
                ? 'Register'
                : 'Grammar',
        band: issue.band ?? overallBand,
        stage: 1,
        count: 1,
        lastSeen: input.date,
        nextDue: input.date,
      });
    }
  }

  const seededLedger = [...ledgerMap.values()];
  const breakdown: Record<PlacementSkill, PlacementSkillBreakdown> = {
    grammar: {
      skill: 'grammar',
      credited: skillCredited.grammar,
      max: 6,
      level: grammarScore.level,
      index: grammarScore.index,
      missedItemIds: missedBySkill.grammar.map((i) => i.id),
      missedConcepts: missedBySkill.grammar.map((i) => i.concept),
    },
    vocabulary: {
      skill: 'vocabulary',
      credited: skillCredited.vocabulary,
      max: 6,
      level: vocabularyScore.level,
      index: vocabularyScore.index,
      missedItemIds: missedBySkill.vocabulary.map((i) => i.id),
      missedConcepts: missedBySkill.vocabulary.map((i) => i.concept),
    },
    reading: {
      skill: 'reading',
      credited: skillCredited.reading,
      max: 6,
      level: readingScore.level,
      index: readingScore.index,
      missedItemIds: missedBySkill.reading.map((i) => i.id),
      missedConcepts: missedBySkill.reading.map((i) => i.concept),
    },
  };

  const priorityConcepts = seededLedger.slice(0, 3).map((entry) => entry.concept);
  const nextBand = shiftCefrBand(overallBand, 1);
  const summary =
    priorityConcepts.length > 0
      ? `Baseline ${overallBand} (${overallIndex}/100) across receptive and productive checks; priority growth areas are ${priorityConcepts.join(', ')}.`
      : `Strong ${overallBand} (${overallIndex}/100) control across grammar, lexis, and reading pragmatics; ready to stretch toward ${nextBand} ${CEFR_BAND_NAMES[nextBand]}.`;

  const activeFocusTargets =
    seededLedger.length > 0
      ? seededLedger.slice(0, 3).map((entry) => `Strengthen ${entry.concept} (${entry.category} · ${entry.band})`)
      : buildDefaultFocusTargets(overallBand);

  const profile: LanguageProfile = {
    language: 'en',
    languageName: 'English',
    overall,
    grammar: grammarScore,
    vocabulary: vocabularyScore,
    reading: readingScore,
    writing: writingScore,
    speaking: speakingScore,
    dailyGoalMinutes: input.dailyGoalMinutes ?? 20,
    lessonsCompleted: 0,
    assessedOn: input.date,
    focusSummary:
      priorityConcepts.length > 0
        ? `Priority gaps: ${priorityConcepts.map((c) => `**${c}**`).join(', ')}.`
        : `Consolidating **${overallBand} ${CEFR_BAND_NAMES[overallBand]}** and stretching toward **${nextBand} ${CEFR_BAND_NAMES[nextBand]}**.`,
    activeFocusTargets,
    fourStrands: {
      'meaning-focused-input': 0,
      'meaning-focused-output': 0,
      'language-focused-learning': 0,
      fluency: 0,
    },
    ledger: seededLedger,
  };

  return {
    date: input.date,
    route,
    evaluation: 'deterministic',
    objectiveScore,
    objectiveMax: 18,
    overall,
    grammar: grammarScore,
    vocabulary: vocabularyScore,
    reading: readingScore,
    writing: writingScore,
    speaking: speakingScore,
    breakdown,
    writingPrompt,
    writingResponse,
    ...(writingEval.feedback ? { writingFeedback: writingEval.feedback } : {}),
    summary,
    seededLedger,
    profile,
  };
}

function buildDefaultFocusTargets(band: CefrBand): string[] {
  switch (band) {
    case 'A1':
      return [
        'Build confident present-simple questions and daily routine verb phrases',
        'Connect short sentences using because, and, and but',
        'Practice 40–60 word everyday messages about familiar topics',
      ];
    case 'A2':
      return [
        'Contrast simple past events with past continuous background actions',
        'Use core transport, work, and daily collocations accurately',
        'Write clear 60–90 word emails and personal descriptions',
      ];
    case 'B1':
      return [
        'Stabilize present perfect duration (since / for) vs past simple',
        'Distinguish high-frequency make vs do collocations',
        'Frame balanced paragraphs with concessive clauses (although, while)',
      ];
    case 'B2':
      return [
        'Deploy counterfactual conditionals and aspectual precision in analytical prose',
        'Replace generic verbs with precise verb–noun academic collocations',
        'Practice spoken hedging and concessive transitions (whereas, despite)',
      ];
    case 'C1':
      return [
        'Master negative inversion and participle clauses in formal synthesis',
        'Calibrate academic hedging verbs (mitigate, underscore, qualify)',
        'Sustain nuanced register across multi-paragraph critiques',
      ];
    case 'C2':
      return [
        'Deploy formal subjunctive inversion and subtle pragmatic understatement',
        'Refine high-register lexical distinctions (belie, forestall, obviate)',
        'Adapt tone effortlessly across analytical, ironic, and executive registers',
      ];
  }
}

const STARTER_LEDGER_BY_BAND: Readonly<
  Record<CefrBand, readonly { concept: string; category: ErrorLedgerEntry['category']; band: CefrBand }[]>
> = {
  A1: [
    { concept: 'Present Simple Auxiliaries', category: 'Grammar', band: 'A1' },
    { concept: 'Everyday Verb Phrases', category: 'Collocation', band: 'A1' },
  ],
  A2: [
    { concept: 'Past Continuous vs Simple Past', category: 'Grammar', band: 'A2' },
    { concept: 'Transport & Travel Collocations', category: 'Collocation', band: 'A2' },
  ],
  B1: [
    { concept: 'Present Perfect Duration', category: 'Grammar', band: 'B1' },
    { concept: 'Make vs Do Collocations', category: 'Collocation', band: 'B1' },
  ],
  B2: [
    { concept: 'Counterfactual Conditionals', category: 'Grammar', band: 'B2' },
    { concept: 'Formal & Professional Register', category: 'Register', band: 'B2' },
  ],
  C1: [
    { concept: 'Negative Inversion', category: 'Grammar', band: 'C1' },
    { concept: 'Academic Hedging & Precision Verbs', category: 'Lexis', band: 'C1' },
  ],
  C2: [
    { concept: 'Subjunctive & Formal Conditionals', category: 'Grammar', band: 'C2' },
    { concept: 'C2 Lexical Nuance', category: 'Lexis', band: 'C2' },
  ],
};

export function starterConcepts(band: CefrBand): string[] {
  return STARTER_LEDGER_BY_BAND[band].map((item) => item.concept);
}

/**
 * Creates an immediate baseline `LanguageProfile` when a learner opts to set their CEFR level
 * manually on Day 1 instead of taking the diagnostic test.
 */
export function createManualProfile(band: CefrBand, date: string, dailyGoalMinutes = 20): LanguageProfile {
  const index = defaultIndexForBand(band);
  const speakingBand = band === 'A1' ? 'A1' : shiftCefrBand(band, -1);
  const nextBand = shiftCefrBand(band, 1);
  const starters = STARTER_LEDGER_BY_BAND[band];

  return {
    language: 'en',
    languageName: 'English',
    overall: { level: band, index },
    grammar: { level: band, index },
    vocabulary: { level: band, index },
    reading: { level: band, index: Math.min(98, index + 4) },
    writing: { level: band, index: Math.max(10, index - 2) },
    speaking: { level: speakingBand, index: Math.max(10, index - 10) },
    dailyGoalMinutes: Math.min(240, Math.max(5, Math.round(dailyGoalMinutes))),
    lessonsCompleted: 0,
    assessedOn: date,
    focusSummary: `Manual baseline set at **${band} ${CEFR_BAND_NAMES[band]}**, building toward **${nextBand} ${CEFR_BAND_NAMES[nextBand]}**.`,
    activeFocusTargets: buildDefaultFocusTargets(band),
    fourStrands: {
      'meaning-focused-input': 0,
      'meaning-focused-output': 0,
      'language-focused-learning': 0,
      fluency: 0,
    },
    ledger: starters.map((item) => ({
      concept: item.concept,
      category: item.category,
      band: item.band,
      stage: 1,
      count: 1,
      lastSeen: date,
      nextDue: date,
    })),
  };
}
