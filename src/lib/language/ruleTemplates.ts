import { textIdentity } from '../text';
import { findMatchingStudyNote } from './markdown';
import {
  normalizeLedgerCategory,
  type CefrBand,
  type ContrastPair,
  type LanguageLesson,
  type LanguageProfile,
  type LearnerMistakeExample,
  type LearnerMistakeSummary,
  type LedgerCategory,
  type StudyNoteProposal,
  type StudyNoteQuickCheck,
  type StudyNoteQuickRule,
  type StudyNoteSummary,
} from './types';

export interface RuleCardTemplate {
  title: string;
  aliases: readonly string[];
  category: LedgerCategory;
  cefr: CefrBand;
  memoryHook: string;
  corePrinciple: string;
  quickRules: readonly StudyNoteQuickRule[];
  contrastPairs: readonly ContrastPair[];
  watchOut: readonly string[];
  practiceCues: readonly string[];
  quickChecks: readonly StudyNoteQuickCheck[];
}

/**
 * Curated, minimalistic, ADHD-friendly visual rule templates keyed by concept and alias.
 * Each card aims to be scannable in ~5 seconds: one hook, short formula rows, sharp
 * Don't/Do pairs, key traps, and a 2-item tap recall check.
 */
export const RULE_CARD_TEMPLATES: readonly RuleCardTemplate[] = [
  {
    title: 'Make vs Do Collocations',
    aliases: ['make vs do', 'verb noun collocation', 'verb-noun-collocation', 'do vs make'],
    category: 'Collocation',
    cefr: 'B1',
    memoryHook: 'MAKE = create a result  ·  DO = perform a task',
    corePrinciple:
      'Use **make** when something new exists afterward (a mistake, decision, plan, breakthrough). Use **do** for activities, routines, and jobs.',
    quickRules: [
      {
        pattern: 'MAKE + result',
        meaning: 'You produce an outcome, choice, or reaction.',
        example: 'make a mistake, make a decision, make progress, make a breakthrough',
      },
      {
        pattern: 'DO + activity',
        meaning: 'Focus is on doing the task itself, not creating a thing.',
        example: 'do work, do research, do homework, do exercise',
      },
    ],
    contrastPairs: [
      { incorrect: 'do a mistake', correct: 'make a mistake', note: 'you created the error' },
      { incorrect: 'did a major breakthrough', correct: 'made a major breakthrough', note: 'new result' },
      { incorrect: 'make research', correct: 'do research', note: 'ongoing activity' },
      { incorrect: 'do a decision', correct: 'make a decision', note: 'choice outcome' },
    ],
    watchOut: [
      'Say **make an effort**, **make time**, and **make money** (not *do*).',
      'Say **do a favor**, **do business**, and **do your best** (not *make*).',
    ],
    practiceCues: [
      'Pause 1 second before *do*: does a new result exist after? Pick **make**.',
      'Write one real sentence using **make progress** or **make a decision**.',
    ],
    quickChecks: [
      {
        question: 'The lab finally ___ a major breakthrough.',
        options: ['made', 'did', 'took'],
        correctIndex: 0,
        why: 'A breakthrough is a new result → **make**.',
      },
      {
        question: 'I need to ___ some quick research first.',
        options: ['do', 'make', 'build'],
        correctIndex: 0,
        why: 'Research is an activity/task → **do**.',
      },
    ],
  },
  {
    title: 'Present Perfect Continuous',
    aliases: ['active vs passive present perfect progressive', 'have been verb-ing', 'active progressive'],
    category: 'Grammar',
    cefr: 'B2',
    memoryHook: 'have/has been + -ING = active  ·  + -ED = passive',
    corePrinciple:
      'Use **have/has been + verb-ing** when the subject started doing something in the past and is **still doing it**. Only use **been + past participle** when the subject receives the action.',
    quickRules: [
      {
        pattern: 'have / has + been + verb-ing',
        meaning: 'Active: the subject IS doing the ongoing work.',
        example: 'Scientists have been studying sleep for years.',
      },
      {
        pattern: 'have / has + been + verb-ed',
        meaning: 'Passive: something happens TO the subject.',
        example: 'Sleep has been studied for years.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'Researchers have been studied AI.',
        correct: 'Researchers have been studying AI.',
        note: 'researchers do the action',
      },
      {
        incorrect: 'Tools have been worked well lately.',
        correct: 'Tools have been working well lately.',
        note: 'active ongoing action',
      },
      {
        incorrect: 'This drug has been testing since 2020.',
        correct: 'This drug has been tested since 2020.',
        note: 'passive: drug receives test',
      },
    ],
    watchOut: [
      'Ask one question: **Who is doing it?** Subject = **-ing**. Someone else = **-ed**.',
      'Skip **-ing** with state verbs (*know, own, believe*): say *have known*, not *have been knowing*.',
    ],
    practiceCues: [
      'Name one skill you **have been practicing** this month.',
      'Check every *have been + -ed* in your draft: is the subject really passive?',
    ],
    quickChecks: [
      {
        question: 'Engineers ___ this bug since Monday.',
        options: ['have been tracking', 'have been tracked', 'were tracking'],
        correctIndex: 0,
        why: 'Engineers are doing the action right up to now → **have been tracking**.',
      },
      {
        question: 'The new bridge ___ for over two years.',
        options: ['has been planned', 'has been planning', 'have planning'],
        correctIndex: 0,
        why: 'A bridge cannot plan itself (passive) → **has been planned**.',
      },
    ],
  },
  {
    title: 'Articles (a / an / the)',
    aliases: ['articles', 'a vs an', 'definite article', 'the vs zero article', 'article usage'],
    category: 'Grammar',
    cefr: 'B1',
    memoryHook: 'A/AN = any one  ·  THE = the specific one  ·  Ø = in general',
    corePrinciple:
      'Use **a/an** to introduce any single countable thing for the first time. Use **the** when both reader and writer know **which exact one**. Use **no article** for general concepts and plural generalizations.',
    quickRules: [
      {
        pattern: 'a + consonant sound · an + vowel sound',
        meaning: 'Go by sound, not spelling.',
        example: 'a university (yoo-), an hour (our), a double-edged sword',
      },
      {
        pattern: 'the + specific / unique / plural country',
        meaning: 'Listener knows which one, or there is only one.',
        example: 'the USA, the UK, the other side, the weight comes back',
      },
      {
        pattern: 'Ø + abstract / general nouns',
        meaning: 'Talking about things in general? Drop "the".',
        example: 'problems for society, life is complex, dogs are loyal',
      },
    ],
    contrastPairs: [
      { incorrect: 'an double-edged sword', correct: 'a double-edged sword', note: 'd = consonant sound' },
      { incorrect: 'in USA', correct: 'in the USA', note: 'country with States / Kingdom' },
      { incorrect: 'problems for the society', correct: 'problems for society', note: 'general concept → no "the"' },
      { incorrect: 'second side of coin', correct: 'the other side of the coin', note: 'specific fixed phrase' },
    ],
    watchOut: [
      'Singular countable nouns hate being naked: say **a big problem**, never just *big problem*.',
      'Always use **the** with **the USA, the UK, the Netherlands, the internet, the same**.',
    ],
    practiceCues: [
      'Before hitting finish, scan every singular noun: does it have *a / an / the / my / this*?',
      'Before writing *the + abstract noun* (*society, nature, life*), ask: *Which specific one?* If none, cut *the*.',
    ],
    quickChecks: [
      {
        question: 'Almost 30% of adults in ___ USA have tried it.',
        options: ['the', 'a', '— (no article)'],
        correctIndex: 0,
        why: 'Plural/union country names (*USA, UK*) take **the**.',
      },
      {
        question: 'Social media creates new pressures for ___.',
        options: ['society', 'the society', 'a society'],
        correctIndex: 0,
        why: 'Society in general takes **no article**.',
      },
    ],
  },
  {
    title: 'Present Perfect Duration',
    aliases: ['present perfect since for', 'since vs for', 'present perfect vs present simple'],
    category: 'Grammar',
    cefr: 'B1',
    memoryHook: 'STARTED IN PAST + STILL TRUE = have/has + V3',
    corePrinciple:
      'English never uses present simple (*I live*) with **since** or **for** to show how long something has lasted. Always switch to **have/has + past participle** (or **been + -ing**).',
    quickRules: [
      {
        pattern: 'SINCE + start point',
        meaning: 'Pin a moment on the calendar.',
        example: 'since 2022, since Monday, since I moved here',
      },
      {
        pattern: 'FOR + length of time',
        meaning: 'Measure the total duration.',
        example: 'for three years, for two weeks, for a long time',
      },
    ],
    contrastPairs: [
      { incorrect: 'Elena lives in Porto since 2022.', correct: 'Elena has lived in Porto since 2022.', note: 'still lives there' },
      { incorrect: 'I work here since five years.', correct: 'I have worked here for five years.', note: 'for + length' },
    ],
    watchOut: [
      'If it is **finished** (e.g. *in 2020*, *yesterday*, *last year*), switch back to **past simple** (*lived*).',
      'Say **for 3 years**, never *since 3 years*.',
    ],
    practiceCues: [
      'Whenever you type **since**, double-check the verb before it has **have/has**.',
    ],
    quickChecks: [
      {
        question: 'She ___ in Berlin since 2021.',
        options: ['has lived', 'lives', 'is live'],
        correctIndex: 0,
        why: 'Past start + still true + *since* → **has lived**.',
      },
      {
        question: 'We have known each other ___ six years.',
        options: ['for', 'since', 'from'],
        correctIndex: 0,
        why: '*Six years* is a length of time → **for**.',
      },
    ],
  },
  {
    title: 'Counterfactual Conditionals',
    aliases: ['third conditional', 'conditional 3', 'if had would have'],
    category: 'Grammar',
    cefr: 'B2',
    memoryHook: 'IF + had V3  →  would (not) have + V3',
    corePrinciple:
      'Use the third conditional to replay an **unreal past** — something that did not happen, and the different result it would have caused.',
    quickRules: [
      {
        pattern: 'If + subject + had + V3',
        meaning: 'The past condition that never happened.',
        example: 'If the team had tested the backup...',
      },
      {
        pattern: 'subject + would (not) have + V3',
        meaning: 'The imaginary past result.',
        example: '...the migration would not have failed.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'If I would have known, I called you.',
        correct: 'If I had known, I would have called you.',
        note: 'never "would" inside the if-clause',
      },
      {
        incorrect: 'If they tested it, it would not fail.',
        correct: 'If they had tested it, it would not have failed.',
        note: 'past event → had + would have',
      },
    ],
    watchOut: [
      'Golden rule: **never put "would" right after "if"** in standard conditionals.',
      'For a past cause with a **present** result, mix it: *If I had slept earlier, I wouldn’t be tired now.*',
    ],
    practiceCues: [
      'Think of one tiny mistake this week and finish: *If I had ___, I would have ___.*',
    ],
    quickChecks: [
      {
        question: 'If we ___ earlier, we would have caught the train.',
        options: ['had left', 'would have left', 'left'],
        correctIndex: 0,
        why: 'The *if*-clause takes **had + V3**, never *would have*.',
      },
      {
        question: 'If she had checked the logs, the outage ___ lasted an hour.',
        options: ["wouldn't have", "won't have", "hadn't"],
        correctIndex: 0,
        why: 'The result clause takes **would(n’t) have + V3**.',
      },
    ],
  },
  {
    title: 'Comparative Structures',
    aliases: ['double comparative', 'comparatives', 'more faster', 'more sadder'],
    category: 'Grammar',
    cefr: 'A2',
    memoryHook: 'Short word = -ER  ·  Long word = MORE  ·  Never BOTH',
    corePrinciple:
      'Pick **either** **-er** (for short 1-syllable words) **or** **more** (for longer words). Stacking both (*more faster*, *more sadder*) is always a double comparative.',
    quickRules: [
      {
        pattern: '1 syllable → + -er',
        meaning: 'Short adjectives add -er (double final consonant in CVC words).',
        example: 'faster, sadder, bigger, easier',
      },
      {
        pattern: '2+ syllables → more + adj',
        meaning: 'Longer words use "more" with the base adjective.',
        example: 'more dangerous, more expensive, more natural',
      },
    ],
    contrastPairs: [
      { incorrect: 'more faster', correct: 'faster', note: 'short word → -er only' },
      { incorrect: 'a more sad side', correct: 'a sadder side', note: 'sad → sadder' },
      { incorrect: 'more better', correct: 'better', note: 'irregular → no "more"' },
    ],
    watchOut: [
      'Memorize the big 3 irregulars: **good → better**, **bad → worse**, **far → farther/further**.',
      'To say *a big difference*, use **much** (not *more*): **much faster**, **far sadder**.',
    ],
    practiceCues: [
      'Whenever you write **more**, check the next word: does it already end in **-er** or is it 1 syllable?',
    ],
    quickChecks: [
      {
        question: 'There is also a ___ side to this trend.',
        options: ['sadder', 'more sad', 'more sadder'],
        correctIndex: 0,
        why: '*Sad* is 1 syllable → **sadder** (double the d).',
      },
      {
        question: 'The morning train is ___ faster than driving.',
        options: ['much', 'more', 'very'],
        correctIndex: 0,
        why: 'Boost a comparative with **much / far**, never *more*.',
      },
    ],
  },
  {
    title: 'Concessive Clauses',
    aliases: ['although vs but', 'despite vs although', 'concession'],
    category: 'Grammar',
    cefr: 'B1',
    memoryHook: 'Pick ONE bridge: ALTHOUGH ... , ...   OR   ... , BUT ...',
    corePrinciple:
      '**Although** and **but** do the exact same job (showing contrast). Use one or the other — never put both in the same sentence.',
    quickRules: [
      {
        pattern: 'Although / Even though + clause',
        meaning: 'Followed by subject + verb. Comma separates the second half.',
        example: 'Although it was simple, it worked.',
      },
      {
        pattern: 'Despite / In spite of + noun / -ing',
        meaning: 'Followed by a noun phrase, not a full sentence.',
        example: 'Despite the delay, we launched on time.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'Although it rained, but we went out.',
        correct: 'Although it rained, we went out.',
        note: 'drop "but"',
      },
      {
        incorrect: 'Despite it was hard, I finished.',
        correct: 'Despite the difficulty, I finished.',
        note: 'despite + noun',
      },
    ],
    watchOut: [
      'Never write *despite of* — it is either **despite** OR **in spite of**.',
    ],
    practiceCues: [
      'If a sentence starts with **Although**, check the middle and cut any sneaky **but**.',
    ],
    quickChecks: [
      {
        question: 'Although the app was simple, ___ solved the problem.',
        options: ['it', 'but it', 'yet but it'],
        correctIndex: 0,
        why: '*Although* already signals contrast — never add *but*.',
      },
      {
        question: '___ the noise, she finished reading.',
        options: ['Despite', 'Although', 'Even though'],
        correctIndex: 0,
        why: '*The noise* is a noun phrase → **Despite**.',
      },
    ],
  },
  {
    title: 'Noun Preposition Collocations',
    aliases: ['impact on', 'effect on', 'influence on', 'noun preposition'],
    category: 'Collocation',
    cefr: 'B2',
    memoryHook: 'INFLUENCE nouns always land ON their target',
    corePrinciple:
      'Nouns that push, shape, or change something (**impact, effect, influence**) take **on**, not *to* or *for*.',
    quickRules: [
      {
        pattern: 'impact / effect / influence + ON',
        meaning: 'Use ON before the thing being affected.',
        example: 'a lasting impact on cities · an effect on sleep',
      },
      {
        pattern: 'solution / answer / key + TO',
        meaning: 'Resolution nouns point TO a problem.',
        example: 'the solution to the bug · the key to focus',
      },
    ],
    contrastPairs: [
      { incorrect: 'an impact to real estate', correct: 'an impact on real estate', note: 'impact → on' },
      { incorrect: 'a big effect to mood', correct: 'a big effect on mood', note: 'effect → on' },
    ],
    watchOut: [
      'As a **verb**, *affect* and *impact* take **no preposition**: *It affects sleep* (not *affects on sleep*).',
    ],
    practiceCues: [
      'Chunk them as one word in your head: **impact-on**, **effect-on**, **solution-to**.',
    ],
    quickChecks: [
      {
        question: 'Remote work has a lasting impact ___ cities.',
        options: ['on', 'to', 'at'],
        correctIndex: 0,
        why: 'Impact as a noun always takes **on**.',
      },
    ],
  },
  {
    title: 'Verb Preposition Collocations',
    aliases: ['depend on', 'rely on', 'depends on', 'verb preposition'],
    category: 'Collocation',
    cefr: 'B1',
    memoryHook: 'Trust / balance verbs stand ON something',
    corePrinciple:
      'Verbs of reliance (**depend, rely, count, focus**) always connect with **on** — never *of* or *from*.',
    quickRules: [
      {
        pattern: 'depend / rely / count / focus + ON',
        meaning: 'Picture resting weight ON a surface.',
        example: 'It depends on timing · rely on data · focus on one task',
      },
    ],
    contrastPairs: [
      { incorrect: 'depends of the supplier', correct: 'depends on the supplier', note: 'depend → on' },
      { incorrect: 'rely in your notes', correct: 'rely on your notes', note: 'rely → on' },
    ],
    watchOut: [
      'Other languages use *of / from* here (*зависит от*, *dépend de*) — English always uses **on**.',
    ],
    practiceCues: [
      'Say the pair together out loud once: *depends on, depends on, depends on*.',
    ],
    quickChecks: [
      {
        question: 'The launch date depends ___ the final test.',
        options: ['on', 'of', 'from'],
        correctIndex: 0,
        why: '*Depend* always pairs with **on**.',
      },
    ],
  },
  {
    title: 'Past Continuous vs Simple Past',
    aliases: ['past continuous', 'was doing when', 'interrupted past'],
    category: 'Grammar',
    cefr: 'A2',
    memoryHook: 'was/were -ING = movie playing  ·  V2 = sudden knock',
    corePrinciple:
      'Use **was/were + -ing** for the longer background scene, and **simple past** for the short event that interrupted it.',
    quickRules: [
      {
        pattern: 'was / were + verb-ing (background)',
        meaning: 'Already happening before the interruption.',
        example: 'I was walking through the park...',
      },
      {
        pattern: 'when + simple past (interruption)',
        meaning: 'The sudden action that cuts in.',
        example: '...when my phone rang.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'I walked home when it started raining.',
        correct: 'I was walking home when it started raining.',
        note: 'longer background action',
      },
    ],
    watchOut: [
      'Use **while** before the **-ing** action (*While I was walking...*) and **when** before the short action (*...when my phone rang*).',
    ],
    practiceCues: [
      'Picture the scene: which action had already started? That one gets **was/were + -ing**.',
    ],
    quickChecks: [
      {
        question: 'I ___ dinner when the lights went out.',
        options: ['was cooking', 'cooked', 'am cooking'],
        correctIndex: 0,
        why: 'Cooking was the background action in progress → **was cooking**.',
      },
    ],
  },
  {
    title: 'Past Perfect Sequencing',
    aliases: ['past perfect', 'had done before', 'by the time'],
    category: 'Grammar',
    cefr: 'B2',
    memoryHook: 'Past #1 (earlier) = HAD + V3  ·  Past #2 (later) = V2',
    corePrinciple:
      'When telling two past events out of order, put **had + past participle** on the one that finished **first**.',
    quickRules: [
      {
        pattern: 'By the time + V2, ... had + V3',
        meaning: 'Clearly marks what was already over before you arrived.',
        example: 'By the time we arrived, the talk had ended.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'When we got there, the film already started.',
        correct: 'When we got there, the film had already started.',
        note: 'film started earlier',
      },
    ],
    watchOut: [
      'If events are in plain order with *before/after*, simple past is often fine (*I ate, then left*). Use **had** when clarifying the earlier event.',
    ],
    practiceCues: [
      'Label your two past verbs #1 and #2. Verb #1 gets **had**.',
    ],
    quickChecks: [
      {
        question: 'By the time we arrived, the keynote ___.',
        options: ['had ended', 'ended', 'has ended'],
        correctIndex: 0,
        why: 'Ending happened *before* arriving → **had ended**.',
      },
    ],
  },
  {
    title: 'Negative Inversion',
    aliases: ['inversion', 'seldom rarely not only'],
    category: 'Grammar',
    cefr: 'C1',
    memoryHook: 'Negative word FIRST → flip like a question (Aux + Subject)',
    corePrinciple:
      'Putting a negative or limiting word at the start (**Seldom, Rarely, Never, Not only**) forces question word order right after it.',
    quickRules: [
      {
        pattern: 'Seldom / Rarely / Never + do/does/did/have + subject + verb',
        meaning: 'Flip auxiliary and subject for crisp formal emphasis.',
        example: 'Seldom does one see such clear pricing.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'Seldom one encounters such clarity.',
        correct: 'Seldom does one encounter such clarity.',
        note: 'insert "does" and use base verb',
      },
      {
        incorrect: 'Not only he wrote it, he edited it.',
        correct: 'Not only did he write it, he edited it.',
        note: 'did + base verb',
      },
    ],
    watchOut: [
      'After **does / did**, strip the *-s / -ed* off the main verb (*does encounter*, not *does encounters*).',
    ],
    practiceCues: [
      'Use inversion sparingly — once per essay gives maximum punch.',
    ],
    quickChecks: [
      {
        question: 'Seldom ___ such transparent cost data.',
        options: ['do we see', 'we see', 'we do see'],
        correctIndex: 0,
        why: 'Fronted *Seldom* flips to question order → **do we see**.',
      },
    ],
  },
  {
    title: 'Formal & Professional Register',
    aliases: ['register', 'formal register', 'academic tone', 'word choice'],
    category: 'Register',
    cefr: 'B2',
    memoryHook: 'Cut vague filler → pick ONE sharp verb or adjective',
    corePrinciple:
      'In essays and work memos, swap casual multi-word fillers (*a lot of, messed up, big thing*) for one precise word (*substantial, disrupted, major factor*).',
    quickRules: [
      {
        pattern: 'Casual phrasal → single sharp verb',
        meaning: 'Sounds calmer, shorter, and more credible.',
        example: 'messed up → disrupted · find out → discover · get → become / obtain',
      },
      {
        pattern: 'a lot of → exact quantifier',
        meaning: 'Show scale cleanly without sounding chatty.',
        example: 'a lot of problems → major challenges / numerous issues',
      },
    ],
    contrastPairs: [
      { incorrect: 'messed up the schedule', correct: 'disrupted the schedule', note: 'workplace tone' },
      { incorrect: 'a lot of big problems', correct: 'substantial challenges', note: 'crisper essay tone' },
    ],
    watchOut: [
      'Clear beats fancy: prefer **disrupted** or **caused**, not stiff thesaurus words you would never use.',
    ],
    practiceCues: [
      'In your final pass, circle *a lot of*, *thing*, *very*, and *get* — upgrade just two.',
    ],
    quickChecks: [
      {
        question: 'Supply delays ___ the Q3 release schedule.',
        options: ['disrupted', 'messed up', 'did bad to'],
        correctIndex: 0,
        why: 'One sharp verb (*disrupted*) fits professional writing best.',
      },
    ],
  },
  {
    title: 'Present Simple Auxiliaries',
    aliases: ['do vs does', 'third person singular', 'subject verb agreement'],
    category: 'Grammar',
    cefr: 'A1',
    memoryHook: 'he / she / it → DOES + bare verb (only ONE -s!)',
    corePrinciple:
      'In present simple questions and negatives with **he / she / it**, put the **-s** on **does**, and keep the main verb completely plain.',
    quickRules: [
      {
        pattern: 'Does + he/she/it + base verb?',
        meaning: 'Use "does" for one person or thing.',
        example: 'Where does your sister work?',
      },
      {
        pattern: "he/she/it + doesn't + base verb",
        meaning: "Never add a second -s after doesn't.",
        example: "Marco doesn't drink coffee at night.",
      },
    ],
    contrastPairs: [
      { incorrect: 'Where do your sister work?', correct: 'Where does your sister work?', note: 'sister = she → does' },
      { incorrect: "He doesn't drinks tea.", correct: "He doesn't drink tea.", note: 'only one -s!' },
    ],
    watchOut: [
      '**Does** steals the **-s** from the main verb — never write *does works*.',
    ],
    practiceCues: [
      'Spot *does / doesn’t*? Make sure the next verb has **no -s**.',
    ],
    quickChecks: [
      {
        question: 'Where ___ your sister work on Saturdays?',
        options: ['does', 'do', 'is'],
        correctIndex: 0,
        why: '*Your sister* = *she* → **does**.',
      },
    ],
  },
  {
    title: 'Spelling & Punctuation',
    aliases: ['spelling-punctuation', 'punctuation', 'comma splice', 'commas'],
    category: 'Grammar',
    cefr: 'B1',
    memoryHook: '2 full sentences = Period (.) OR , + and/but — never just a comma',
    corePrinciple:
      'Don’t glue two complete thoughts together with only a comma (or smash them after a semicolon without checking). Use a clean period, or a comma + connector (*and, but, so*).',
    quickRules: [
      {
        pattern: 'Clause 1. Clause 2.',
        meaning: 'Short sentences are cleaner and easier to read.',
        example: 'It helps you lose weight. Later, scientists found another use.',
      },
      {
        pattern: 'Clause 1, but / and / so + Clause 2.',
        meaning: 'Comma BEFORE the linking word joining two full clauses.',
        example: 'It was built for diabetes, but now it helps with weight loss.',
      },
    ],
    contrastPairs: [
      {
        incorrect: 'The world is not binary, it has shades of grey.',
        correct: 'The world is not binary. It has shades of grey.',
        note: 'fix comma splice with a period',
      },
    ],
    watchOut: [
      'Avoid starting formal essay sentences with casual **And** or **Actually** when a cleaner transition works.',
    ],
    practiceCues: [
      'Read your sentence out loud: wherever you take a full breath, check if you need a period.',
    ],
    quickChecks: [
      {
        question: 'The world is not ___ it has many shades of grey.',
        options: ['binary. It', 'binary, it', 'binary it'],
        correctIndex: 0,
        why: 'Two full sentences need a period (or `, and`), never just a comma.',
      },
    ],
  },
  {
    title: 'Countable vs Uncountable Nouns',
    aliases: ['uncountable nouns', 'plural nouns', 'informations advices'],
    category: 'Grammar',
    cefr: 'B1',
    memoryHook: 'Mass ideas stay SINGULAR: advice, information, equipment, research',
    corePrinciple:
      'Some common English nouns represent a mass or concept, so they **never take -s** and **never take a/an** directly.',
    quickRules: [
      {
        pattern: 'No -s, no a/an',
        meaning: 'Use singular verbs + some / much / a piece of.',
        example: 'some advice · useful information · new equipment',
      },
      {
        pattern: 'Countable singular needs a/an or plural -s',
        meaning: 'People and things you can count need plural -s in general.',
        example: 'later scientists found (not: later scientist found)',
      },
    ],
    contrastPairs: [
      { incorrect: 'good advices', correct: 'good advice / a piece of advice', note: 'uncountable' },
      { incorrect: 'many informations', correct: 'a lot of information', note: 'uncountable' },
      { incorrect: 'later scientist found', correct: 'later scientists found', note: 'countable plural' },
    ],
    watchOut: [
      'Top 5 trap words: **information, advice, news, research, feedback** — always singular!',
    ],
    practiceCues: [
      'Never add **-s** to *advice, information, research, equipment, feedback*.',
    ],
    quickChecks: [
      {
        question: 'Thank you for all the helpful ___.',
        options: ['feedback', 'feedbacks', 'a feedback'],
        correctIndex: 0,
        why: '*Feedback* is uncountable — never add **-s** or **a**.',
      },
    ],
  },
];

export function findRuleCardTemplate(concept: string | undefined): RuleCardTemplate | undefined {
  if (!concept) return undefined;
  const key = textIdentity(concept);
  if (!key) return undefined;

  for (const tpl of RULE_CARD_TEMPLATES) {
    if (textIdentity(tpl.title) === key) return tpl;
    if (tpl.aliases.some((alias) => textIdentity(alias) === key)) return tpl;
  }

  for (const tpl of RULE_CARD_TEMPLATES) {
    const titleKey = textIdentity(tpl.title);
    if (key.length >= 4 && (titleKey.includes(key) || key.includes(titleKey))) return tpl;
    if (
      tpl.aliases.some((alias) => {
        const ak = textIdentity(alias);
        return ak.length >= 4 && (key.includes(ak) || ak.includes(key));
      })
    ) {
      return tpl;
    }
  }
  return undefined;
}

/**
 * Enriches a bare or partial Study Note proposal with a curated minimalistic,
 * ADHD-friendly visual template (memory hook, formula rules, contrast pairs, traps,
 * and quick check quiz) while keeping any real learner sentences intact.
 */
export function buildRichStudyNoteProposal(params: {
  title: string;
  category?: string;
  cefr?: CefrBand;
  corePrinciple?: string;
  memoryHook?: string;
  learnerOriginal?: string;
  learnerRevised?: string;
  extraPairs?: readonly ContrastPair[];
  noticingCue?: string;
  sourceLessonPath?: string;
  existingProposal?: StudyNoteProposal;
}): StudyNoteProposal {
  const baseTitle = params.existingProposal?.title?.trim() || params.title.trim() || 'Study Note';
  const tpl = findRuleCardTemplate(baseTitle) ?? findRuleCardTemplate(params.title);
  const existing = params.existingProposal;

  const category = normalizeLedgerCategory(
    existing?.category ?? (typeof params.category === 'string' ? params.category : undefined) ?? tpl?.category,
  );
  const cefr: CefrBand = existing?.cefr ?? params.cefr ?? tpl?.cefr ?? 'B1';
  const learnerOriginal = existing?.learnerOriginal?.trim() || params.learnerOriginal?.trim() || undefined;
  const learnerRevised = existing?.learnerRevised?.trim() || params.learnerRevised?.trim() || undefined;

  const pairList: ContrastPair[] = [];
  const seenPair = new Set<string>();
  const addPair = (pair: ContrastPair) => {
    const inc = pair.incorrect.trim();
    const cor = pair.correct.trim();
    if (!inc && !cor) return;
    const key = `${textIdentity(inc)}=>${textIdentity(cor)}`;
    if (seenPair.has(key)) return;
    seenPair.add(key);
    pairList.push({
      incorrect: inc,
      correct: cor,
      ...(pair.note?.trim() ? { note: pair.note.trim() } : {}),
    });
  };

  if (learnerOriginal && learnerRevised) {
    addPair({ incorrect: learnerOriginal, correct: learnerRevised, note: 'your draft' });
  }
  for (const p of existing?.contrastPairs ?? []) addPair(p);
  for (const p of params.extraPairs ?? []) addPair(p);
  for (const p of tpl?.contrastPairs ?? []) {
    if (pairList.length >= 4) break;
    addPair(p);
  }
  if (pairList.length === 0) {
    pairList.push({ incorrect: '', correct: '' });
  }

  const cues: string[] = [];
  const seenCue = new Set<string>();
  const addCue = (cue: string | undefined) => {
    const clean = cue?.trim();
    if (!clean) return;
    const k = textIdentity(clean);
    if (seenCue.has(k)) return;
    seenCue.add(k);
    cues.push(clean);
  };
  for (const c of existing?.practiceCues ?? []) addCue(c);
  if (tpl) {
    for (const c of tpl.practiceCues) addCue(c);
  } else {
    addCue(params.noticingCue);
    addCue(`Write 1 short sentence of your own using **${baseTitle}**.`);
  }

  const memoryHook =
    existing?.memoryHook?.trim() ||
    params.memoryHook?.trim() ||
    tpl?.memoryHook ||
    (learnerOriginal && learnerRevised ? `Skip "${learnerOriginal}"  →  use "${learnerRevised}"` : undefined);

  const corePrinciple =
    existing?.corePrinciple?.trim() ||
    tpl?.corePrinciple ||
    params.corePrinciple?.trim() ||
    `Quick rule for **${baseTitle}** (${cefr}). Keep it simple and reuse the clean pattern below.`;

  const quickRules =
    existing?.quickRules && existing.quickRules.length > 0
      ? existing.quickRules
      : tpl
        ? tpl.quickRules.map((r) => ({ ...r }))
        : learnerOriginal && learnerRevised
          ? [
              {
                pattern: `${learnerOriginal} → ${learnerRevised}`,
                meaning: params.corePrinciple?.trim() || `Core swap to remember for ${baseTitle}.`,
              },
            ]
          : [];

  const watchOut =
    existing?.watchOut && existing.watchOut.length > 0
      ? [...existing.watchOut]
      : tpl
        ? [...tpl.watchOut]
        : [];

  const quickChecks =
    existing?.quickChecks && existing.quickChecks.length > 0
      ? existing.quickChecks.map((q) => ({ ...q, options: [...q.options] }))
      : tpl
        ? tpl.quickChecks.map((q) => ({ ...q, options: [...q.options] }))
        : [];

  const sourceLessonPath = existing?.sourceLessonPath ?? params.sourceLessonPath;

  return {
    title: baseTitle,
    category,
    cefr,
    ...(memoryHook ? { memoryHook } : {}),
    corePrinciple,
    ...(quickRules.length > 0 ? { quickRules } : {}),
    ...(learnerOriginal ? { learnerOriginal } : {}),
    ...(learnerRevised ? { learnerRevised } : {}),
    contrastPairs: pairList,
    ...(watchOut.length > 0 ? { watchOut } : {}),
    practiceCues: cues.slice(0, 4),
    ...(quickChecks.length > 0 ? { quickChecks } : {}),
    ...(existing?.aliases && existing.aliases.length > 0 ? { aliases: [...existing.aliases] } : {}),
    ...(sourceLessonPath ? { sourceLessonPath } : {}),
  };
}

/**
 * Merges real reviewed mistakes from `Lessons/*.md` and spaced-retrieval items from `Profile.md`
 * into a single clean, deduplicated list sorted by recency, frequency, and missing-note priority.
 */
export function collectLearnerMistakes(
  profile: LanguageProfile | undefined,
  lessons: readonly LanguageLesson[],
  studyNotes: readonly StudyNoteSummary[],
  todayIso: string,
): LearnerMistakeSummary[] {
  const byKey = new Map<string, LearnerMistakeSummary>();

  const sortedLessons = [...lessons].sort(
    (a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path),
  );

  // 1. Seed with real error occurrences from reviewed lessons so we show real wrong -> right snippets.
  for (const lesson of sortedLessons) {
    const issues = lesson.feedback?.issues ?? [];
    for (const issue of issues) {
      if (issue.category === 'strength') continue;
      const conceptName = (issue.suggestedStudyNoteTitle ?? issue.existingStudyNoteTitle ?? issue.concept).trim();
      const key = textIdentity(conceptName);
      if (!key) continue;

      const matchedNote =
        findMatchingStudyNote(issue.existingStudyNotePath, studyNotes) ??
        findMatchingStudyNote(conceptName, studyNotes) ??
        findMatchingStudyNote(issue.concept, studyNotes);
      const tpl = findRuleCardTemplate(conceptName) ?? findRuleCardTemplate(issue.concept);

      const example: LearnerMistakeExample = {
        original: issue.exactQuote.trim(),
        ...(issue.replacement?.trim() ? { replacement: issue.replacement.trim() } : {}),
        ...(issue.explanation.trim() ? { explanation: issue.explanation.trim() } : {}),
        date: lesson.date,
        lessonPath: lesson.path,
        lessonTitle: lesson.title,
      };

      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
        if (lesson.date > existing.lastSeen) existing.lastSeen = lesson.date;
        const dupExample = existing.examples.some(
          (ex) =>
            textIdentity(ex.original) === textIdentity(example.original) &&
            textIdentity(ex.replacement ?? '') === textIdentity(example.replacement ?? ''),
        );
        if (!dupExample && example.original && existing.examples.length < 4) {
          existing.examples.push(example);
        }
        if (!existing.summary && issue.explanation.trim()) {
          existing.summary = issue.explanation.trim();
        }
      } else {
        byKey.set(key, {
          key,
          concept: matchedNote?.title ?? conceptName,
          category: normalizeLedgerCategory(issue.category),
          band: issue.band ?? lesson.cefrTarget,
          count: 1,
          stage: 1,
          lastSeen: lesson.date || todayIso,
          isDue: true,
          summary: issue.explanation.trim() || tpl?.memoryHook || `Recurring ${normalizeLedgerCategory(issue.category).toLowerCase()} pattern.`,
          ...(tpl?.memoryHook ? { memoryHook: tpl.memoryHook } : {}),
          examples: example.original ? [example] : [],
          ...(matchedNote
            ? { existingStudyNotePath: matchedNote.path, existingStudyNoteTitle: matchedNote.title }
            : {}),
          suggestedStudyNoteTitle: matchedNote?.title ?? conceptName,
        });
      }
    }
  }

  // 2. Merge Profile.md Error & Concept Ledger entries (counts, stages, nextDue, and Day-1 placement gaps).
  for (const entry of profile?.ledger ?? []) {
    const key = textIdentity(entry.concept);
    if (!key) continue;
    const matchedNote =
      findMatchingStudyNote(entry.studyNotePath, studyNotes) ??
      findMatchingStudyNote(entry.studyNoteTitle, studyNotes) ??
      findMatchingStudyNote(entry.concept, studyNotes);
    const tpl = findRuleCardTemplate(entry.concept);
    const isDue = !entry.nextDue || entry.nextDue <= todayIso;

    const existing = byKey.get(key);
    if (existing) {
      existing.count = Math.max(existing.count, entry.count);
      existing.stage = entry.stage;
      existing.nextDue = entry.nextDue;
      existing.isDue = isDue;
      if (entry.lastSeen > existing.lastSeen) existing.lastSeen = entry.lastSeen;
      if (matchedNote && !existing.existingStudyNotePath) {
        existing.existingStudyNotePath = matchedNote.path;
        existing.existingStudyNoteTitle = matchedNote.title;
      }
    } else {
      byKey.set(key, {
        key,
        concept: matchedNote?.title ?? entry.concept,
        category: entry.category,
        band: entry.band,
        count: entry.count,
        stage: entry.stage,
        lastSeen: entry.lastSeen || todayIso,
        nextDue: entry.nextDue,
        isDue,
        summary:
          tpl?.corePrinciple.replace(/\*\*/g, '') ??
          `Spotted in your placement or recent work (${entry.category} · ${entry.band}).`,
        ...(tpl?.memoryHook ? { memoryHook: tpl.memoryHook } : {}),
        examples: [],
        ...(matchedNote
          ? { existingStudyNotePath: matchedNote.path, existingStudyNoteTitle: matchedNote.title }
          : {}),
        suggestedStudyNoteTitle: matchedNote?.title ?? entry.concept,
      });
    }
  }

  return [...byKey.values()].sort((a, b) => {
    // Prefer items with real captured mistakes, then unnoted ones, then higher count, then recent.
    const aHasEx = a.examples.length > 0 ? 1 : 0;
    const bHasEx = b.examples.length > 0 ? 1 : 0;
    if (bHasEx !== aHasEx) return bHasEx - aHasEx;
    const aNeedsNote = a.existingStudyNotePath ? 0 : 1;
    const bNeedsNote = b.existingStudyNotePath ? 0 : 1;
    if (bNeedsNote !== aNeedsNote) return bNeedsNote - aNeedsNote;
    if (b.count !== a.count) return b.count - a.count;
    return b.lastSeen.localeCompare(a.lastSeen) || a.concept.localeCompare(b.concept);
  });
}

/** Convenience: builds a full StudyNoteProposal ready for `StudyNoteSheet` from a `LearnerMistakeSummary`. */
export function buildProposalFromMistake(mistake: LearnerMistakeSummary): StudyNoteProposal {
  const firstEx = mistake.examples[0];
  const extraPairs: ContrastPair[] = mistake.examples
    .slice(1)
    .filter((ex) => ex.original && ex.replacement)
    .map((ex) => ({
      incorrect: ex.original,
      correct: ex.replacement!,
      note: ex.date,
    }));

  return buildRichStudyNoteProposal({
    title: mistake.suggestedStudyNoteTitle || mistake.concept,
    category: mistake.category,
    cefr: mistake.band,
    corePrinciple: mistake.summary,
    ...(mistake.memoryHook ? { memoryHook: mistake.memoryHook } : {}),
    ...(firstEx?.original ? { learnerOriginal: firstEx.original } : {}),
    ...(firstEx?.replacement ? { learnerRevised: firstEx.replacement } : {}),
    extraPairs,
    ...(firstEx?.lessonPath ? { sourceLessonPath: firstEx.lessonPath } : {}),
  });
}
