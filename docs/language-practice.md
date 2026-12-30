# English practice in the daily note

Open **Language** in a daily note with the Language plugin enabled. On a first visit, **Try a sample** works offline without saving. Choosing a level changes the sample. Placement and manual setup remain separate ways to start a profile.

## A round in practice

1. **Recall.** The app chooses up to three due patterns, oldest first. An empty profile starts with practice at your level. A card may contain a marked phrase from your own reviewed writing or transcript, a study-note check, or a level-appropriate gap. Type a correction before seeing an example. **Show answer** lets you study and retry.
2. **Use it.** After the first pass, express the same ideas in a different setting. For example, after a past conditional about missing a train, explain how earlier testing might have changed a project deadline. Write a sentence or say it aloud. Compare it with one model and a specific criterion. **Retell it** hides the model so you can say it again.
3. **Choose the next dates.** Review the proposed dates before choosing **Save review dates**. The round uses the date of the selected daily note. A successful independent attempt on both passes moves an existing due pattern one stage along the 1, 3, 7, 14 and 30 day schedule. Needing help on either pass brings the pattern back the following day. Skips, samples, early practice and **Practice corrections** immediately after a lesson keep dates unchanged.

The comparison recognizes listed answers and lets you judge alternatives. The second pass is self-assessed. Spoken answers in a round use no microphone. The separate Speaking lesson still has its explicit transcription controls.

## Why these choices

- **An answer before an example.** Repeated retrieval of foreign vocabulary improved delayed recall in a controlled experiment. A smaller vocabulary experiment found a benefit for production when learners practiced producing the form. In each round, you type the first answer without a list of choices. [Karpicke and Roediger, 2008](https://pubmed.ncbi.nlm.nih.gov/18276894/) and [Yanagisawa, 2016](https://www.jstage.jst.go.jp/article/katejournal/30/0/30_11/_article/-char/en).
- **A different task after correction.** One study found gains for hypothetical conditionals, with no detectable gain for the indefinite article. A second study found that gains disappeared on a harder task. This is why the learner needs another example in a fresh situation and can ask for more practice. [Shintani, Ellis and Suzuki, 2014](https://onlinelibrary.wiley.com/doi/10.1111/lang.12029) and [the revision study in System, 2020](https://www.sciencedirect.com/science/article/pii/S0346251X20307016).
- **Mixed practice over time.** Interleaving English structures produced more errors in training and better delayed grammatical judgments in one study. A meta-analysis of 48 experiments with 3,411 participants found a spacing benefit and similar performance for equal and expanding intervals. Epizen keeps the existing intervals for compatibility. Neither the exact day gaps nor the three-pattern limit has been validated as optimal. [Nakata and Suzuki, 2019](https://onlinelibrary.wiley.com/doi/10.1111/modl.12581) and [Kim and Webb, 2022](https://onlinelibrary.wiley.com/doi/abs/10.1111/lang.12479).
- **Retelling.** An experiment with 24 English learners found retained fluency benefits from repeating a speech. The optional short retell is a practical adaptation. It does not measure speaking quality. [De Jong and Perfetti, 2011](https://research.vu.nl/en/publications/fluency-training-in-the-esl-classroom-an-experimental-study-of-fl/).
- **Specific checks.** Learners can compare an answer with a concrete target, such as putting the auxiliary before the subject after a fronted negative adverb. CEFR labels guide practice difficulty and remain estimates. [Council of Europe guidance on classroom assessment](https://www.coe.int/en/web/common-european-framework-reference-languages/classroom-assessment).

## What gets saved

A round keeps answers in memory only. Saving updates the stage, last-seen date and next due date of the matched rows in the configured `Profile.md`. The app checks each row by identity and original values, then uses a conditional write. A changed schedule stops the save and keeps the preview available. Reviews add no lessons, proficiency points, recorded minutes, study notes, calendar events or daily links. Regular lessons still use the existing explicit save and review actions.

## Checking the behavior

Run `npm test -- src/lib/language src/components/language src/components/periodic/DayPage.language.test.tsx`. The tests cover the first visit, B2 conditionals and C1 inversion on different days, missed and assisted attempts, profile conflicts, and round trips through Markdown. The isolated desktop journey in `e2e/specs/language.e2e.ts` also compares a temporary vault snapshot before and after the date preview.

## Daily overview cost

The overview now checks lesson dates in frontmatter before parsing the body. Renaming a file does not change the selected day. A lesson page reads study cards without loading the complete lesson history.

In one local run, the day lookup took **19.172 ms before and 1.449 ms after** in median JavaScript main-thread CPU time. The comparison used Epizen v0.38.0 (`ce0e821`) and the updated scan in one Node 26 process. The fixture had 9,000 ordinary notes, 1,000 checked lessons on consecutive dates and one linked study card. The test read the last day, alternated the order of the two scans, discarded two warm-up pairs and checked all 15 measured pairs for identical lesson data, including the resolved study-note link. This measures a warm, in-memory lookup. App startup, rendering and disk access are outside the measurement.
