# CEFR A1–C2 Diagnostic Rubric, Adaptive Placement & Level Scaffolding

Reference guide for scoring writing and speaking samples, running or interpreting the Day-1 CEFR Placement Assessment (and periodic Check-ins), and calibrating Pushed Output scaffolding from A1 beginners to C2 proficient users.

Aligned with the **Council of Europe CEFR Companion Volume** qualitative scales and Epizen's `0–100` mastery index (`A1`–`C2`).

---

## 1. Unified Score-to-CEFR Band Mapping (`0–100` Mastery Index)

Epizen tracks both a discrete **CEFR Band** (`A1`–`C2`) and a continuous **Mastery Index** (`0–100`) so learners see steady intra-band growth (e.g., `B2 · 62` → `B2 · 74`) long before crossing into the next CEFR band.

| CEFR Band | Band Title | Mastery Index Range | Entry / Mid / Exit Sub-Bands | Objective Score `S` (`0..18`) | Deterministic Index Formula |
| --- | --- | --- | --- | --- | --- |
| **A1** | Breakthrough | `0–27` | `A1-` (`0–13`) · `A1` (`14–21`) · `A1+` (`22–27`) | `0–3` | `10 + S * 6` (`10..28`, clamped to band) |
| **A2** | Waystage | `28–45` | `A2-` (`28–33`) · `A2` (`34–39`) · `A2+` (`40–45`) | `4–6` | `28 + (S - 4) * 7` (`28, 35, 42`) |
| **B1** | Threshold | `46–61` | `B1-` (`46–50`) · `B1` (`51–56`) · `B1+` (`57–61`) | `7–9` | `46 + (S - 7) * 6` (`46, 52, 58`) |
| **B2** | Vantage | `62–77` | `B2-` (`62–66`) · `B2` (`67–72`) · `B2+` (`73–77`) | `10–12` | `62 + (S - 10) * 6` (`62, 68, 74`) |
| **C1** | Effective Operational Proficiency | `78–90` | `C1-` (`78–81`) · `C1` (`82–86`) · `C1+` (`87–90`) | `13–15` | `78 + (S - 13) * 5` (`78, 83, 88`) |
| **C2** | Mastery | `91–100` | `C2-` (`91–93`) · `C2` (`94–97`) · `C2+` (`98–100`) | `16–18` | `91 + (S - 16) * 3` (`91, 94, 97`) |

When an evaluation callout displays a "+" qualifier (e.g., `B2+ (74/100)`), keep the frontmatter `cefr_overall` / `cefr_target` / `writing_level` strictly as one of the six canonical codes (`A1`, `A2`, `B1`, `B2`, `C1`, `C2`) and store the integer `74` in `score` / `*_index`.

---

## 2. CEFR Companion Volume Qualitative Descriptors (A1–C2)

Evaluate every Writing essay (`## Response`) and Speaking sample (`## Transcript`) across four analytic dimensions (`0–100` each). The overall task score is the rounded mean of the four dimensions, subject to task-fulfillment sanity checks (e.g., a 15-word fragment on a C1 analytical prompt cannot receive C1 Range or Coherence).

### 2.1 Range (Lexical & Syntactic Repertoire)

| Band | Index | Observable Evidence in Learner Production |
| --- | --- | --- |
| **A1** | `0–27` | Isolated words, memorized survival formulas, basic concrete nouns and high-frequency verbs (*be, have, go, like, work*); simple main clauses joined at most by *and*. |
| **A2** | `28–45` | High-frequency everyday repertoire covering routines, family, work, travel, and past events; compound sentences and basic causal/temporal clauses (*because, so, when, but*). |
| **B1** | `46–61` | Sufficient vocabulary to express opinions on familiar topics (work, technology, culture, study) with occasional circumlocution; relative clauses (*who, which, that*), conditionals (*if + present/past*), and temporal aspect (*have lived... since*). |
| **B2** | `62–77` | Broad active vocabulary with clear viewpoint framing and reduced repetition; complex subordination, counterfactual conditionals, passive/active aspect choices, concessive clauses (*although, while, despite*), and multi-word academic/professional collocations. |
| **C1** | `78–90` | Flexible, idiomatic lexical precision across abstract and specialized subjects; effortless syntactic variety including participial clauses, cleft structures, negative inversion (*Seldom does one...*), and precise hedging/qualification (*mitigate, albeit, insofar as*). |
| **C2** | `91–100` | Complete command of subtle semantic connotations, idiomatic collocations (*belie, forestall*), formal subjunctive/inverted conditionals (*Were the regulator to...*), and deliberate stylistic rhythm without unnatural stiffness. |

### 2.2 Accuracy (Morphosyntactic & Orthographic/Lexical Control)

| Band | Index | Observable Evidence in Learner Production |
| --- | --- | --- |
| **A1** | `0–27` | Limited control of a few memorized simple structures; frequent systematic errors in basic word order, subject-verb agreement, auxiliaries (*do/does/is*), and determiners. |
| **A2** | `28–45` | Uses basic present and simple past structures intelligibly, though systematic elementary mistakes persist (irregular past forms, articles, prepositions, progressive vs simple tense confusion). |
| **B1** | `46–61` | Reasonably accurate in familiar predictable contexts; noticeable L1 transfer and recurring errors when attempting complex clauses, present perfect vs past simple, voice (*have been worked* vs *have worked*), and core *make/do/take* collocations, yet meaning remains clear. |
| **B2** | `62–77` | Good grammatical control; virtually free of meaning-blocking mistakes. Errors occur mainly when stretching into low-frequency collocations, preposition governance (*impact on* vs *impact to*), article nuance with abstract nouns, or dense multi-clause syntax. |
| **C1** | `78–90` | Consistently high grammatical accuracy across complex syntax; errors are rare, minor, and limited to subtle idiomatic partnerships or edge-case punctuation/register choices. |
| **C2** | `91–100` | Full grammatical and collocational control even while managing complex, multi-layered abstract argumentation or spontaneous spoken reformulation. |

### 2.3 Coherence & Cohesion (Discourse Architecture & Flow)

| Band | Index | Observable Evidence in Learner Production |
| --- | --- | --- |
| **A1** | `0–27` | Short isolated phrases or list-like sentences linked linearly with *and* or *then*. |
| **A2** | `28–45` | Groups related sentences using high-frequency connectors (*and, but, because, first, after that*); minimal paragraph architecture. |
| **B1** | `46–61` | Coherent linear sequence of points with clear beginning, reason, and conclusion; relies on standard overt transitions (*First, Second, However, In conclusion*) that occasionally feel mechanical. |
| **B2** | `62–77` | Clear thesis-driven paragraphing where claims are supported by relevant examples or counter-arguments; varied cohesive devices (*moreover, nevertheless, by contrast, consequently*), pronoun/lexical referencing, and logical progression without abrupt jumps. |
| **C1** | `78–90` | Smooth, tightly woven argument structure using implicit lexical cohesion, thematic sentence openings, summary nouns (*this tension, such shifts*), and nuanced concession-rebuttal arcs rather than formulaic transition lists. |
| **C2** | `91–100` | Effortless, publication-grade macro- and micro-coherence; pacing, paragraph cadence, and discourse framing guide the reader or listener seamlessly through complex synthesis. |

### 2.4 Register & Pragmatics (Sociolinguistic Appropriateness & Task Fulfillment)

| Band | Index | Observable Evidence in Learner Production |
| --- | --- | --- |
| **A1** | `0–27` | Handles basic polite greetings, requests (*please, thank you*), and literal factual answers within a neutral survival register. |
| **A2** | `28–45` | Communicates routine social exchanges, invitations, and apologies politely (*Could we move it to Thursday?*) using everyday neutral phrasing. |
| **B1** | `46–61` | Neutral-to-informal register adequate for personal and general workplace topics; may mix casual conversational markers (*a lot of stuff, kids, gonna, you guys*) into semi-formal opinion writing. |
| **B2** | `62–77` | Adjusts tone consciously between informal correspondence and formal/analytical prose; expresses stance, politeness, and degrees of certainty appropriately, with occasional colloquial slips under cognitive load. |
| **C1** | `78–90` | Sustained command of academic, professional, or conversational register suited to audience and genre; deploys epistemic hedging (*appears to, tends to, arguably*), qualified critique, and implicature naturally. |
| **C2** | `91–100` | Appreciates and deploys fine sociolinguistic nuances, understatement, dry irony, persuasive rhetoric, and seamless register shifts for deliberate communicative effect. |

---

## 3. Two-Stage Adaptive Diagnostic Placement Protocol (Day 1)

Designed to finish in **6–8 minutes**, work **100% deterministically offline**, and upgrade seamlessly with qualitative AI writing evaluation when connected.

### 3.1 Routing Architecture & Basal Credits

The bank contains **18 calibrated items** (`A1`–`C2` × 3 sub-skills: **G** Grammar/Morphosyntax, **V** Lexis & Collocation, **R** Reading Pragmatics & Register).

1. **Stage 1 — Anchor Routing Block (6 items along the A2–B2 spine)**:
   - Administer in order: `A2-G`, `A2-V`, `B1-G`, `B1-V`, `B1-R`, `B2-G`.
   - Compute `stage1Score ∈ [0..6]`.
2. **Stage 2 — Adaptive Discrimination Block**:
   - **Foundation Route (`stage1Score` is `0–2`)**:
     - Administer `+6 items` (`12` total objective items): `A1-G`, `A1-V`, `A1-R`, `A2-R`, `B2-V`, `B2-R`.
     - Unadministered ceiling items (`C1-*`, `C2-*`) receive `0` credit.
   - **Independent Route (`stage1Score` is `3–4`)**:
     - Administer `+6 items` (`12` total objective items): `A2-R`, `B2-V`, `B2-R`, `C1-G`, `C1-V`, `C1-R`.
     - Basal credit: `A1-G`, `A1-V`, `A1-R` are credited `3 / 3`. Unadministered `C2-*` receive `0`.
   - **Proficient Route (`stage1Score` is `5–6`)**:
     - Administer `+8 items` (`14` total objective items): `B2-V`, `B2-R`, `C1-G`, `C1-V`, `C1-R`, `C2-G`, `C2-V`, `C2-R`.
     - Basal credit: `A1-G`, `A1-V`, `A1-R` (`3 / 3`) + `A2-R` (`1 / 1`) are credited (`4` basal points).

### 3.2 Floor-Mastery Guard & Sub-Skill Calculation

- Sum total credited items `S ∈ [0..18]` and per-skill totals `S_G, S_V, S_R ∈ [0..6]` (mapping per-skill `0..6` as: `0–1 → A1`, `2 → A2`, `3 → B1`, `4 → B2`, `5 → C1`, `6 → C2`).
- Compute raw band from `S` via Section 1 (`0–3 A1`, `4–6 A2`, `7–9 B1`, `10–12 B2`, `13–15 C1`, `16–18 C2`).
- **Floor-Mastery Rule (Mandatory)**: A learner **cannot place at band `L`** unless they earned **`>= 2 / 3` credited items on band `L - 1`**. Walk upward from `A1`: the highest band `L` whose raw score threshold is met *and* every lower band `A1..L-1` has `>= 2/3` mastery becomes the validated objective band (clamping `cefr_index` to the top of the highest validated band if capped by the floor guard). This prevents lucky multiple-choice guesses at `C1`/`C2` from inflating an unstable `B1` foundation.
- **Error Ledger Seeding**: Every missed objective item at or within `+1` band above the validated level seeds an initial `Stage: 1` row in `Profile.md`'s `Error & Concept Ledger` using its canonical Error Tag below.

### 3.3 Complete 18-Item Calibrated Diagnostic Bank

| ID | Band & Skill | Stem | Options (`*` = Key) | Canonical Concept / Error Tag |
| --- | --- | --- | --- | --- |
| `A1-G` | A1 Grammar | `"Where ___ your brother work?" — "In a small café near the station."` | A) is · B) do · **C) does\*** · D) are | `Present Simple Auxiliaries` |
| `A1-V` | A1 Lexis | `"I usually ___ breakfast at seven o'clock before I leave home."` | **A) have\*** · B) do · C) go · D) take | `Everyday Verb Phrases` |
| `A1-R` | A1 Reading | *Notice: "Library closed Sunday. Open Monday–Saturday, 9:00–18:00."* When can you borrow a book? | A) Sunday morning · **B) Tuesday afternoon\*** · C) Every evening at 20:00 · D) Only on Mondays | `Basic Factual Scanning` |
| `A2-G` | A2 Grammar | `"We ___ walking home when it suddenly started to rain."` | A) did · B) are · C) have · **D) were\*** | `Past Continuous vs Simple Past` |
| `A2-V` | A2 Collocation | `"I missed the early train, so I had to ___ a taxi to the airport."` | A) make · **B) take\*** · C) bring · D) carry | `Transport & Travel Collocations` |
| `A2-R` | A2 Reading | *Email: "Hi Sam, I can't make Tuesday's meeting after all—could we move it to Thursday afternoon?"* Why is Alex writing? | A) To cancel the project · **B) To reschedule their meeting\*** · C) To invite Sam to dinner · D) To ask for Thursday's notes | `Everyday Pragmatics` |
| `B1-G` | B1 Grammar | `"She ___ in Lisbon since 2021, and she still loves the neighborhood."` | A) lives · B) lived · **C) has lived\*** · D) is living | `Present Perfect Duration` |
| `B1-V` | B1 Collocation | `"If we double-check the figures now, we won't ___ careless mistakes later."` | A) do · **B) make\*** · C) build · D) take | `Make vs Do Collocations` |
| `B1-R` | B1 Reading | *"While the documentary moves slowly at first, its final twenty minutes make it well worth watching."* What is the reviewer's overall opinion? | A) Only watch the first 20 minutes · B) It is too slow to enjoy · **C) Despite a slow start, he recommends it\*** · D) It should have been twenty minutes longer | `Concessive Clauses` |
| `B2-G` | B2 Grammar | `"If the team ___ the backup server last week, yesterday's outage wouldn't have happened."` | A) tested · B) would test · C) has tested · **D) had tested\*** | `Counterfactual Conditionals` |
| `B2-V` | B2 Collocation | `"After months of failed prototypes, the lab finally ___ a major breakthrough."` | A) did · **B) made\*** · C) formed · D) took | `Make vs Do Collocations` |
| `B2-R` | B2 Register | Which sentence is most appropriate in a formal report to a client? | A) Lots of bugs popped up last month. · B) We messed up the timeline a bit. · **C) Several integration delays affected the Q3 schedule.\*** · D) You guys need to send the files ASAP. | `Formal & Professional Register` |
| `C1-G` | C1 Grammar | `"Seldom ___ such a coherent synthesis of empirical data and historical context."` | A) one encounters · B) we have encountered · **C) does one encounter\*** · D) is encountering | `Negative Inversion` |
| `C1-V` | C1 Lexis | `"New coastal wetlands were planted to ___ the impact of seasonal storm surges."` | **A) mitigate\*** · B) aggravate · C) evade · D) abstain | `Academic Hedging & Precision Verbs` |
| `C1-R` | C1 Pragmatics | *"The committee's proposal is admirably ambitious, though conspicuously silent on how the recurrent costs will be funded."* The author implies the proposal is: | A) Ready for immediate approval · **B) Visionary in scope but financially incomplete\*** · C) Entirely lacking in ambition · D) Overly focused on minor budget details | `Pragmatic Hedging & Critique` |
| `C2-G` | C2 Grammar | `"___ the regulator to tighten capital requirements next quarter, smaller lenders would face immediate consolidation."` | A) Should · B) Had · **C) Were\*** · D) Supposing | `Subjunctive & Formal Conditionals` |
| `C2-V` | C2 Collocation | `"Her outwardly conciliatory keynote ___ a fierce determination to overhaul the board."` | **A) belied\*** · B) betrayed to · C) colluded · D) forestalled | `C2 Lexical Nuance` |
| `C2-R` | C2 Register | *"To call the three-hour onboarding form 'streamlined' requires an unusually generous elasticity of definition."* The tone of this remark is: | A) Enthusiastically supportive · B) Neutrally descriptive · **C) Dryly ironic\*** · D) Urgently alarmed | `Stylistic Irony & Tone` |

### 3.4 Stage 3 — Tiered Diagnostic Writing Prompts

Route automatically from the Stage 1+2 objective band (allowing the learner to step ±1 tier if desired):

- **Tier 1 (`A1–A2` · Target: `35–70 words`)**:
  > *"Write a short message to a new English-speaking friend about your typical morning and one place in your city you enjoy visiting, and why."*
- **Tier 2 (`B1–B2` · Target: `90–150 words`)**:
  > *"Many people say smartphones and instant notifications make deep work harder, while others find digital tools essential. Share your experience and argue whether technology helps or hurts your daily focus."*
- **Tier 3 (`C1–C2` · Target: `130–220 words`)**:
  > *"As AI systems take over routine drafting and analysis, some argue human expertise will atrophy, while others believe standards of judgment and taste will rise. Evaluate both perspectives and defend a nuanced position."*

**Combining Objective & Writing Scores**:
- Offline deterministic heuristic bounds `writing_level` within `±1` band of the objective band using word count vs tier target, mean clause length, discourse marker tier (`because/so/when` → A2; `although/however/while/which` → B1–B2; `whereas/albeit/nonetheless/provided that` → C1–C2), and moving-window type-token diversity.
- With AI evaluation (`evaluation: ai-enhanced`), compute `writing_index` from the 4 analytic scales (`Range`, `Accuracy`, `Coherence`, `Register`) and blend `cefr_index = round(objective_index * 0.6 + writing_index * 0.4)` (keeping `speaking_index` initialized conservatively at `max(15, cefr_index - 10)` until the learner completes their first Speaking Studio session).

---

## 4. Level-Specific Pushed Output Scaffolding (`A1` → `C2`)

Every exercise must meet the learner at their exact band (`i + 1` intelligible stretch, never `i + 3` frustration):

| Band | Writing Word Target | Speaking Target | Scaffolding & Pushed Output Target Design | Feedback Focus & Tone |
| --- | --- | --- | --- | --- |
| **A1** | `35–60 words` | `30–45 sec` | Provide 2–3 **starter sentence frames** (*"Every morning, I usually..."*, *"My favorite place is ___ because..."*) and a 4-word helpful vocabulary bank. Ask for concrete personal facts. | Maximum **2–3 gentle core patterns** (basic verb agreement, *have/do/go* everyday verbs, word order) + warm encouragement on intelligible communication. Never critique advanced register. |
| **A2** | `60–90 words` | `45–60 sec` | Provide situational bullet prompts (past weekend, routine email, travel story) and 2 Pushed Output targets such as *"Include one past continuous frame (`was/were + -ing`)"* and *"Connect two ideas with `because` or `so`"*. | **3 high-frequency patterns**: past vs present tense consistency, prepositions of time/place, everyday transport/routine collocations. |
| **B1** | `100–150 words` | `60–90 sec` | Structured 2-paragraph opinion or narrative prompts; 2–3 Pushed Output checkboxes targeting present perfect duration, first/second conditionals, relative clauses, and *make vs do* partnerships. | **3–4 systemic patterns**: tense/aspect boundaries (past simple vs present perfect), clause linking beyond *and/but*, high-utility verb-noun collocations. |
| **B2** | `140–220 words` | `90–120 sec` | Analytical essays, workplace proposals, or debate prompts requiring claim + concession + support. Pushed Output targets weave due `[[Study Notes/...]]` (counterfactual conditionals, active vs passive progressive, formal preposition collocations). | **4–5 high-leverage patterns**: aspectual precision, verb-noun & noun-preposition collocations, eliminating conversational fillers (*a lot of, really big*) in analytical register. |
| **C1** | `200–300 words` | `2–3 min` | Nuanced critiques, policy memos, synthesis of competing trade-offs, or register-shift rewrites. Pushed Output targets challenge syntactic variety (negative inversion, participial clauses, epistemic hedging verbs like *mitigate, underscore, warrant*). | **4–5 precision refinements**: subtle collocational naturalness, thematic sentence cohesion, pragmatic hedging vs overstatement, concision over wordy nominalizations. |
| **C2** | `250–350 words` | `2–3 min` | Editorial essays, executive briefings, rhetorical re-framing across audiences (e.g., technical postmortem → board summary). Pushed Output targets focus on stylistic cadence, subjunctive inversion, understatement, and idiomatic economy. | **3–5 stylistic & idiomatic nuances**: rhythm, connotation contrast (*belie* vs *betray*), register calibration, and rhetorical sharpness—treating the learner as an accomplished peer writer. |
