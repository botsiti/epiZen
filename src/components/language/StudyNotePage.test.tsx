import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  buildExerciseDraft,
  buildRichStudyNoteProposal,
  evaluateOfflineSubmission,
  serializeLesson,
  serializeStudyNote,
} from '../../lib/language';
import { LessonNotePage } from './LessonNotePage';
import { StudyNotePage } from './StudyNotePage';

describe('StudyNotePage visual rule-card renderer', () => {
  it('renders the full minimalistic template with memory hook, pattern formulas, Don’t/Do contrasts, traps, personal writing examples, interactive quick check (zero writes), and Edit toggle', async () => {
    const proposal = buildRichStudyNoteProposal({
      title: 'Make vs Do Collocations',
      category: 'Collocation',
      cefr: 'B1',
      learnerOriginal: 'Last year labs did a major breakthrough.',
      learnerRevised: 'Last year labs made a major breakthrough.',
      sourceLessonPath: 'English/Lessons/2026-08-10 Writing - AI.md',
    });
    const markdown =
      serializeStudyNote(proposal, { date: '2026-08-10' }) +
      '\n## Personal Notes\nSay it aloud before presentations.\n';

    const onEdit = vi.fn();
    const onOpenLink = vi.fn();
    const user = userEvent.setup();

    render(
      <StudyNotePage
        path="English/Study Notes/Make vs Do Collocations.md"
        text={markdown}
        files={[]}
        onOpenLink={onOpenLink}
        onEdit={onEdit}
      />,
    );

    expect(screen.getByTestId('study-note-page')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Make vs Do Collocations' })).toBeVisible();
    expect(screen.getByTestId('study-note-hook')).toHaveTextContent(
      'MAKE = create a result',
    );
    expect(screen.getByTestId('study-note-principle')).toBeVisible();
    expect(screen.getByTestId('study-note-quick-rules')).toHaveTextContent('MAKE + result');
    expect(screen.getByTestId('study-note-contrasts')).toHaveTextContent('do a mistake');
    expect(screen.getByTestId('study-note-contrasts')).toHaveTextContent('make a mistake');
    expect(screen.getByTestId('study-note-watch-out')).toHaveTextContent('make an effort');
    expect(screen.getByTestId('study-note-examples')).toHaveTextContent(
      'Last year labs did a major breakthrough.',
    );

    // Extra custom user Markdown sections are preserved and rendered below.
    expect(screen.getByText('Say it aloud before presentations.')).toBeVisible();

    // Interactive 10-second check gives instant feedback and resets cleanly without modifying disk.
    await user.click(screen.getByTestId('sn-check-0-opt-1')); // wrong pick ("did")
    expect(screen.getByTestId('sn-check-0')).toHaveTextContent(/Remember:/i);
    await user.click(screen.getByTestId('sn-check-0-opt-0')); // right pick ("made")
    expect(screen.getByTestId('sn-check-0')).toHaveTextContent(/Spot on:/i);
    await user.click(screen.getByTestId('sn-check-reset'));
    expect(screen.getByTestId('sn-check-0')).not.toHaveTextContent(/Spot on:/i);

    // Source lesson link triggers onOpenLink.
    await user.click(screen.getByRole('button', { name: /2026-08-10 Writing - AI/i }));
    expect(onOpenLink).toHaveBeenCalledWith(
      'English/Lessons/2026-08-10 Writing - AI',
      'English/Study Notes/Make vs Do Collocations.md',
      false,
    );

    // Edit toggle opens ordinary Markdown editor.
    await user.click(screen.getByRole('button', { name: /edit/i }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('renders legacy v0.25.0 Study Notes gracefully without optional sections', () => {
    const legacyMd = [
      '---',
      'type: language-study-note',
      'language: en',
      'concept: Past Habit Framing',
      'category: Lexis',
      'cefr: B2',
      'created: 2026-08-01',
      '---',
      '',
      '# Past Habit Framing',
      '',
      '> [!note] Core Principle',
      '> Use **used to + verb** for a past routine that stopped.',
      '',
      '## From My Writing',
      '- **Original:** "Open offices always interrupted me."',
      '- **Revised:** "Open offices used to interrupt me."',
      '',
      '## Contrast Pairs',
      '- ✗ *I was smoking before.*',
      '- ✓ *I used to smoke.* (past habit)',
      '',
    ].join('\n');

    render(
      <StudyNotePage
        path="English/Study Notes/Past Habit Framing.md"
        text={legacyMd}
        files={[]}
        onOpenLink={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByTestId('study-note-page')).toBeVisible();
    expect(screen.queryByTestId('study-note-hook')).not.toBeInTheDocument();
    expect(screen.queryByTestId('study-note-quick-rules')).not.toBeInTheDocument();
    expect(screen.queryByTestId('study-note-quick-check')).not.toBeInTheDocument();
    expect(screen.getByTestId('study-note-principle')).toHaveTextContent('used to + verb');
    expect(screen.getByTestId('study-note-contrasts')).toHaveTextContent('I used to smoke.');
  });
});

describe('LessonNotePage visual essay + feedback renderer', () => {
  it('renders a reviewed essay with marked red/green copy, synchronized feedback rail, and Edit toggle', async () => {
    const draft = buildExerciseDraft({
      folder: 'English',
      date: '2026-08-14',
      mode: 'writing',
      topic: 'GLP-1 Drugs',
      cefrTarget: 'B1',
      dailyNoteTitle: '2026-08-14',
    });
    draft.response = 'In USA people often do a mistake when reading headlines.';
    draft.status = 'reviewed';
    draft.feedback = evaluateOfflineSubmission(draft, []);
    const markdown = serializeLesson(draft, 'English');

    const onEdit = vi.fn();
    const user = userEvent.setup();
    render(
      <LessonNotePage
        path={draft.path}
        text={markdown}
        files={[]}
        onOpenLink={vi.fn()}
        onOpenNote={vi.fn()}
        onEdit={onEdit}
      />,
    );

    expect(screen.getByTestId('lesson-note-page')).toBeVisible();
    expect(screen.getByTestId('reviewed-prose')).toBeVisible();
    expect(screen.getByTestId('feedback-rail')).toBeVisible();

    const spans = screen.getAllByTestId('lang-span');
    const mistakeSpan = spans.find((el) => el.textContent === 'do a mistake');
    expect(mistakeSpan).toBeDefined();
    await user.click(mistakeSpan!);

    const selected = screen
      .getAllByTestId('feedback-card')
      .filter((el) => el.getAttribute('data-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveTextContent('Make vs Do Collocations');

    await user.click(screen.getByRole('button', { name: /edit/i }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
