import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type JSX } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import {
  createManualProfile,
  DEFAULT_LANGUAGE_SETTINGS,
  parseProfile,
  serializeProfile,
  serializeStudyNote,
} from '../../lib/language';
import {
  REPORT_LANGUAGE_EVALUATION_TOOL,
  type LanguageAiConfig,
} from '../../lib/language/ai';
import { LanguageTab, type LanguageTabProps } from './LanguageTab';

vi.mock('../../lib/api');

const TEST_ROOT = '/tmp/epizen-language-vault';
const TEST_DATE = '2026-08-10';

const DEFAULT_AI_CONFIG: LanguageAiConfig = {
  enabled: true,
  provider: 'codex',
  model: 'gpt-5.4',
  effort: 'medium',
};

interface FakeVault {
  files: Map<string, string>;
  orderLog: string[];
}

function createFakeVault(initial: Readonly<Record<string, string>> = {}): FakeVault {
  const files = new Map<string, string>(Object.entries(initial));
  const orderLog: string[] = [];

  vi.mocked(api.vaultStatus).mockResolvedValue({
    state: 'open',
    name: 'Language Vault',
    root: TEST_ROOT,
  });

  vi.mocked(api.readNote).mockImplementation((path: string) => {
    const found = files.get(path);
    if (found === undefined) {
      return Promise.reject(new Error(`no such file in the vault: ${path}`));
    }
    return Promise.resolve(found);
  });

  vi.mocked(api.createNote).mockImplementation((path: string, text: string) => {
    orderLog.push(`createNote:${path}`);
    if (files.has(path)) {
      return Promise.reject(new Error(`a file with this name already exists: ${path}`));
    }
    files.set(path, text);
    return Promise.resolve();
  });

  vi.mocked(api.writeNoteScoped).mockImplementation(
    (_root: string, path: string, text: string, expected: string) => {
      orderLog.push(`writeNoteScoped:${path}`);
      const current = files.get(path);
      if (current === undefined) {
        return Promise.reject(new Error(`no such file in the vault: ${path}`));
      }
      if (current !== expected) {
        return Promise.reject(new Error(`the note changed on disk since it was opened: ${path}`));
      }
      files.set(path, text);
      return Promise.resolve();
    },
  );

  return { files, orderLog };
}

function StatefulHarness({
  vault,
  overrides = {},
}: {
  vault: FakeVault;
  overrides?: Partial<LanguageTabProps>;
}): JSX.Element {
  const [texts, setTexts] = useState<Map<string, string>>(() => new Map(vault.files));
  const filePaths = [...texts.keys()];

  return (
    <LanguageTab
      date={TEST_DATE}
      dailyNotePath="Daily/2026-08-10.md"
      dailyNoteTitle="2026-08-10"
      vaultRoot={TEST_ROOT}
      settings={DEFAULT_LANGUAGE_SETTINGS}
      aiConfig={DEFAULT_AI_CONFIG}
      filePaths={filePaths}
      texts={texts}
      onOpenNote={vi.fn()}
      onOpenSettings={vi.fn()}
      onNoteSaved={(savedPath, savedText) => {
        setTexts((prev) => {
          const next = new Map(prev);
          next.set(savedPath, savedText);
          return next;
        });
      }}
      onRefreshVault={() => {
        setTexts(new Map(vault.files));
        return Promise.resolve();
      }}
      {...overrides}
    />
  );
}

describe('LanguageTab', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('completes the Day-1 adaptive placement wizard and writes Profile.md and Assessments/Placement.md', async () => {
    const vault = createFakeVault();
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });
    const user = userEvent.setup();

    render(<StatefulHarness vault={vault} />);

    // Day-1 Welcome Card renders when unassessed.
    expect(screen.getByTestId('language-day1-card')).toBeVisible();
    expect(screen.getByText('Find your starting level')).toBeVisible();

    await user.click(screen.getByTestId('start-placement-button'));
    expect(screen.getByTestId('placement-wizard')).toBeVisible();

    // Answer Stage 1 (6 items) + adaptive Stage 2 items until reaching Stage 3 writing prompt.
    for (let guard = 0; guard < 16; guard += 1) {
      if (screen.queryByTestId('placement-writing-input')) break;
      await user.click(screen.getByTestId('placement-option-1'));
      await user.click(screen.getByTestId('placement-continue'));
    }

    const writingField = screen.getByTestId('placement-writing-input');
    fireEvent.change(writingField, {
      target: {
        value:
          'Although instant notifications help teams coordinate quickly, constant interruptions make deep work harder. However, clear daily focus blocks allow digital tools to support serious thinking.',
      },
    });

    await user.click(screen.getByTestId('placement-finish'));

    await waitFor(() => {
      expect(screen.getByTestId('placement-result')).toBeVisible();
    });

    expect(vault.files.has('English/Profile.md')).toBe(true);
    expect(vault.files.has('English/Assessments/2026-08-10 Placement.md')).toBe(true);

    // Zero Study Notes are ever created during placement.
    const studyNotePaths = [...vault.files.keys()].filter((p) =>
      p.startsWith('English/Study Notes/'),
    );
    expect(studyNotePaths).toEqual([]);

    const savedProfile = parseProfile(vault.files.get('English/Profile.md') ?? '');
    expect(savedProfile).toBeDefined();
    expect(savedProfile?.assessedOn).toBe(TEST_DATE);

    await user.click(screen.getByTestId('placement-complete'));
    await waitFor(() => {
      expect(screen.getByTestId('language-skill-strip')).toBeVisible();
    });
  });

  it('creates a custom "future of AI" essay, saves before AI grading, highlights inline spans, syncs the feedback rail, links existing Study Notes, and only creates a new Study Note upon explicit Save', async () => {
    const initialProfile = serializeProfile(createManualProfile('B2', TEST_DATE, 20), 'English');
    const existingPpcNote = serializeStudyNote(
      {
        title: 'Present Perfect Continuous',
        category: 'Grammar',
        cefr: 'B2',
        corePrinciple: 'Use have/has been + verb-ing for active ongoing work.',
        contrastPairs: [
          {
            incorrect: 'Researchers have been studied AI.',
            correct: 'Researchers have been studying AI.',
          },
        ],
        practiceCues: ['Check active vs passive progressive verbs.'],
      },
      { folder: 'English', date: TEST_DATE },
    );

    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
      'English/Study Notes/Present Perfect Continuous.md': existingPpcNote,
    });

    const onOpenNote = vi.fn();
    const onRecordDailyActivity = vi.fn((lessonPath: string) => {
      vault.orderLog.push(`dailyLink:${lessonPath}`);
      return Promise.resolve(undefined);
    });

    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: true });
    vi.mocked(api.assistantRespond).mockImplementation(() => {
      vault.orderLog.push('assistantRespond');
      return Promise.resolve({
        status: 'completed',
        output: [
          {
            type: 'function_call',
            call_id: 'call-eval-ai-essay',
            name: REPORT_LANGUAGE_EVALUATION_TOOL,
            arguments: JSON.stringify({
              cefrEstimate: 'B2',
              evaluationLabel: 'B2+',
              score: 74,
              rubric: {
                range: 76,
                accuracy: 68,
                coherence: 78,
                register: 74,
              },
              summary:
                'Clear analytical thesis on AI; watch active progressive forms and verb-noun collocations.',
              issues: [
                {
                  category: 'grammar',
                  concept: 'Present Perfect Continuous',
                  errorTag: 'active-progressive',
                  exactQuote: 'have been studied',
                  occurrence: 1,
                  replacement: 'have been studying',
                  explanation:
                    'Researchers are performing the action, so use active have been studying.',
                  noticingCue: 'Ask whether the subject performs or receives the ongoing action.',
                  severity: 'moderate',
                  band: 'B2',
                  studyNoteTitle: 'Present Perfect Continuous',
                },
                {
                  category: 'collocation',
                  concept: 'Make vs Do Collocations',
                  errorTag: 'verb-noun-collocation',
                  exactQuote: 'did a major breakthrough',
                  occurrence: 1,
                  replacement: 'made a major breakthrough',
                  explanation: 'Breakthroughs and discoveries collocate with make or achieve.',
                  noticingCue: 'Check whether the noun names an outcome created (make).',
                  severity: 'moderate',
                  band: 'B2',
                  studyNoteTitle: 'Make vs Do Collocations',
                },
                {
                  category: 'strength',
                  concept: 'Concessive Framing',
                  errorTag: '',
                  exactQuote: 'Although automation accelerates routine drafting',
                  occurrence: 1,
                  replacement: '',
                  explanation: 'Effective concessive clause setting up your argument.',
                  noticingCue: '',
                  severity: 'minor',
                  band: 'B2',
                  studyNoteTitle: '',
                },
              ],
              strengths: ['Strong concessive framing'],
              reformulation:
                'Researchers have been studying neural architectures for decades, and last year labs made a major breakthrough.',
              studyNoteProposals: [
                {
                  title: 'Make vs Do Collocations',
                  category: 'Collocation',
                  cefr: 'B2',
                  corePrinciple:
                    'Outcomes, breakthroughs, decisions, and mistakes pair with make rather than do.',
                  learnerOriginal: 'labs did a major breakthrough',
                  learnerRevised: 'labs made a major breakthrough',
                  contrastPairs: [
                    {
                      incorrect: 'did a major breakthrough',
                      correct: 'made a major breakthrough',
                      note: 'achievement outcome',
                    },
                  ],
                  practiceCues: ['Use make with breakthrough, progress, and decision.'],
                },
              ],
              nextFocus: ['Make vs Do Collocations'],
            }),
          },
        ],
      });
    });

    const user = userEvent.setup();
    render(
      <StatefulHarness
        vault={vault}
        overrides={{ onOpenNote, onRecordDailyActivity }}
      />,
    );

    // 1. Request a custom essay about the future of AI.
    const topicInput = screen.getByTestId('custom-topic-input');
    await user.type(topicInput, 'write an essay about the future of AI');
    await user.click(screen.getByTestId('create-custom-exercise-button'));

    expect(screen.getByText('Writing: The Future of AI')).toBeVisible();

    const essayProse =
      'Researchers have been studied neural architectures for decades, and last year labs did a major breakthrough. Although automation accelerates routine drafting, human judgment still matters.';
    const proseInput = screen.getByTestId('writing-prose-input');
    fireEvent.change(proseInput, { target: { value: essayProse } });

    // 2. Click Finish & Check.
    await user.click(screen.getByTestId('finish-and-check-button'));

    await waitFor(() => {
      expect(screen.getByTestId('feedback-rail')).toBeVisible();
    });

    // 3. Prove Save-First Guarantee: lesson note & daily activity link saved BEFORE assistantRespond!
    const expectedLessonPath = 'English/Lessons/2026-08-10 Writing - The Future of AI.md';
    const firstCreateIdx = vault.orderLog.indexOf(`createNote:${expectedLessonPath}`);
    const dailyLinkIdx = vault.orderLog.indexOf(`dailyLink:${expectedLessonPath}`);
    const aiCallIdx = vault.orderLog.indexOf('assistantRespond');
    expect(firstCreateIdx).toBeGreaterThanOrEqual(0);
    expect(dailyLinkIdx).toBeGreaterThan(firstCreateIdx);
    expect(aiCallIdx).toBeGreaterThan(dailyLinkIdx);

    // Learner prose in saved Markdown remains 100% untouched.
    const savedLessonMd = vault.files.get(expectedLessonPath) ?? '';
    expect(savedLessonMd).toContain(essayProse);

    // 4. Verify inline error highlights & synchronized feedback rail selection.
    const spans = screen.getAllByTestId('lang-span');
    expect(spans).toHaveLength(3);
    const collocationSpan = spans.find((el) => el.textContent === 'did a major breakthrough');
    expect(collocationSpan).toBeDefined();
    expect(collocationSpan).toHaveAttribute('data-kind', 'collocation');

    await user.click(collocationSpan!);
    expect(collocationSpan).toHaveAttribute('aria-pressed', 'true');

    const feedbackCards = screen.getAllByTestId('feedback-card');
    const selectedCards = feedbackCards.filter(
      (card) => card.getAttribute('data-selected') === 'true',
    );
    expect(selectedCards).toHaveLength(1);
    expect(selectedCards[0]).toHaveTextContent('Make vs Do Collocations');
    expect(within(selectedCards[0]!).getByText('did a major breakthrough').tagName).toBe('DEL');
    expect(within(selectedCards[0]!).getByText('made a major breakthrough').tagName).toBe('INS');

    // 5. Verify existing Study Note wikilink opens the note via onOpenNote.
    const existingNoteChip = screen.getByTestId('existing-study-note-chip');
    expect(existingNoteChip).toHaveTextContent(
      'Check your note → [[Present Perfect Continuous]]',
    );
    await user.click(existingNoteChip);
    expect(onOpenNote).toHaveBeenCalledWith(
      'English/Study Notes/Present Perfect Continuous.md',
    );

    // 6. Verify Conscious Study Note Guarantee: Make vs Do Collocations was NOT auto-created!
    expect(vault.files.has('English/Study Notes/Make vs Do Collocations.md')).toBe(false);

    // Open StudyNoteSheet -> verify still NOT written before Save -> click Save Study Note.
    await user.click(screen.getByTestId('create-study-note-chip'));
    expect(screen.getByTestId('study-note-sheet')).toBeVisible();
    expect(vault.files.has('English/Study Notes/Make vs Do Collocations.md')).toBe(false);

    await user.click(screen.getByTestId('save-study-note'));
    await waitFor(() => {
      expect(screen.queryByTestId('study-note-sheet')).not.toBeInTheDocument();
    });

    expect(vault.files.has('English/Study Notes/Make vs Do Collocations.md')).toBe(true);
    expect(vault.files.get('English/Study Notes/Make vs Do Collocations.md')).toContain(
      '# Make vs Do Collocations',
    );
  });

  it('keeps the saved lesson intact and falls back to offline evaluation with retry & settings actions when AI fails', async () => {
    const initialProfile = serializeProfile(createManualProfile('B2', TEST_DATE, 20), 'English');
    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
    });

    const onOpenSettings = vi.fn();
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: true });
    vi.mocked(api.assistantRespond).mockRejectedValueOnce(new Error('Codex service timed out'));

    const user = userEvent.setup();
    render(
      <StatefulHarness
        vault={vault}
        overrides={{ onOpenSettings }}
      />,
    );

    const proseInput = screen.getByTestId('writing-prose-input');
    const draft =
      'Our engineering team did a major breakthrough last quarter, although deployment still depends on careful testing.';
    fireEvent.change(proseInput, { target: { value: draft } });

    await user.click(screen.getByTestId('finish-and-check-button'));

    const banner = await screen.findByTestId('language-ai-banner');
    expect(banner).toHaveTextContent(/saved safely to vault/i);
    expect(banner).toHaveTextContent(/Codex service timed out/i);

    // Lesson was saved on disk before the AI failure and got offline deterministic feedback.
    const savedLessonPaths = [...vault.files.keys()].filter((p) =>
      p.startsWith('English/Lessons/'),
    );
    expect(savedLessonPaths).toHaveLength(1);
    expect(vault.files.get(savedLessonPaths[0]!)).toContain(draft);

    // Clicking "Connect AI in Language settings" routes to Language settings.
    await user.click(screen.getByTestId('connect-ai-settings'));
    expect(onOpenSettings).toHaveBeenCalledWith('language');
  });

  it('preserves the learner’s unsaved prose and offers non-destructive copy recovery on a disk conflict', async () => {
    const initialProfile = serializeProfile(createManualProfile('B2', TEST_DATE, 20), 'English');
    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
    });
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });

    const user = userEvent.setup();
    render(<StatefulHarness vault={vault} />);

    // First save an initial draft so a baseline exists on disk.
    const proseInput = screen.getByTestId('writing-prose-input');
    fireEvent.change(proseInput, { target: { value: 'Initial paragraph saved cleanly.' } });
    await user.click(screen.getByTestId('save-draft-button'));

    const lessonPath = [...vault.files.keys()].find((p) => p.startsWith('English/Lessons/'));
    expect(lessonPath).toBeDefined();

    // Simulate an external edit modifying the file on disk behind our session's back!
    const diskContent = vault.files.get(lessonPath!)!;
    vault.files.set(lessonPath!, `${diskContent}\n<!-- External edit on disk -->\n`);

    // Learner continues writing unsaved prose and clicks Finish & Check.
    const preciousUnsavedProse =
      'My carefully crafted unsaved second paragraph that must never be lost on conflict.';
    fireEvent.change(proseInput, { target: { value: preciousUnsavedProse } });
    await user.click(screen.getByTestId('finish-and-check-button'));

    const alert = await screen.findByTestId('language-conflict-alert');
    expect(alert).toBeVisible();
    expect(screen.getByTestId('conflict-preserved-draft')).toHaveTextContent(
      preciousUnsavedProse,
    );

    // External disk edit was NOT overwritten!
    expect(vault.files.get(lessonPath!)).toContain('<!-- External edit on disk -->');
    // Editor still holds the learner's unsaved prose!
    expect(screen.getByTestId('writing-prose-input')).toHaveValue(preciousUnsavedProse);

    // 1-click Save as recovered copy creates a new non-conflicting note without touching the original.
    await user.click(screen.getByTestId('recover-conflict-copy'));
    await waitFor(() => {
      expect(screen.queryByTestId('language-conflict-alert')).not.toBeInTheDocument();
    });

    const recoveredPath = [...vault.files.keys()].find((p) => p.includes('(Recovered)'));
    expect(recoveredPath).toBeDefined();
    expect(vault.files.get(recoveredPath!)).toContain(preciousUnsavedProse);
    expect(vault.files.get(lessonPath!)).toContain('<!-- External edit on disk -->');
  });

  it('supports manual Day-1 level setup, Grammar 5-item micro-sets, "+ Add today’s sentence to note", and explicit Curriculum Guide creation', async () => {
    const existingNote = serializeStudyNote(
      {
        title: 'Make vs Do Collocations',
        category: 'Collocation',
        cefr: 'B1',
        corePrinciple: 'Use make for outcomes and breakthroughs; use do for routine tasks.',
        contrastPairs: [
          {
            incorrect: 'do a mistake',
            correct: 'make a mistake',
          },
        ],
        practiceCues: ['Scan drafts for do + outcome nouns.'],
      },
      { folder: 'English', date: TEST_DATE },
    );

    const vault = createFakeVault({
      'English/Study Notes/Make vs Do Collocations.md': existingNote,
    });
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });

    const user = userEvent.setup();
    render(<StatefulHarness vault={vault} />);

    // Manual Day-1 setup -> B2
    await user.click(screen.getByTestId('set-level-manually-button'));
    await user.click(screen.getByTestId('manual-band-B2'));
    await user.click(screen.getByTestId('confirm-manual-level'));

    await waitFor(() => {
      expect(screen.getByTestId('language-skill-strip')).toBeVisible();
    });
    expect(vault.files.has('English/Profile.md')).toBe(true);

    // Explicit Curriculum Guide creation (never created before user clicks + Guide)
    expect(vault.files.has('English/Curriculum Guide.md')).toBe(false);
    await user.click(screen.getByTestId('create-curriculum-guide'));
    await waitFor(() => {
      expect(vault.files.has('English/Curriculum Guide.md')).toBe(true);
    });
    expect(vault.files.get('English/Curriculum Guide.md')).toContain(
      '[[English/Study Notes/Make vs Do Collocations|Make vs Do Collocations]]',
    );

    // Append today's sentence to existing Study Note after deterministic Writing check
    const proseInput = screen.getByTestId('writing-prose-input');
    fireEvent.change(proseInput, {
      target: {
        value:
          'Last week our research group did a breakthrough in optical sensors, although calibration took patience.',
      },
    });
    await user.click(screen.getByTestId('finish-and-check-button'));

    await waitFor(() => {
      expect(screen.getByTestId('existing-study-note-chip')).toBeVisible();
    });

    await user.click(screen.getByTestId('append-study-note-chip'));
    await waitFor(() => {
      expect(vault.files.get('English/Study Notes/Make vs Do Collocations.md')).toContain(
        '- **Original:** "did a breakthrough"',
      );
    });

    // Switch to Grammar mode and complete an item using Duolingo-style tap-to-answer (zero Hint spoiler pills!)
    await user.click(screen.getByTestId('mode-pill-grammar'));
    expect(screen.getByTestId('drills-list')).toBeVisible();
    expect(screen.queryByText(/^Hint:/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('start-recommended-button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Grammar Lab:/i)).not.toBeInTheDocument();

    const firstCard = screen.getByTestId('drill-card-1');
    const optionButtons = within(firstCard).queryAllByRole('radio');
    if (optionButtons.length > 0) {
      await user.click(optionButtons[0]!);
    } else {
      await user.click(screen.getByTestId('drill-tile-1-0'));
    }
    await user.click(screen.getByTestId('drill-check-1'));
    expect(screen.getByTestId('drill-feedback-1')).toBeVisible();

    await user.click(screen.getByTestId('finish-and-check-button'));
    await waitFor(() => {
      const grammarLessons = [...vault.files.keys()].filter((p) =>
        p.startsWith('English/Lessons/2026-08-10 Grammar'),
      );
      expect(grammarLessons.length).toBeGreaterThan(0);
    });
  });

  it('replaces Grammar Lab with MistakesBoard, recommends creating a visual rule card with live preview, and omits robotic TTS in Speaking', async () => {
    const initialProfile = serializeProfile(createManualProfile('B1', TEST_DATE, 20), 'English');
    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
    });
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });

    const user = userEvent.setup();
    render(<StatefulHarness vault={vault} />);

    // Old Grammar Lab / Start recommended card is gone; MistakesBoard is shown instead.
    expect(screen.queryByTestId('start-recommended-button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Grammar Lab/i)).not.toBeInTheDocument();
    const board = screen.getByTestId('mistakes-board');
    expect(board).toBeVisible();

    // Check an essay with an offline mistake so it appears with a real wrong -> right snippet.
    fireEvent.change(screen.getByTestId('writing-prose-input'), {
      target: {
        value: 'In USA this drug had a more sad side for the society and did a mistake.',
      },
    });
    await user.click(screen.getByTestId('finish-and-check-button'));
    await waitFor(() => {
      expect(screen.getByTestId('reviewed-prose')).toBeVisible();
    });

    // Click a mistake in MistakesBoard -> shows recommendation + "+ Create study note".
    const makeDoRow = within(screen.getByTestId('mistakes-board'))
      .getAllByTestId('mistake-row')
      .find((el) => el.getAttribute('data-concept') === 'Make vs Do Collocations');
    expect(makeDoRow).toBeDefined();
    await user.click(makeDoRow!);

    const detail = screen.getByTestId('mistake-detail');
    expect(detail).toBeVisible();
    expect(detail).toHaveTextContent(/Recommended:/i);
    await user.click(screen.getByTestId('mistake-create-note-button'));

    // StudyNoteSheet opens with rich template + live visual card preview (nothing written yet!).
    expect(screen.getByTestId('study-note-sheet')).toBeVisible();
    expect(vault.files.has('English/Study Notes/Make vs Do Collocations.md')).toBe(false);
    await user.click(screen.getByTestId('study-note-tab-preview'));
    expect(screen.getByTestId('study-note-preview')).toHaveTextContent('MAKE = create a result');

    await user.click(screen.getByTestId('save-study-note'));
    await waitFor(() => {
      expect(screen.queryByTestId('study-note-sheet')).not.toBeInTheDocument();
    });
    const savedNote = vault.files.get('English/Study Notes/Make vs Do Collocations.md') ?? '';
    expect(savedNote).toContain('memory_hook:');
    expect(savedNote).toContain('## Quick Rules');
    expect(savedNote).toContain('## Quick Check');

    // Speaking mode has zero robotic "Read prompt aloud" TTS button.
    await user.click(screen.getByTestId('mode-pill-speaking'));
    expect(screen.queryByRole('button', { name: /read prompt aloud/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /read aloud/i })).not.toBeInTheDocument();
  });

  it('supports Speaking Studio editable transcript, self-noticing phrase, and narrow-width anchored diff popover', async () => {
    const initialProfile = serializeProfile(createManualProfile('B2', TEST_DATE, 20), 'English');
    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
    });
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });

    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 680,
    });
    window.dispatchEvent(new Event('resize'));

    try {
      const user = userEvent.setup();
      render(<StatefulHarness vault={vault} />);

      await user.click(screen.getByTestId('mode-pill-speaking'));
      const transcriptInput = screen.getByTestId('speaking-transcript-input');
      fireEvent.change(transcriptInput, {
        target: {
          value:
            'In remote teams we often do mistakes when meetings replace clear written decisions, although asynchronous notes help.',
        },
      });
      const selfNoticeInput = screen.getByTestId('speaking-self-noticing');
      fireEvent.change(selfNoticeInput, {
        target: { value: 'do mistakes -> make mistakes' },
      });

      await user.click(screen.getByTestId('finish-and-check-button'));

      await waitFor(() => {
        expect(screen.getByTestId('reviewed-prose')).toBeVisible();
      });

      const spans = screen.getAllByTestId('lang-span');
      const errSpan = spans.find((s) => s.textContent === 'do mistakes');
      expect(errSpan).toBeDefined();

      // On narrow widths (< 860px), clicking an inline span also opens the anchored diff popover.
      await user.click(errSpan!);
      expect(screen.getByTestId('lang-inline-popover')).toBeVisible();

      const savedSpeaking = [...vault.files.entries()].find(([p]) =>
        p.startsWith('English/Lessons/2026-08-10 Speaking'),
      );
      expect(savedSpeaking).toBeDefined();
      expect(savedSpeaking?.[1]).toContain('**Self-noticing:** do mistakes -> make mistakes');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
      window.dispatchEvent(new Event('resize'));
    }
  });

  it('disambiguates a second same-day/mode/topic exercise with " (2).md" instead of overwriting the completed lesson, and triggers conflict recovery on unexpected disk collision', async () => {
    const initialProfile = serializeProfile(createManualProfile('B2', TEST_DATE, 20), 'English');
    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
    });
    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: false });

    const user = userEvent.setup();
    render(<StatefulHarness vault={vault} />);

    // 1. Complete first essay on "the future of AI".
    await user.type(
      screen.getByTestId('custom-topic-input'),
      'write an essay about the future of AI',
    );
    await user.click(screen.getByTestId('create-custom-exercise-button'));
    fireEvent.change(screen.getByTestId('writing-prose-input'), {
      target: { value: 'First completed essay on AI ethics and long-term human agency.' },
    });
    await user.click(screen.getByTestId('finish-and-check-button'));

    const firstPath = 'English/Lessons/2026-08-10 Writing - The Future of AI.md';
    await waitFor(() => {
      expect(vault.files.has(firstPath)).toBe(true);
    });
    const firstSavedBytes = vault.files.get(firstPath);
    expect(firstSavedBytes).toContain('First completed essay on AI ethics');

    // 2. Start a second essay on the exact same day, mode, and topic.
    await user.type(
      screen.getByTestId('custom-topic-input'),
      'write an essay about the future of AI',
    );
    await user.click(screen.getByTestId('create-custom-exercise-button'));
    fireEvent.change(screen.getByTestId('writing-prose-input'), {
      target: { value: 'Second distinct essay exploring open scientific benchmarks.' },
    });
    await user.click(screen.getByTestId('finish-and-check-button'));

    const secondPath = 'English/Lessons/2026-08-10 Writing - The Future of AI (2).md';
    await waitFor(() => {
      expect(vault.files.has(secondPath)).toBe(true);
    });
    // First completed lesson remains byte-for-byte untouched!
    expect(vault.files.get(firstPath)).toBe(firstSavedBytes);
    expect(vault.files.get(secondPath)).toContain(
      'Second distinct essay exploring open scientific benchmarks.',
    );

    // 3. Unexpected external collision on a brand-new draft hits createNote -> conflict alert (never overwrites).
    await user.type(
      screen.getByTestId('custom-topic-input'),
      'write an essay about ocean conservation',
    );
    await user.click(screen.getByTestId('create-custom-exercise-button'));

    const collisionPath = 'English/Lessons/2026-08-10 Writing - Ocean Conservation.md';
    vault.files.set(collisionPath, '# Externally created note that must not be overwritten\n');

    fireEvent.change(screen.getByTestId('writing-prose-input'), {
      target: { value: 'Unsaved ocean conservation draft preserved on unexpected collision.' },
    });
    await user.click(screen.getByTestId('save-draft-button'));

    const conflictAlert = await screen.findByTestId('language-conflict-alert');
    expect(conflictAlert).toBeVisible();
    expect(screen.getByTestId('conflict-preserved-draft')).toHaveTextContent(
      'Unsaved ocean conservation draft preserved on unexpected collision.',
    );
    expect(vault.files.get(collisionPath)).toBe(
      '# Externally created note that must not be overwritten\n',
    );
  });

  it('saves same-day Retake Check-in assessments to disambiguated Check-in paths without overwriting Placement.md and upgrades the exact check-in path with AI', async () => {
    const initialProfile = serializeProfile(createManualProfile('B1', TEST_DATE, 20), 'English');
    const originalPlacementCrlf = [
      '---',
      'type: language-assessment',
      'language: en',
      'kind: placement',
      `date: ${TEST_DATE}`,
      'evaluation: deterministic',
      'cefr_overall: B1',
      'cefr_index: 52',
      '---',
      '',
      '# English Placement Assessment',
      '',
      'My personal Day-1 placement reflection.',
      '',
    ].join('\r\n');

    const vault = createFakeVault({
      'English/Profile.md': initialProfile,
      'English/Assessments/2026-08-10 Placement.md': originalPlacementCrlf,
    });

    vi.mocked(api.assistantConnection).mockResolvedValue({ configured: true });
    vi.mocked(api.assistantRespond).mockImplementation(() =>
      Promise.resolve({
        status: 'completed',
        output: [
          {
            type: 'function_call',
            call_id: 'call-checkin-ai',
            name: REPORT_LANGUAGE_EVALUATION_TOOL,
            arguments: JSON.stringify({
              cefrEstimate: 'B2',
              evaluationLabel: 'B2',
              score: 71,
              rubric: { range: 72, accuracy: 70, coherence: 72, register: 70 },
              summary: 'Solid B2 check-in writing progression.',
              issues: [],
              strengths: ['Clear structure'],
              reformulation: '',
              studyNoteProposals: [],
              nextFocus: [],
            }),
          },
        ],
      }),
    );

    const user = userEvent.setup();
    render(<StatefulHarness vault={vault} />);

    // First same-day Retake Check-in -> creates `2026-08-10 Check-in.md` and upgrades THAT file with AI.
    await user.click(screen.getByTestId('retake-checkin-button'));
    for (let guard = 0; guard < 16; guard += 1) {
      if (screen.queryByTestId('placement-writing-input')) break;
      await user.click(screen.getByTestId('placement-option-1'));
      await user.click(screen.getByTestId('placement-continue'));
    }
    fireEvent.change(screen.getByTestId('placement-writing-input'), {
      target: {
        value:
          'While digital tools accelerate communication, structured focus blocks remain essential for thoughtful engineering work.',
      },
    });
    await user.click(screen.getByTestId('placement-finish'));

    await waitFor(() => {
      expect(screen.getByTestId('placement-result')).toBeVisible();
    });

    const checkIn1Path = 'English/Assessments/2026-08-10 Check-in.md';
    expect(vault.files.has(checkIn1Path)).toBe(true);
    // Original Placement.md (including CRLF & user reflection) is 100% byte-identical!
    expect(vault.files.get('English/Assessments/2026-08-10 Placement.md')).toBe(
      originalPlacementCrlf,
    );

    await user.click(screen.getByTestId('placement-ai-analyze'));
    await waitFor(() => {
      expect(vault.files.get(checkIn1Path)).toContain('evaluation: ai-enhanced');
    });
    expect(vault.files.get(checkIn1Path)).toContain('Solid B2 check-in writing progression.');
    expect(vault.files.get('English/Assessments/2026-08-10 Placement.md')).toBe(
      originalPlacementCrlf,
    );

    const checkIn1FinalBytes = vault.files.get(checkIn1Path);
    await user.click(screen.getByTestId('placement-complete'));

    // Second same-day Retake Check-in -> disambiguates to `2026-08-10 Check-in (2).md`!
    await user.click(screen.getByTestId('retake-checkin-button'));
    for (let guard = 0; guard < 16; guard += 1) {
      if (screen.queryByTestId('placement-writing-input')) break;
      await user.click(screen.getByTestId('placement-option-2'));
      await user.click(screen.getByTestId('placement-continue'));
    }
    fireEvent.change(screen.getByTestId('placement-writing-input'), {
      target: { value: 'Second check-in writing sample saved without overwriting the first.' },
    });
    await user.click(screen.getByTestId('placement-finish'));

    await waitFor(() => {
      expect(vault.files.has('English/Assessments/2026-08-10 Check-in (2).md')).toBe(true);
    });
    expect(vault.files.get(checkIn1Path)).toBe(checkIn1FinalBytes);
    expect(vault.files.get('English/Assessments/2026-08-10 Placement.md')).toBe(
      originalPlacementCrlf,
    );
  });
});
