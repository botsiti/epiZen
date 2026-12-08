# Vault Markdown & YAML Frontmatter Schemas (`<Language>/`)

Exact 100% Obsidian-compatible Markdown schemas for Epizen's Language Learning system (`src/lib/language/markdown.ts`). Following these exact headings, frontmatter keys, table columns, and inline-note formats guarantees seamless bidirectional interoperability between external vault agents (Codex CLI, Claude, Antigravity, Obsidian) and Epizen's native `Language` tab.

---

## 1. Directory Layout & Filename Safety Rules

Default root folder is `English/` (`language: en`, `language_name: English`). When another target language is configured (e.g., `Spanish/` with `language: es`), the folder name and `language` / `language_name` frontmatter fields change while every filename pattern and Markdown heading stays identical.

```text
English/
├── Profile.md                                      # Living CEFR profile, Four Strands & Error Ledger
├── Curriculum Guide.md                             # Optional syllabus & reference index (explicit creation only)
├── Assessments/
│   ├── 2026-08-10 Placement.md                     # Day-1 diagnostic assessment
│   └── 2026-09-10 Check-in.md                      # Periodic progress check-in assessment
├── Lessons/
│   ├── 2026-08-10 Writing - The Future of AI.md    # Mode 1: Writing Studio essay / custom prompt
│   ├── 2026-08-11 Grammar - Past Perfect.md        # Mode 2: Grammar Lab 5-item contextual micro-set
│   ├── 2026-08-12 Vocabulary - Academic Hedging.md # Mode 3: Vocabulary & Nuance 5-item micro-set
│   └── 2026-08-13 Speaking - Remote Work.md        # Mode 4: Speaking Studio prompt, transcript & feedback
└── Study Notes/
    ├── Present Perfect Continuous.md               # Conscious learner-confirmed study notes ONLY
    └── Make vs Do Collocations.md
```

### Vault Safety & Sanitization Invariants
1. **Filename Sanitization**: Strip or replace `/ \ : * ? " < > |` and control characters, forbid leading `.` or `..` segments, collapse repeated spaces, trim to a clean human-readable title, and end with `.md`. If `Lessons/YYYY-MM-DD <Mode> - <Topic>.md` already exists for an earlier session on the same day, disambiguate cleanly (e.g., ` (2).md`)—never clobber an existing lesson!
2. **Line Endings & Encoding**: Detect `lineEnding(existingText)` (`\r\n` vs `\n`) before editing any existing note and preserve it throughout, keeping UTF-8 / Cyrillic / accented characters intact.
3. **Zero Dead Wikilinks**: Never write `[[English/Study Notes/Foo|Foo]]` unless `English/Study Notes/Foo.md` exists on disk. Use `—` in ledger cells and `*(suggested: Foo)*` in `### Inline Notes` until the user explicitly confirms creating `Foo.md`.

---

## 2. `Profile.md` (`type: language-profile`)

Single source of truth for CEFR sub-skills (`A1`–`C2` + `0–100` mastery index), Nation's Four Strands 14-day counts, and the spaced-retrieval **Error & Concept Ledger**.

> **GFM Table Pipe Escaping Rule**: Inside Markdown tables (`| ... |`), always escape the alias pipe inside wikilinks as `\|` (e.g., `[[English/Study Notes/Present Perfect Continuous\|Present Perfect Continuous]]`) so GFM and Obsidian table parsers do not split the column. Outside tables, use normal unescaped `[[path|label]]`.

```markdown
---
type: language-profile
language: en
language_name: English
cefr_overall: B2
cefr_index: 68
grammar_level: B2
grammar_index: 65
vocabulary_level: B2
vocabulary_index: 70
reading_level: C1
reading_index: 76
writing_level: B2
writing_index: 62
speaking_level: B1
speaking_index: 54
daily_goal_minutes: 20
lessons_completed: 4
last_practice: 2026-08-13
assessed_on: 2026-08-10
tags:
  - language/en
  - language/profile
---

# English Profile

> [!note] Current Focus · B2 Vantage → C1 Operational Proficiency
> Priority gaps: **aspect contrast in narrative/analytical prose**, **verb–noun academic collocations**, and **concessive discourse framing**.

## Active Focus Targets
- Strengthen [[English/Study Notes/Present Perfect Continuous|Present Perfect Continuous]] in analytical introductions
- Replace generic *do/get* verbs with high-precision verb–noun collocations
- Practice spoken hedging and concession markers (*albeit*, *whereas*, *to the extent that*)

## Four Strands Balance (Last 14 Days)
- **Meaning-Focused Input:** 2 sessions
- **Meaning-Focused Output:** 3 sessions
- **Language-Focused Learning:** 2 sessions
- **Fluency Development:** 1 session

## Error & Concept Ledger
| Concept | Category | Band | Stage | Count | Last Seen | Next Due | Study Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Present Perfect Continuous | Grammar | B2 | 2 | 3 | 2026-08-10 | 2026-08-13 | [[English/Study Notes/Present Perfect Continuous\|Present Perfect Continuous]] |
| Make vs Do Collocations | Collocation | B1 | 1 | 2 | 2026-08-10 | 2026-08-11 | — |
| Academic Hedging Verbs | Register | C1 | 3 | 1 | 2026-08-12 | 2026-08-19 | [[English/Study Notes/Academic Hedging Verbs\|Academic Hedging Verbs]] |
```
*(Note: Singular `1 session` vs plural `2 sessions` are both accepted by the parser; prefer `1 session` / `2 sessions`.)*

---

## 3. `Assessments/YYYY-MM-DD Placement.md` (`type: language-assessment`)

Records the Day-1 diagnostic (`kind: placement`) or a periodic progress reassessment (`kind: check-in`). Offline baseline saves `evaluation: deterministic`; AI writing analysis upgrades `evaluation: ai-enhanced` and populates `### Inline Notes`.

```markdown
---
type: language-assessment
language: en
kind: placement
date: 2026-08-10
evaluation: ai-enhanced
cefr_overall: B2
cefr_index: 66
objective_score: 12
objective_max: 18
grammar_level: B2
vocabulary_level: B2
reading_level: C1
writing_level: B2
route: independent
tags:
  - language/en
  - language/assessment
---

# English Placement Assessment

> [!note] Baseline Result · B2 (66/100)
> Strong receptive reading and B2 clause control; primary growth areas are aspectual precision (active vs passive progressive) and formal verb–noun collocations.

## Objective Diagnostic
- **Grammar & Syntax:** 4 / 6 (B2) — missed `C1-G` (negative inversion)
- **Lexis & Collocations:** 4 / 6 (B2) — missed `B2-V` (*make a breakthrough*), `C1-V` (*mitigate*)
- **Reading & Register:** 4 / 6 (C1) — missed `C2-R` (ironic understatement)

## Writing Prompt (Tier 2 · B1–B2)
Many people say smartphones and instant notifications make deep work harder, while others find digital tools essential. Share your experience and argue whether technology helps or hurts your daily focus.

## Response
In the last few years, digital tools have been worked as both an assistant and a distraction for my daily work. When I turn off notifications, software helps me organize complex notes and do a breakthrough on hard problems. However, constant messages break deep concentration.

## Feedback
> [!note] Writing Rubric · B2 (64/100)
> **Range:** 66 · **Accuracy:** 60 · **Coherence:** 70 · **Register:** 62

### Inline Notes
- **Grammar · Present Perfect Continuous** — `"have been worked"` → **"have functioned"** *(occurrence 1)*
  - Why: *"Have been worked"* is passive progressive; an intransitive verb like *function* or *act* fits active meaning.
  - Try noticing: Is the subject performing the action or receiving it?
  - Study note: *(suggested: Present Perfect Continuous)*
- **Collocation · Verb + Noun** — `"do a breakthrough"` → **"make a breakthrough"** *(occurrence 1)*
  - Why: *Breakthrough* collocates with *make* or *achieve*, never *do*.
  - Try noticing: Which verb pairs with abstract discoveries and milestones (*make progress*, *make a breakthrough*)?
  - Study note: *(suggested: Make vs Do Collocations)*
- **Strength · Cohesion** — `"However, constant messages break deep concentration."` *(occurrence 1)*
  - Why: Crisp contrastive transition with concise lexical framing.
```

---

## 4. `Lessons/YYYY-MM-DD <Mode> - <Topic>.md` (`type: language-lesson`)

Shared frontmatter contract across all 4 practice modes:
- `type: language-lesson`
- `language: en`
- `mode`: `'writing' | 'grammar' | 'vocabulary' | 'speaking'`
- `strand`: `'meaning-focused-input' | 'meaning-focused-output' | 'language-focused-learning' | 'fluency'`
- `topic`: plain topic string (e.g., `The Future of AI`)
- `cefr_target`: `'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2'`
- `status`: `'draft'` (prompt created / in progress) → `'completed'` (submitted offline / awaiting AI check) → `'reviewed'` (evaluated with feedback)
- `date`: `YYYY-MM-DD`
- `daily_note`: quoted wikilink to that date's Daily Note when known (e.g., `"[[10.08.2026]]"`)

### 4.1 Mode 1 — Writing (`Lessons/YYYY-MM-DD Writing - <Topic>.md`)

`## Response` MUST contain **only** the learner's untouched plain-text prose.

```markdown
---
type: language-lesson
language: en
mode: writing
strand: meaning-focused-output
topic: The Future of AI
cefr_target: B2
status: reviewed
date: 2026-08-10
daily_note: "[[10.08.2026]]"
word_count: 164
score: 74
errors_found: 2
target_concepts:
  - "[[English/Study Notes/Present Perfect Continuous]]"
  - Make vs Do Collocations
tags:
  - language/en
  - language/writing
---

# Writing: The Future of AI

## Prompt
Evaluate how artificial intelligence will reshape skilled creative and analytical professions over the next decade. *(Target: 140–200 words · Register: Analytical essay)*

### Pushed Output Targets
- [x] Include one concessive clause (*although*, *whereas*, *albeit*)
- [x] Apply [[English/Study Notes/Present Perfect Continuous|Present Perfect Continuous]] accurately

## Response
Over the past decade, researchers have been developing models capable of drafting code and prose in seconds. Although routine boilerplate will disappear, human judgment remains indispensable when framing ambiguous problems. Many teams worry about the impact to junior specialists, because automation brings a lot of big changes to entry-level workflows.

## Feedback
> [!note] Evaluation · B2+ (74/100)
> **Range:** 76 · **Accuracy:** 72 · **Coherence:** 78 · **Register:** 70
> Clear thesis and accurate deployment of *have been developing*! Two collocation and register refinements will lift this into C1 prose.

### Inline Notes
- **Collocation · Preposition Choice** — `"impact to"` → **"impact on"** *(occurrence 1)*
  - Why: As a noun, *impact* governs *on* (or *upon* in formal register), not *to*.
  - Try noticing: Pair *impact / effect / influence* with *on* when naming what is affected.
  - Study note: *(suggested: Noun Preposition Collocations)*
- **Register · Academic Precision** — `"a lot of big changes"` → **"substantial structural shifts"** *(occurrence 1)*
  - Why: Avoid conversational quantifiers (*a lot of*) and generic adjectives (*big*) in analytical argument.
  - Try noticing: Can a quantifier + noun phrase replace *a lot of + generic noun* in formal prose?
  - Study note: [[English/Study Notes/Academic Hedging Verbs|Academic Hedging Verbs]]
- **Strength · Pushed Output Target Met** — `"have been developing"` *(occurrence 1)*
  - Why: Accurate active present perfect continuous linking past onset to present relevance.
```

### 4.2 Mode 2 — Grammar Lab (`Lessons/YYYY-MM-DD Grammar - <Topic>.md`)

Contextualized 5-item micro-sets using numbered items (`1.`–`5.`) under `## Exercises`. Leave `> Answer:` blank while `status: draft`; populate `> Feedback:` when graded.

```markdown
---
type: language-lesson
language: en
mode: grammar
strand: language-focused-learning
topic: Counterfactual Conditionals
cefr_target: B2
status: reviewed
date: 2026-08-11
daily_note: "[[11.08.2026]]"
items_total: 5
items_correct: 4
score: 80
errors_found: 1
target_concepts:
  - Counterfactual Conditionals
tags:
  - language/en
  - language/grammar
---

# Grammar: Counterfactual Conditionals

## Prompt
Complete 5 contextual transformations and error repairs focusing on past counterfactual conditionals (`If + past perfect, would have + past participle`) and mixed present-result conditionals.

## Exercises
1. **Sentence Transformation** — Rewrite preserving meaning using `If`: *"The engineering team didn't test the backup server, so Monday's migration stalled."*
   > Answer: If the engineering team had tested the backup server, Monday's migration wouldn't have stalled.
   > Feedback: ✓ Accurate past counterfactual (`had tested` → `wouldn't have stalled`).

2. **Contextual Error Repair** — Repair the conditional clause: *"If we would have documented the API contract earlier, partner teams wouldn't be blocked today."*
   > Answer: If we had documented the API contract earlier, partner teams wouldn't be blocked today.
   > Feedback: ✓ Clean mixed conditional (`had documented` in the *if*-clause + present result `wouldn't be`).

3. **Clause Combining** — Combine into a formal counterfactual without `if` (`Had...`): *"The editors caught the statistical flaw before print; otherwise the journal would have issued a retraction."*
   > Answer: Had the editors not caught the statistical flaw before print, the journal would have issued a retraction.
   > Feedback: ✓ Crisp inverted `Had + subject + not + participle` framing.

4. **Contextual Error Repair** — Repair the verb tense: *"The launch would have gone smoothly if the vendor delivered the firmware on Friday."*
   > Answer: The launch would have gone smoothly if the vendor delivered the firmware by Thursday.
   > Feedback: ✗ `delivered` → **`had delivered`**. In past counterfactuals, the condition clause requires past perfect (`if the vendor had delivered`).

5. **Active Production** — Write one original sentence about a past project decision and how its outcome would differ today using a mixed conditional.
   > Answer: If I had automated our release checklist last spring, I wouldn't spend Friday afternoons verifying builds manually.
   > Feedback: ✓ Natural mixed conditional connecting a past decision to an ongoing present routine.

## Feedback
> [!note] Evaluation · B2+ (80/100)
> Strong grasp of standard and inverted `Had...` counterfactuals (4 / 5); watch past simple vs past perfect when the `if`-clause follows the main clause (Item 4).
```

### 4.3 Mode 3 — Vocabulary & Nuance (`Lessons/YYYY-MM-DD Vocabulary - <Topic>.md`)

Uses the identical numbered `## Exercises` structure (`> Answer:` / `> Feedback:`) focused on collocation partnerships, casual-to-formal register calibration, and active cloze production.

```markdown
---
type: language-lesson
language: en
mode: vocabulary
strand: language-focused-learning
topic: Academic Hedging & Verb Collocations
cefr_target: B2
status: reviewed
date: 2026-08-12
daily_note: "[[12.08.2026]]"
items_total: 5
items_correct: 5
score: 88
errors_found: 0
target_concepts:
  - "[[English/Study Notes/Academic Hedging Verbs]]"
  - Make vs Do Collocations
tags:
  - language/en
  - language/vocabulary
---

# Vocabulary: Academic Hedging & Verb Collocations

## Prompt
Practice high-precision verb–noun collocations (*make, conduct, mitigate, pose*) and analytical register upgrades across 5 workplace and essay contexts.

## Exercises
1. **Collocation Partnership** — Replace the bracketed generic verb with a natural formal collocate (`make / conduct / mitigate / pose`): *"Before rolling out the new pricing tier, we should [do] a longitudinal user study."*
   > Answer: Before rolling out the new pricing tier, we should conduct a longitudinal user study.
   > Feedback: ✓ *Conduct* (or *carry out*) is the natural formal collocate for *study / survey / investigation*.

2. **Register Calibration** — Upgrade the italicized casual phrase for a formal policy memo: *"Unchecked credential sharing *causes a lot of big risks* for distributed teams."*
   > Answer: Unchecked credential sharing poses substantial security risks for distributed teams.
   > Feedback: ✓ *Poses substantial risks* hits clean B2+/C1 professional register.

3. **Collocation Partnership** — Complete with the accurate verb: *"After six failed prototypes, the materials lab finally ___ a decisive breakthrough."*
   > Answer: made
   > Feedback: ✓ *Make* (or *achieve*) *a breakthrough*.

4. **Epistemic Hedging** — Soften the overclaim using an academic hedging verb (*suggests / tends to / appears to*): *"This single 40-person survey proves that remote work eliminates burnout."*
   > Answer: This initial 40-person survey suggests that remote work may reduce burnout.
   > Feedback: ✓ Balanced double hedge (*suggests ... may reduce*) calibrated to sample size.

5. **Active Production** — Write one analytical sentence combining *mitigate* and *impact on*.
   > Answer: Staged rollouts help mitigate the impact on latency-sensitive customers when database schemas change.
   > Feedback: ✓ Accurate transitive use of *mitigate* paired with *impact on*.

## Feedback
> [!note] Evaluation · C1- (88/100)
> Clean deployment of all 5 collocation and hedging targets; `Make vs Do Collocations` advances to Stage 2 in your profile ledger.
```

### 4.4 Mode 4 — Speaking Studio (`Lessons/YYYY-MM-DD Speaking - <Topic>.md`)

`## Transcript` holds the untouched verbatim spoken/dictated transcript; `### Inline Notes` under `## Self-Noticing & Feedback` quotes exact spans from `## Transcript`.

```markdown
---
type: language-lesson
language: en
mode: speaking
strand: meaning-focused-output
topic: Remote Work & Deep Focus
cefr_target: B2
status: reviewed
date: 2026-08-13
daily_note: "[[13.08.2026]]"
duration_seconds: 84
word_count: 148
score: 70
errors_found: 2
target_concepts:
  - Concessive Clauses
  - Make vs Do Collocations
tags:
  - language/en
  - language/speaking
---

# Speaking: Remote Work & Deep Focus

## Prompt
Speak for 60–90 seconds about how working remotely affects collaboration and concentration on complex projects.
- Compare individual deep-focus work with synchronous brainstorming.
- Describe one concrete habit that protects your attention.
- Conclude with what teams should do differently.

### Pushed Output Targets
- [x] Frame one trade-off using *while* or *whereas*
- [ ] Use one *make/take* collocation accurately (*make progress*, *take initiative*)

## Transcript
Honestly, working from home gives me much quieter mornings for coding, whereas open offices always interrupted my train of thought every ten minutes. The hardest part is when a team tries to discuss ambiguous architecture only in chat messages. In those moments we often do a mistake by waiting too long to jump on a short call. For me, blocking three morning hours without Slack helps me focus deeply on one problem.

## Self-Noticing & Feedback
- **My Self-Noticing Phrase:** `"do a mistake by waiting too long"`

> [!note] Evaluation · B2 (70/100)
> **Range:** 72 · **Accuracy:** 66 · **Coherence:** 76 · **Register:** 68
> Natural spoken pacing and an effective *whereas* contrast right in your opening sentence! Your self-noticed phrase spotted the exact *make vs do* slip to lock in next.

### Inline Notes
- **Collocation · Self-Noticed Target** — `"do a mistake"` → **"make a mistake"** *(occurrence 1)*
  - Why: Great self-catch—*mistake* always partners with *make*, never *do*.
  - Try noticing: Group *make a mistake / make progress / make a decision* as one spoken chunk.
  - Study note: *(suggested: Make vs Do Collocations)*
- **Lexis · Temporal Precision** — `"always interrupted"` → **"used to interrupt"** *(occurrence 1)*
  - Why: When contrasting a past office routine you no longer have against your current remote setup, *used to interrupt* sharpens the timeline.
  - Try noticing: Is the habit still happening now, or was it a former routine?
  - Study note: *(suggested: Past Habit Framing)*
- **Strength · Pushed Output Target Met** — `"working from home gives me much quieter mornings for coding, whereas open offices"` *(occurrence 1)*
  - Why: Smooth spoken concessive contrast linking both halves of the trade-off without filler hesitation.

### Natural Model Phrasing
> *"Working from home gives me uninterrupted mornings for deep engineering work, whereas open offices used to break my concentration every ten minutes. Where remote teams sometimes **make a mistake** is debating ambiguous architecture entirely in text threads instead of jumping on a fifteen-minute call."*
```

---

## 5. Exact `### Inline Notes` Grammar (Parser Compatibility Contract)

Epizen's `resolveIssueRanges` parser (`src/lib/language/markdown.ts`) matches each bullet under `### Inline Notes` against `## Response` (or `## Transcript` for `mode: speaking`) using this exact syntax:

1. **Corrective Bullet**:
   ```markdown
   - **<Category> · <Short Tag>** — `"<exactQuote>"` → **"<replacement>"** *(occurrence <N>)*
     - Why: <explanation>
     - Try noticing: <optional metalinguistic cue>
     - Study note: [[<Folder>/Study Notes/<Existing Title>|<Existing Title>]]
   ```
   *(If no Study Note file exists on disk, write `- Study note: *(suggested: <Proposed Title>)*` instead.)*
2. **Strength Bullet**:
   ```markdown
   - **Strength · <Short Tag>** — `"<exactQuote>"` *(occurrence <N>)*
     - Why: <explanation>
   ```
3. **Strict Matching Rules**:
   - `<Category>` MUST be one of `Grammar`, `Collocation`, `Lexis`, `Register`, or `Strength`.
   - Use an em-dash (`—`) before `` `"<exactQuote>"` `` and a right arrow (`→`) before `**"<replacement>"**`.
   - `<exactQuote>` MUST appear verbatim inside `## Response` / `## Transcript` (avoid adding ellipses `...` or altering capitalization inside `<exactQuote>`).
   - `<N>` is a 1-based positive integer (`1` for the first occurrence of `<exactQuote>` in the text, `2` for the second, etc.).

---

## 6. `Study Notes/<Concept>.md` (`type: language-study-note`)

**Conscious Creation Only**—never write this file without explicit learner confirmation. Epizen renders `type: language-study-note` files as minimalistic, ADHD-friendly visual rule cards while keeping 100% standard Obsidian Markdown underneath. Older notes containing only `Core Principle`, `From My Writing`, `Contrast Pairs`, and `Practice Cues` remain fully supported.

```markdown
---
type: language-study-note
language: en
concept: Present Perfect Continuous
category: Grammar
cefr: B2
created: 2026-08-10
last_reviewed: 2026-08-10
memory_hook: "have/has been + -ING = active  ·  + -ED = passive"
aliases:
  - Active vs Passive Present Perfect Progressive
source_lessons:
  - "[[English/Assessments/2026-08-10 Placement]]"
tags:
  - language/en
  - language/study-note
---

# Present Perfect Continuous

> [!note] Core Principle
> Use **have/has been + verb-ing** when the subject started doing something in the past and is **still doing it**. Only use **been + past participle** when the subject receives the action.

## Quick Rules
- `have / has + been + verb-ing` — Active: the subject IS doing the ongoing work. *(Scientists have been studying sleep for years.)*
- `have / has + been + verb-ed` — Passive: something happens TO the subject. *(Sleep has been studied for years.)*

## Contrast Pairs
- ✗ *Researchers have been studied this effect since 2020.*
- ✓ *Researchers **have been studying** this effect since 2020.* (active ongoing research)
- ✓ *This effect **has been studied** extensively since 2020.* (true passive: effect receives action)

## Watch Out
- Ask one question: **Who is doing it?** Subject = **-ing**. Someone else = **-ed**.
- Skip **-ing** with state verbs (*know, own, believe*): say *have known*, not *have been knowing*.

## From My Writing
- **Original:** "Digital tools have been worked as both an assistant and a distraction."
- **Revised:** "Digital tools have been working as both an assistant and a distraction."

## Practice Cues
- Name one skill you **have been practicing** this month.
- Check every *have been + -ed* in your draft: is the subject really passive?

## Quick Check
- **Q:** Engineers ___ this bug since Monday.
  - [x] have been tracking
  - [ ] have been tracked
  - [ ] were tracking
  - Why: Engineers are doing the action right up to now → **have been tracking**.
```

When the learner later asks to add a new example from a subsequent lesson to an existing Study Note, conditionally append a new `- **Original:** ...` / `- **Revised:** ...` pair at the bottom of `## From My Writing` (and update `last_reviewed: YYYY-MM-DD` in frontmatter), preserving all other sections and line endings.

---

## 7. `Curriculum Guide.md` (`type: language-curriculum-guide`)

Optional human-readable syllabus and index inside `<Language>/Curriculum Guide.md`, generated only when the learner explicitly requests a curriculum guide.

```markdown
---
type: language-curriculum-guide
language: en
language_name: English
updated: 2026-08-10
tags:
  - language/en
  - language/curriculum
---

# English Curriculum Guide

> [!note] Living Vault Syllabus
> Your active level, Four Strands balance, and spaced-retrieval schedule live in [[English/Profile|English Profile]]. Completed practice lives in `English/Lessons/` and your curated reference cards live in `English/Study Notes/`.

## Daily Rhythm (Nation's Four Strands)
- **Meaning-Focused Output (Writing & Speaking):** Express original arguments and reflections while weaving in 2–3 Pushed Output targets.
- **Language-Focused Learning (Grammar & Vocabulary):** Short 5-item contextualized drills + focused review of 3–5 high-leverage error patterns.
- **Meaning-Focused Input:** Notice collocations, hedging, and discourse structure in calibrated `i + 1` model passages.
- **Fluency Development:** Low-pressure timed writing and 60–90s spoken bursts on familiar topics.

## Current Milestone Path (`B2 → C1`)
- [ ] Stabilize active vs passive aspect choices in analytical introductions
- [ ] Master high-frequency academic verb–noun and noun–preposition collocations
- [ ] Deploy concessive and inverted framing naturally without mechanical transition lists

## Quick Commands
- `/english` or `/language` — Open today's recommended focus
- `/english <topic>` — Create a level-calibrated writing or speaking prompt on any topic
- `/english grammar <concept>` / `/english vocabulary <concept>` — Generate a 5-item contextual micro-set
- `/english check` — Review your latest draft with Focused Corrective Feedback
- `/english test` — Run a CEFR placement or periodic progress check-in
```

---

## 8. Daily Note `**Language:**` Linking Contract (Byte-Preserving)

Epizen's Daily Notes use ordinary Markdown (frontmatter, `[!tldr]` summary, tasks with `#daily/...` tags, `[!habits]` callout, `**Listened:**` / `**Watched:**` media lines, `**Gratitude practice:**`, and `### stream of consc`).

1. **Zero Passive Writes**: Simply opening the `Language` tab or reading `Profile.md` **never** modifies a Daily Note.
2. **Conditional Update on Assessment / Lesson Completion**:
   When a placement assessment or lesson is saved/completed on date `D`, if that date's Daily Note already exists on disk:
   - Check whether `**Language:**` already exists in the Daily Note (outside fenced code blocks and HTML comments):
     - **Exists**: If `[[<targetPath>` is already present on that line, perform a **no-op** (zero bytes changed). Otherwise append `, [[<targetPath>|<Display Label>]]` to the end of the existing `**Language:**` line.
     - **Does Not Exist**: Insert a single line:
       ```markdown
       **Language:** [[English/Lessons/2026-08-10 Writing - The Future of AI|English · Writing: The Future of AI]]
       ```
       Placement order:
       1. Immediately after the last `**Listened:**` or `**Watched:**` line if present;
       2. Otherwise immediately before `**Gratitude practice:**` if present;
       3. Otherwise immediately before `### stream of consc` (case-insensitive `^#{1,6}\s+stream of consc`) if present;
       4. Otherwise cleanly at the end of the file.
   - **Byte Preservation**: Preserve `lineEnding(dailyNoteText)` (`\n` vs `\r\n`) and leave every other line, blank line, task, habit, and frontmatter property byte-for-byte identical.
3. **Display Label Convention**:
   - Assessments: `[[English/Assessments/2026-08-10 Placement|English · Placement (B2)]]`
   - Lessons: `[[English/Lessons/2026-08-10 Writing - The Future of AI|English · Writing: The Future of AI]]`
4. **Focus Timer / Task Tag Compatibility**:
   - If the learner explicitly asks to add a planned daily task or log focus time for English study, reuse Epizen's existing `#daily/english` task category tag—never fabricate completed minutes for planned sessions.
