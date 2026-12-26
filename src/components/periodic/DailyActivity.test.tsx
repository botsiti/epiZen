import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { projectDailyActivity } from '../../lib/dailyActivity';
import { day, sameDay } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import type { DayEntry } from '../../lib/rollup';
import { NoteView } from '../NoteView';
import { PeriodicPage } from './PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from './types';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  readNote: vi.fn(() => Promise.resolve('---\nperiod: day\ndate: 2026-12-17\n---\n\nJust a quiet journal entry.\n')),
  writeNote: vi.fn(() => Promise.resolve()),
  revealFile: vi.fn(() => Promise.resolve()),
  openExternalUrl: vi.fn(() => Promise.resolve()),
  saveExpensePhoto: vi.fn(() => Promise.resolve('photo.jpg')),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DATE = day(2026, 11, 17);

const NO_TASKS_DAY = `---
period: day
date: 2026-12-17
done: 0
sleep: 7.5
focus: 8
energy: 7
mood: 8
---

> [!tldr]+ Summary of the day
> Quiet day.
`;

function makeActions(): PeriodicActions {
  return {
    onOpenPeriod: vi.fn(),
    onOpenNote: vi.fn(),
    onEdit: vi.fn(),
    onToggle: vi.fn(),
    onSetProperty: vi.fn(),
    onAddTask: vi.fn(),
    onSetMinutes: vi.fn(),
    onEditTask: vi.fn(),
    onDeleteTask: vi.fn(),
    onFocus: vi.fn(),
    onSetSummary: vi.fn(),
    onAddRecord: vi.fn(),
    onUpdateRecord: vi.fn(),
    onDeleteRecord: vi.fn(),
    onQuestToggle: vi.fn(),
    onQuestProgress: vi.fn(),
    onQuestChange: vi.fn(),
    onAddQuest: vi.fn(),
    onSetSection: vi.fn(),
    onRecoverWeek: vi.fn(),
    onSetMonthlySection: vi.fn(),
    onRecoverMonthlySection: vi.fn(),
    onImportExpensePhoto: vi.fn(),
    onAddCapture: vi.fn(),
  };
}

function makeProjection(extraNotes = 0) {
  const files: VaultFile[] = [
    { path: 'Calendar/2026-12-17.md', kind: 'note', created: Date.parse('2026-12-17T08:00:00Z') },
    { path: 'Notes/Interview questions.md', kind: 'note', created: Date.parse('2026-12-17T15:10:00Z') },
    { path: 'Rating/music/Small Hours.md', kind: 'note', created: Date.parse('2026-12-01T10:00:00Z') },
    ...Array.from({ length: extraNotes }, (_, idx) => ({
      path: `Notes/Note ${idx + 1}.md`,
      kind: 'note' as const,
      created: Date.parse(`2026-12-17T16:${String(idx + 10).padStart(2, '0')}:00Z`),
    })),
  ];
  const texts = new Map<string, string>([
    ['Calendar/2026-12-17.md', NO_TASKS_DAY],
    ['Notes/Interview questions.md', '# Questions'],
    ['Rating/music/Small Hours.md', '---\nArtist: Mira\nlistened: 2026-12-17\nrating: 88\n---\n'],
    ...Array.from({ length: extraNotes }, (_, idx) => [`Notes/Note ${idx + 1}.md`, `# Note ${idx + 1}`] as const),
  ]);
  return projectDailyActivity({
    date: DATE,
    dayPath: 'Calendar/2026-12-17.md',
    dayText: NO_TASKS_DAY,
    files,
    texts,
    timeZone: 'UTC',
  });
}

describe('DailyActivitySection', () => {
  it('renders Activity at the bottom of Overview even when Tasks is empty, with 6-row truncation and filter pills', async () => {
    const user = userEvent.setup();
    const actions = makeActions();
    const projection = makeProjection(6); // 7 notes + 1 library = 8 rows
    const dayOf = (d: Date): DayEntry => (sameDay(d, DATE) ? { date: d, path: 'Calendar/2026-12-17.md', day: parseDay(NO_TASKS_DAY) } : { date: d });
    const spec: PeriodicSpec = {
      period: 'day',
      date: DATE,
      dayOf,
      weekOf: () => ({}),
      exists: () => false,
      scales: { mood: 10, energy: 10, focus: 10, sleep: 10, done: 100 },
      media: new Map(),
      categories: [],
      quests: [],
      art: () => undefined,
      activity: projection,
      vaultRoot: '/tmp/vault',
    };

    render(<PeriodicPage spec={spec} path="Calendar/2026-12-17.md" text={NO_TASKS_DAY} actions={actions} />);

    const activity = screen.getByTestId('daily-activity');
    expect(within(activity).getByText('Activity')).toBeInTheDocument();
    expect(within(activity).getAllByTestId('activity-row')).toHaveLength(6);

    // Entire Library bucket sits below fold -> disclosure mentions Library
    const showMore = within(activity).getByTestId('activity-show-more');
    expect(showMore).toHaveTextContent('Show 2 more · 1 Library');
    await user.click(showMore);
    expect(within(activity).getAllByTestId('activity-row')).toHaveLength(8);

    // Untimed Library row has accessible "time unknown" and never displays 00:00
    expect(within(activity).getByText('time unknown')).toBeInTheDocument();
    expect(within(activity).queryByText('00:00')).not.toBeInTheDocument();

    // The day's kinds become inline pills; Library narrows the list to its one row.
    const pills = within(activity).getByTestId('activity-filter-pills');
    expect(within(pills).getAllByRole('button').map((pill) => pill.textContent)).toEqual(['All8', 'Library1', 'Notes7']);
    await user.click(within(pills).getByRole('button', { name: /^Library/ }));
    expect(within(pills).getByRole('button', { name: /^Library/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(activity).getAllByTestId('activity-row')).toHaveLength(1);
    expect(within(activity).getByText('Small Hours')).toBeInTheDocument();

    // Detail tray opens on inspect and closes on Escape restoring focus
    const inspectBtn = within(activity).getByTestId('activity-inspect-button');
    await user.click(inspectBtn);
    const detail = within(activity).getByTestId('activity-detail');
    expect(detail).toHaveTextContent('Logged date (time not recorded)');
    fireEvent.keyDown(detail, { key: 'Escape' });
    expect(within(activity).queryByTestId('activity-detail')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(inspectBtn);

    // + Add invokes onAddCapture
    await user.click(within(activity).getByTestId('activity-add-button'));
    expect(actions.onAddCapture).toHaveBeenCalledWith(DATE);
  });

  it('shows a reading-mode Activity disclosure on plain non-dashboard Daily Notes', async () => {
    const user = userEvent.setup();
    const projection = makeProjection(0);
    const plainText = '---\nperiod: day\ndate: 2026-12-17\n---\n\nJust a quiet journal entry.\n';
    const spec: PeriodicSpec = {
      period: 'day',
      date: DATE,
      dayOf: (d) => ({ date: d }),
      weekOf: () => ({}),
      exists: () => false,
      scales: {},
      media: new Map(),
      categories: [],
      quests: [],
      art: () => undefined,
      activity: projection,
      vaultRoot: '/tmp/vault',
    };

    render(
      <NoteView
        path="Calendar/2026-12-17.md"
        vaultRoot="/tmp/vault"
        files={[]}
        onOpenLink={vi.fn()}
        editing={false}
        onEditingChange={vi.fn()}
        onRename={vi.fn()}
        onSaved={vi.fn()}
        onUnsaved={vi.fn()}
        linkTargets={[]}
        periodic={spec}
        known={plainText}
        onOpenNote={vi.fn()}
        onOpenPeriod={vi.fn()}
        onQuestToggle={vi.fn()}
        onQuestProgress={vi.fn()}
        onQuestChange={vi.fn()}
        onStartTimer={vi.fn()}
        onTaskChanged={vi.fn()}
        onDeleteDailyTask={vi.fn()}
      />,
    );

    const toggle = await screen.findByTestId('plain-daily-activity-toggle');
    expect(toggle).toHaveTextContent('Activity · 2');
    await user.click(toggle);
    const disclosure = screen.getByTestId('plain-daily-activity');
    expect(await within(disclosure).findByText('Interview questions')).toBeInTheDocument();
    expect(within(disclosure).getByText('Small Hours')).toBeInTheDocument();
  });
});
