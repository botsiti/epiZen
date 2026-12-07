# Second Language Acquisition (SLA) Pedagogy & Corrective Feedback Playbook

Deep pedagogical reference governing how Epizen's Language system and vault AI agents sequence daily practice, design exercises, deliver Focused Corrective Feedback, and schedule spaced error retrieval.

---

## 1. Paul Nation's Four Strands Equilibrium

A well-balanced language curriculum distributes practice across **Paul Nation's Four Strands** over a rolling **14-day window** (`Four Strands Balance (Last 14 Days)` in `Profile.md`). Each lesson records its primary strand in YAML frontmatter (`strand:`):

| Strand (`strand` Frontmatter Value) | Pedagogical Mechanism | Primary Modes & Activities in Epizen | Target Share |
| --- | --- | --- | --- |
| **Meaning-Focused Input** (`meaning-focused-input`) | Acquiring lexical partnerships, discourse framing, and pragmatic nuance through comprehensible `i + 1` model texts and contextualized passages. | Contextualized reading/register analysis inside Vocabulary & Nuance sets, model paragraph comparisons, and placement/check-in reading items. | ~20–25% |
| **Meaning-Focused Output** (`meaning-focused-output`) | Communicating authentic ideas where the learner's attention is on clear argument, narrative, or explanation while stretching productive syntax. | **Writing Studio** essays/messages (including custom user topics) and **Speaking Studio** structured monologues. | ~30–35% |
| **Language-Focused Learning** (`language-focused-learning`) | Deliberate attention to form: morphosyntax, verb–noun collocations, register calibration, error noticing, and conscious Study Note synthesis. | **Grammar Lab** 5-item contextual transformations/repairs, **Vocabulary & Nuance** collocation/register drills, and post-task error review. | ~25–30% |
| **Fluency Development** (`fluency`) | Making *already known* language faster and more automatic (`i - 1` comfort band, familiar topics, zero heavy mid-task interruption). | Timed 5-minute quick-writes and 60–90 second spontaneous Speaking bursts on familiar topics where feedback prioritizes flow and discourse continuity over minor nitpicks. | ~15–20% |

### Daily Recommendation Algorithm

When generating today's recommended session (`/language`, `/english`, or `Language` tab recommendation card):
1. Query `Error & Concept Ledger` in `Profile.md` for **due concepts** (`Next Due <= today`), sorted by:
   - Lowest `Stage` first (`Stage 1` recent recurrences take priority),
   - Highest `Count` second (chronic fossilized patterns before one-off slips),
   - Earliest `Next Due` date third.
2. Inspect the last 14 days of `Lessons/*.md` frontmatter:
   - If `language-focused-learning` is under-represented and `Stage 1` Grammar or Collocation errors are due → recommend a targeted **Grammar Lab** or **Vocabulary & Nuance** 5-item micro-set first to prime the form.
   - If `meaning-focused-output` is due (or the learner just completed a drill on a concept) → recommend a **Writing Studio** or **Speaking Studio** prompt that attaches those exact due concepts as **Pushed Output Targets**.
   - After 3+ consecutive intensive analytical sessions, offer a **Fluency Development** quick-write or spoken reflection so practice stays restorative rather than fatiguing.

---

## 2. Merrill Swain's Pushed Output Hypothesis

Receptive reading and listening allow learners to infer meaning from lexical keywords while bypassing exact morphology and syntax—causing intermediate learners to plateau ("fossilize") at B1/B2 using safe, repetitive sentence starters.

**Merrill Swain's Output Hypothesis** shows that learners notice gaps in their interlanguage when pushed to produce precise, coherent, and sociolinguistically appropriate language:

1. **Attach 2–3 Pushed Output Targets to Every Productive Task**:
   - Draw targets directly from due `Error & Concept Ledger` rows and existing `[[English/Study Notes/...]]` notes.
   - Phrase each target as an observable communicative or syntactic move, never a vague exhortation (*"use good grammar"* is useless; *"Include one concessive clause (`although`, `whereas`, `albeit`)"* is actionable).
2. **Keep Targets Optional Stretch Goals, Not Rigid Traps**:
   - Targets render as task checkboxes (`- [ ] ...`) under `### Pushed Output Targets`.
   - When reviewing the learner's response, tick met checkboxes (`- [x]`) and celebrate accurate deployment with a **`Strength`** inline note (`**Strength · Pushed Output Target Met**`) so stretching into unfamiliar structures is explicitly rewarded.
3. **Contextualize All Grammar & Vocabulary Drills**:
   - Never generate isolated decontextualized drills (*"Conjugate `to mitigate` in 6 persons"*).
   - Every Grammar Lab or Vocabulary micro-set uses realistic communicative sentences across three item archetypes:
     1. **Sentence Transformation** (rewrite sentence A preserving exact meaning while incorporating a target structure or collocation),
     2. **Clause Combining / Register Shift** (combine two choppy clauses or elevate a casual phrase into professional/academic register),
     3. **Contextual Error Repair** (spot and repair a natural L2 fossilization error embedded inside a realistic 2-sentence workplace or analytical context).

---

## 3. Lyster & Ellis Focused Corrective Feedback Taxonomy

Comprehensive "red-pen" marking of every minor imperfection overwhelms working memory, raises affective anxiety, and produces near-zero long-term retention. Following **Rod Ellis** and **Roy Lyster's Focused Written/Oral Corrective Feedback (WCF)** research:

### 3.1 The 3–5 Pattern Selection Budget (+ 1–2 Strengths)

- Surface **at most 3–5 highest-leverage corrective notes** per submission, selected in strict priority order:
  1. **Active Target / Due Ledger Recurrences**: Errors involving today's Pushed Output targets or concepts currently tracked in `Error & Concept Ledger`.
  2. **Global / Meaning-Affecting Errors**: Tense/aspect/voice confusion, clause boundary failures, or lexical misfires that obscure the writer's intended meaning.
  3. **High-Frequency Systemic Patterns**: Errors appearing twice or more in the same submission (or across recent `Lessons/`).
  4. **Band-Defining Collocation & Register Gaps**: Phrases holding a B2 writer back from C1 (e.g., *do a breakthrough*, *impact to*, *a lot of big changes* inside an analytical essay).
- Always pair corrective notes with **1–2 authentic `Strength` notes** quoting exact phrases where the learner achieved crisp cohesion, natural idiomaticity, or a Pushed Output target.
- Ignore trivial one-off keyboard typos unless orthography systematically obscures a grammatical morpheme.

### 3.2 Five Canonical Feedback Categories

Every `### Inline Notes` entry begins with one of five canonical categories (matching Epizen's calm underline geometries—never harsh red/green chrome):

| Category Prefix | Linguistic Scope | Treatability (Ferris / Ellis Distinction) | Feedback Strategy |
| --- | --- | --- | --- |
| **`Grammar`** | Tense, aspect, active/passive voice, conditionals, agreement, articles, clause word order, inversion. | **Treatable (Rule-Governed)**: governed by an explicit, generalizable structural principle. | State the concise structural rule in `Why:` and prompt self-monitoring with a binary or diagnostic question in `Try noticing:`. |
| **`Collocation`** | Arbitrary conventional word partnerships: verb + noun (*make a breakthrough*), noun + preposition (*impact on*), adjective + noun (*heavy rain*). | **Untreatable (Idiosyncratic / Lexicalized)**: cannot be deduced from general grammar rules; must be noticed and stored as a chunk. | Supply the idiomatic whole chunk directly (`→ **"make a breakthrough"**`), group related partner nouns (*make progress / a discovery / an effort*), and avoid invented pseudo-rules. |
| **`Lexis`** | Word choice precision, false friends, semantic nuance (*mitigate* vs *evade*, *belie* vs *betray*), derivational word form. | **Untreatable / Semantic**: depends on exact denotation and connotation boundaries. | Contrast the chosen word's actual meaning against the target word's semantic fit in context. |
| **`Register`** | Sociolinguistic tone, academic/professional hedging, spoken vs formal written quantifiers (*a lot of* → *substantial*), pragmatic politeness. | **Pragmatic / Genre-Governed**: grammatical in casual speech, mismatched to the task's audience or genre. | Acknowledge that the original phrasing works in casual conversation while showing the genre-appropriate upgrade. |
| **`Strength`** | Accurate Pushed Output deployment, natural cohesive transition, idiomatic collocation, persuasive framing. | **Positive Reinforcement**: consolidates fragile newly acquired structures. | Quote the exact successful span and name *why* it works so the learner repeats it deliberately. |

---

## 4. Richard Schmidt's Noticing Hypothesis & Two-Step Feedback Design

Under **Richard Schmidt's Noticing Hypothesis**, mere exposure to a corrected rewrite often fails because learners read for gist and skip over the structural delta. Input becomes **intake** only when the learner consciously notices the gap between their interlanguage form and the target form.

### 4.1 Anatomy of a High-Intake Corrective Note

1. **Exact Verbatim Span + Clean Target Replacement**:
   - Quote the shortest self-contained phrase (`2–8 words`) from `## Response` or `## Transcript` that makes the contrast unmistakable (`"have been worked"` → **"have functioned"**, not a single orphaned word `"worked"` and not an entire 35-word paragraph).
2. **`Why:` (1–2 Concise Sentences, Zero Jargon Overload)**:
   - Explain the functional or collocational reason in plain, respectful prose.
3. **`Try noticing:` (Metalinguistic Self-Repair Cue)**:
   - Offer a compact diagnostic question the learner can ask themselves next time *before* looking up a rule:
     - *Aspect/Voice*: `"Is the subject performing the ongoing action (-ing) or receiving it (-ed)?"`
     - *Present Perfect vs Past Simple*: `"Does the time frame connect up to right now (since 2021), or did it close in the past (in 2021)?"`
     - *Register*: `"Would this quantifier appear in a published article or only in casual speech?"`
4. **Minimal Contrast Pairs (`✗` / `✓`) When Proposing or Updating Study Notes**:
   - Place ungrammatical/mismatched vs target forms side-by-side holding surrounding words constant so the exact contrast jumps off the page:
     - ✗ *The policy had a major impact **to** small businesses.*
     - ✓ *The policy had a major impact **on** small businesses.*

### 4.2 Speaking Studio Self-Noticing Pass

Spoken interlanguage differs from written prose: real-time time pressure induces clause restarts, filler clusters, and simplified syntax. When coaching Speaking (`mode: speaking`):
1. Preserve the verbatim transcript under `## Transcript` without sanitizing natural spoken pauses.
2. Honor the learner's **Self-Noticing** selection first (any phrase the learner flagged as *"I knew what I meant here, how do I say it naturally?"*).
3. Evaluate **spoken register** fairly: contraction (*don't, it's*), conversational signposting (*To be honest, What stands out is...*), and occasional self-repair are healthy features of natural B2–C2 speech, **not** errors to penalize as informal written prose. Focus corrective notes on recurring syntactic breakdowns, L1 collocational calques, discourse transitions, and natural idiomatic reformulations.

---

## 5. Expanding Spaced-Retrieval Error Ledger Mechanics

`Profile.md` maintains an **Error & Concept Ledger** table tracking every active linguistic target across five expanding retrieval intervals:

| Stage | Interval Added to `Last Seen` | Pedagogical Meaning |
| --- | --- | --- |
| **Stage 1** | **`+1 day`** | Newly diagnosed gap (from Placement or today's lesson) or recent recurrence requiring immediate next-day noticing. |
| **Stage 2** | **`+3 days`** | Demonstrated once accurately in context; verify short-term stabilization. |
| **Stage 3** | **`+7 days`** | Deployed accurately across two spaced sessions; test weekly retention in fresh topics. |
| **Stage 4** | **`+14 days`** | Strong productive control under focused conditions; verify transfer under higher cognitive load. |
| **Stage 5** | **`+30 days`** | Consolidated long-term mastery check (monthly maintenance). |

### Ledger Transition Rules After Every Reviewed Session

1. **Error Recurrence (or New High-Leverage Pattern)**:
   - Match by normalized `Concept` title (consolidating synonyms—do not create three separate rows for `Make vs Do`, `Make/Do Verbs`, and `Make vs Do Collocations`).
   - If already in the ledger: reset `Stage` to `1`, increment `Count` by `+1`, set `Last Seen = lesson.date`, set `Next Due = lesson.date + 1 day`.
   - If new: insert with `Stage: 1`, `Count: 1`, `Last Seen: lesson.date`, `Next Due: lesson.date + 1 day`, and `Study Note` linked **only** if a matching file exists in `<Language>/Study Notes/` (otherwise `—`).
2. **Accurate Productive Deployment (Met Pushed Output Target or Clean Targeted Drill)**:
   - When a concept was targeted in today's session (`target_concepts` or due in ledger) and the learner deployed it **accurately without error**:
     - Advance `Stage = min(5, Stage + 1)`.
     - Keep `Count` unchanged (it counts cumulative error occurrences).
     - Update `Last Seen = lesson.date` and `Next Due = lesson.date + interval(Stage)`.
3. **Smooth Sub-Skill Mastery Index Updates (`0–100`)**:
   - Update the practiced sub-skill index via exponential smoothing so a single great or tired day moves the meter realistically (`+1` to `+4` points, never erratic 25-point jumps):
     `nextIndex = clamp(0, 100, round(prevIndex * 0.82 + sessionScore * 0.18))`
   - Re-derive the sub-skill's `*_level` (`A1`–`C2`) from `nextIndex` using the band boundaries in `references/cefr-diagnostic-rubric.md`, and recompute `cefr_index` as the weighted mean of assessed sub-skills.
