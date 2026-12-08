import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sameDay } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import {
  buildExerciseDraft,
  createManualProfile,
  evaluateOfflineSubmission,
  serializeLesson,
  serializeProfile,
} from '../../lib/language';
import { DEFAULT_LANGUAGE_SETTINGS } from '../../lib/plugins';
import type { DayEntry } from '../../lib/rollup';
import { PeriodicPage } from './PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from './types';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  vaultStatus: vi.fn(() => Promise.resolve({ state: 'open', root: '/vault', name: 'vault' })),
  createNote: vi.fn(() => Promise.resolve()),
  readNote: vi.fn(() => Promise.resolve('')),
  writeNoteScoped: vi.fn(() => Promise.resolve()),
  assistantConnection: vi.fn(() => Promise.resolve({ configured: false })),
  assistantRespond: vi.fn(),
  assistantTranscribe: vi.fn(),
  assistantSpeak: vi.fn(),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DAY = `---
done: 50
sleep: 7.5
focus: 8
energy: 7
mood: 8
---

> [!tldr]+ Summary of the day
> Steady focus.

### Tasks
- [x] #daily/code — wire Language tab [minutes::30]
`;

const DATE = new Date(2026, 7, 14);

function makeSpec(overrides: Partial<PeriodicSpec> = {}): PeriodicSpec {
  return {
    period: 'day',
    date: DATE,
    dayOf: (d: Date): DayEntry => (sameDay(d, DATE) ? { date: d, path: '2026-08-14.md', day: parseDay(DAY) } : { date: d }),
    weekOf: () => ({}),
    exists: () => false,
    scales: { mood: 10, energy: 10, focus: 10, soc: 10, done: 100, sleep: 10 },
    media: new Map(),
    categories: ['code'],
    quests: [],
    art: () => undefined,
    ...overrides,
  };
}

function makeActions(overrides: Partial<PeriodicActions> = {}): PeriodicActions {
  return {
    onOpenPeriod: vi.fn(),
    onOpenNote: vi.fn(),
    onEdit: vi.fn(),
    onToggle: vi.fn(),
    onSetProperty: vi.fn(),
    onAddTask: vi.fn(),
    onSetSummary: vi.fn().mockResolvedValue(undefined),
    onSetMinutes: vi.fn(),
    onEditTask: vi.fn(),
    onDeleteTask: vi.fn(),
    onFocus: vi.fn(),
    onAddRecord: vi.fn(),
    onUpdateRecord: vi.fn(),
    onDeleteRecord: vi.fn(),
    onQuestToggle: vi.fn(),
    onQuestProgress: vi.fn(),
    onQuestChange: vi.fn(() => Promise.resolve(undefined)),
    onAddQuest: vi.fn(() => Promise.resolve(undefined)),
    onSetSection: vi.fn(() => Promise.resolve(undefined)),
    onSetMonthlySection: vi.fn(() => Promise.resolve(undefined)),
    onRecoverMonthlySection: vi.fn(),
    onImportExpensePhoto: vi.fn(() => Promise.resolve('image.png')),
    ...overrides,
  };
}

describe('DayPage Language tab integration', () => {
  it('omits Language when features.language is omitted or false, and places Language right after CBT when enabled', async () => {
    const user = userEvent.setup();
    const view = render(<PeriodicPage spec={makeSpec()} path="2026-08-14.md" text={DAY} actions={makeActions()} />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Tasks',
      'Habits',
      'Quests',
      'CBT',
    ]);

    view.rerender(
      <PeriodicPage
        spec={makeSpec({
          features: { habits: true, thoughtRecords: true, language: true },
          language: {
            settings: DEFAULT_LANGUAGE_SETTINGS,
            vaultRoot: '/vault',
            filePaths: [],
            texts: new Map(),
            aiConfig: { enabled: false, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' },
          },
        })}
        path="2026-08-14.md"
        text={DAY}
        actions={makeActions()}
      />,
    );

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Tasks',
      'Habits',
      'Quests',
      'CBT',
      'Language',
    ]);

    await user.click(screen.getByRole('tab', { name: 'Language' }));
    expect(screen.getByTestId('language-day1-card')).toBeVisible();
    expect(screen.getByText('Find your starting level')).toBeVisible();

    // Disabling Language while active falls back cleanly to Overview without writing to the note.
    view.rerender(
      <PeriodicPage
        spec={makeSpec({ features: { habits: true, thoughtRecords: true, language: false } })}
        path="2026-08-14.md"
        text={DAY}
        actions={makeActions()}
      />,
    );
    expect(screen.queryByRole('tab', { name: 'Language' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  it('remembers Language across days and reveals Language with the requested mode/topic when focusLanguage updates', async () => {
    const user = userEvent.setup();
    const profileMd = serializeProfile(createManualProfile('B2', '2026-08-14', 20), 'English');
    const texts = new Map<string, string>([['English/Profile.md', profileMd]]);

    const baseSpec = makeSpec({
      features: { habits: true, thoughtRecords: true, language: true },
      language: {
        settings: DEFAULT_LANGUAGE_SETTINGS,
        vaultRoot: '/vault',
        filePaths: ['English/Profile.md'],
        texts,
        aiConfig: { enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' },
      },
    });

    const view = render(<PeriodicPage spec={baseSpec} path="2026-08-14.md" text={DAY} actions={makeActions()} />);
    // Remember last tab restores Language after it was chosen in the previous session view.
    expect(screen.getByRole('tab', { name: 'Language' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');

    view.rerender(
      <PeriodicPage
        spec={{
          ...baseSpec,
          focusLanguage: {
            token: 1,
            intent: 'exercise',
            mode: 'speaking',
            topic: 'Remote Work',
          },
        }}
        path="2026-08-14.md"
        text={DAY}
        actions={makeActions()}
      />,
    );

    expect(screen.getByRole('tab', { name: 'Language' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('practice-studio')).toHaveAttribute('data-mode', 'speaking');
    expect(screen.getByTestId('practice-studio')).toHaveTextContent('Remote Work');
  });

  it('shows today’s reviewed essay with clickable red/green marked copy and ADHD-friendly inline fixes right on the Daily Note Overview tab', async () => {
    const user = userEvent.setup();
    const profileMd = serializeProfile(createManualProfile('B1', '2026-08-14', 20), 'English');
    const draft = buildExerciseDraft({
      folder: 'English',
      date: '2026-08-14',
      mode: 'writing',
      topic: 'Explain GLP-1 drugs to a 12-year-old',
      cefrTarget: 'B1',
    });
    draft.response =
      'In USA people often do a mistake when thinking weight stays off forever, and there is a more sad side for the society.';
    draft.status = 'reviewed';
    draft.feedback = evaluateOfflineSubmission(draft, []);
    const lessonMd = serializeLesson(draft, 'English');

    const texts = new Map<string, string>([
      ['English/Profile.md', profileMd],
      [draft.path, lessonMd],
    ]);
    const actions = makeActions();

    render(
      <PeriodicPage
        spec={makeSpec({
          features: { habits: true, thoughtRecords: true, language: true },
          language: {
            settings: DEFAULT_LANGUAGE_SETTINGS,
            vaultRoot: '/vault',
            filePaths: [...texts.keys()],
            texts,
            aiConfig: { enabled: false, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' },
          },
        })}
        path="2026-08-14.md"
        text={DAY}
        actions={actions}
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    const card = screen.getByTestId('daily-essay-card');
    expect(card).toBeVisible();
    expect(card).toHaveTextContent(/Explain GLP-1 Drugs to a 12-year-old/i);
    expect(screen.getByTestId('daily-essay-stats')).toHaveTextContent('focus: articles');
    expect(screen.getByTestId('daily-essay-stats')).toHaveTextContent(/words/i);
    expect(screen.getByTestId('daily-essay-stats')).toHaveTextContent(/errors/i);
    expect(screen.getByTestId('daily-essay-stats')).toHaveTextContent(/\/ 100w/i);

    // Click a red highlighted error directly inside the daily note overview to view its quick fix.
    const spans = screen.getAllByTestId('lang-span');
    const usaSpan = spans.find((el) => el.textContent === 'in USA' || el.textContent === 'In USA');
    expect(usaSpan).toBeDefined();
    await user.click(usaSpan!);
    expect(screen.getByTestId('lang-inline-inspector')).toBeVisible();
    expect(screen.getByTestId('lang-inline-inspector')).toHaveTextContent(/in the USA/i);

    // Expand full error list inside the daily note.
    await user.click(screen.getByTestId('daily-essay-toggle-all'));
    expect(screen.getByTestId('daily-essay-issues-list')).toBeVisible();

    // Open full rendered lesson + feedback note.
    await user.click(screen.getByTestId('daily-essay-open-note'));
    expect(actions.onOpenNote).toHaveBeenCalledWith(draft.path);
  });
});
