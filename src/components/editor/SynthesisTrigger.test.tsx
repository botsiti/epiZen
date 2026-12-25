import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sameDay } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import { kindSpec } from '../../lib/library';
import type { DayEntry } from '../../lib/rollup';
import { MediaPage } from '../library/MediaPage';
import { NoteView } from '../NoteView';
import { PeriodicPage } from '../periodic/PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from '../periodic/types';

vi.mock('../../lib/api', () => ({
  readNote: vi.fn((path: string) =>
    Promise.resolve(
      path.includes('plain-day')
        ? '# Plain Daily Note\n\nQuiet captures for today.\n'
        : '# Regular Note\n\nBody paragraph.\n',
    ),
  ),
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  writeNote: vi.fn(() => Promise.resolve()),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DASHBOARD_DAY = `---
done: 60
mood: 8
---

> [!tldr]+ **Summary of the day:**
> Steady progress.

### Tasks
- [x] #daily/code — finish synthesis plugin [minutes::45]
`;

const DATE = new Date(2026, 7, 14);
const dayOf = (date: Date): DayEntry => (sameDay(date, DATE) ? { date, path: 'd.md', day: parseDay(DASHBOARD_DAY) } : { date });
const makeSpec = (period: PeriodicSpec['period']): PeriodicSpec => ({
  period,
  date: DATE,
  dayOf,
  weekOf: () => ({}),
  exists: () => false,
  scales: { mood: 10, energy: 10, focus: 10, soc: 10, done: 100, sleep: 10 },
  media: new Map(),
  categories: ['code'],
  quests: [],
  art: () => undefined,
});

const makeActions = (onOpenSynthesis?: () => void, synthesisActive?: boolean): PeriodicActions => ({
  onOpenPeriod: vi.fn(),
  onOpenNote: vi.fn(),
  onEdit: vi.fn(),
  onOpenSynthesis,
  synthesisActive,
  onToggle: vi.fn(),
  onSetProperty: vi.fn(),
  onAddTask: vi.fn(),
  onSetSummary: vi.fn().mockResolvedValue(undefined),
  onSetMinutes: vi.fn(),
  onEditTask: vi.fn(),
  onDeleteTask: vi.fn().mockResolvedValue(undefined),
  onFocus: vi.fn(),
  onAddRecord: vi.fn(),
  onUpdateRecord: vi.fn(),
  onDeleteRecord: vi.fn(),
  onQuestToggle: vi.fn(),
  onQuestProgress: vi.fn(),
  onQuestChange: vi.fn().mockResolvedValue(undefined),
  onAddQuest: vi.fn().mockResolvedValue(undefined),
  onSetSection: vi.fn().mockResolvedValue(undefined),
  onSetMonthlySection: vi.fn().mockResolvedValue(undefined),
  onRecoverMonthlySection: vi.fn(),
  onImportExpensePhoto: vi.fn().mockResolvedValue(''),
});

describe('Minimalist Synthesis bulb trigger across note surfaces', () => {
  it('renders the borderless bulb icon (not boxy Synthesize text) on Daily, Weekly, and Monthly dashboards and hides when disabled', () => {
    const onOpen = vi.fn();
    for (const period of ['day', 'week', 'month'] as const) {
      const { unmount } = render(
        <PeriodicPage
          spec={makeSpec(period)}
          path={`${period}.md`}
          text={DASHBOARD_DAY}
          actions={makeActions(onOpen, period === 'day')}
          files={[]}
        />,
      );
      const trigger = screen.getByTestId('open-inline-synthesis');
      expect(trigger).toHaveAttribute('aria-label', 'Synthesize (⇧⌘K)');
      expect(trigger).toHaveTextContent('');
      expect(trigger.querySelector('svg')).not.toBeNull();
      if (period === 'day') expect(trigger).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(trigger);
      unmount();
    }
    expect(onOpen).toHaveBeenCalledTimes(3);

    // Hidden completely when plugin or corner icon toggle is off (onOpenSynthesis omitted).
    render(
      <PeriodicPage
        spec={makeSpec('day')}
        path="day.md"
        text={DASHBOARD_DAY}
        actions={makeActions(undefined)}
        files={[]}
      />,
    );
    expect(screen.queryByTestId('open-inline-synthesis')).toBeNull();
  });

  it('renders the minimalist bulb icon on Library MediaPage and hides it when disabled', () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Arrival.md"
        text={'---\nrating: 9\n---\n\nThoughtful sci-fi about language.\n'}
        files={[]}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={vi.fn().mockResolvedValue(undefined)}
        onSaveThoughts={vi.fn().mockResolvedValue(undefined)}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenSynthesis={onOpen}
        onOpenLibrary={vi.fn()}
      />,
    );
    const trigger = screen.getByTestId('open-inline-synthesis');
    expect(trigger).toHaveAttribute('aria-label', 'Synthesize (⇧⌘K)');
    expect(trigger).toHaveTextContent('');
    fireEvent.click(trigger);
    expect(onOpen).toHaveBeenCalledOnce();

    rerender(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Arrival.md"
        text={'---\nrating: 9\n---\n\nThoughtful sci-fi about language.\n'}
        files={[]}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={vi.fn().mockResolvedValue(undefined)}
        onSaveThoughts={vi.fn().mockResolvedValue(undefined)}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('open-inline-synthesis')).toBeNull();
  });

  it('renders the minimalist bulb icon on plain Daily notes and regular Markdown notes in NoteView, and hides it when disabled', async () => {
    const onOpen = vi.fn();
    const baseProps = {
      files: [],
      editing: false,
      onEditingChange: vi.fn(),
      onRename: vi.fn(),
      onSaved: vi.fn(),
      onUnsaved: vi.fn(),
      linkTargets: [],
      onOpenLink: vi.fn(),
      onOpenNote: vi.fn(),
      onOpenPeriod: vi.fn(),
      onQuestToggle: vi.fn(),
      onQuestProgress: vi.fn(),
      onQuestChange: vi.fn().mockResolvedValue(undefined),
      onStartTimer: vi.fn(),
      onTaskChanged: vi.fn(),
      onDeleteDailyTask: vi.fn(),
    };

    // Plain Daily note (periodic spec present, plain Markdown body without dashboard markers).
    const { rerender } = render(
      <NoteView
        {...baseProps}
        path="Calendar/plain-day.md"
        known={'# Plain Daily Note\n\nQuiet captures for today.\n'}
        periodic={makeSpec('day')}
        onOpenSynthesis={onOpen}
      />,
    );
    const plainDailyTrigger = await screen.findByTestId('open-inline-synthesis');
    expect(plainDailyTrigger).toHaveAttribute('aria-label', 'Synthesize (⇧⌘K)');
    expect(plainDailyTrigger).toHaveTextContent('');
    fireEvent.click(plainDailyTrigger);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Regular Markdown note in reading mode with bulb hidden when disabled.
    rerender(
      <NoteView
        {...baseProps}
        path="Notes/Regular.md"
        known={'# Regular Note\n\nBody paragraph.\n'}
        onOpenSynthesis={undefined}
      />,
    );
    expect(screen.queryByTestId('open-inline-synthesis')).toBeNull();
  });
});
