// The Daily Note inside the real app shell, styled by the real sheets: across every tab, the
// pane is the page's only vertical scroller and nothing absolutely positioned escapes it. An
// escaped element (the Activity live region did) stretches the window into a second scrollbar.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PeriodicPage } from '../src/components/periodic/PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from '../src/components/periodic/types';
import { parseDay } from '../src/lib/day';
import type { DayEntry } from '../src/lib/rollup';

vi.mock('../src/lib/api', () => ({ readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

const SHEETS = [
  'styles.css',
  'components/workspace/workspace.css',
  'components/periodic/periodic.css',
  'components/periodic/dailyTasks.css',
  'components/periodic/dailyActivity.css',
];

let style: HTMLStyleElement;
beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
  style = document.createElement('style');
  // jsdom's CSS parser predates nesting and some modern at-rules; the rules read here are plain.
  style.textContent = SHEETS.map((sheet) => readFileSync(`src/${sheet}`, 'utf8'))
    .join('\n')
    .replace(/@(container|supports|layer|property|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  document.head.append(style);
});
afterAll(() => style.remove());

const DAY = `---
done: 0
mood: 3
---

> [!tldr]+ **Summary of the day:**
> A steady day.

>[!habits]- Habits
> - [ ] read
> - [x] stretch

## Saturday, December 19th, 2026

### Tasks
- [ ] #daily/code — write the changelog [minutes::30]
- [x] #daily/health — evening walk [minutes::40]

### Captures

- 09:12 [Example](https://example.com/) [captured:: 2026-12-19T09:12:00+00:00] ^cap-aaaaaaaaaaaa
`;

const DATE = new Date(2026, 11, 19);
const dayOf = (date: Date): DayEntry => ({ date, path: 'd.md', day: parseDay(DAY) });
const spec: PeriodicSpec = {
  period: 'day', date: DATE, dayOf, weekOf: () => ({}), exists: () => false, scales: {}, media: new Map(),
  categories: ['code', 'health'], quests: [], art: () => undefined,
  activity: {
    dateIso: '2026-12-19', timeZone: 'UTC', ambiguousCaptureHeadings: false, counts: { all: 1, shared: 1, note: 0, library: 0 },
    items: [{ id: 'capture:cap-aaaaaaaaaaaa:0', category: 'shared', verb: 'Shared', title: 'Example', url: 'https://example.com/', clock: '09:12', provenance: 'captured', provenanceLabel: 'Captured at 09:12', details: [], order: 0 }],
  },
};
const noop = () => undefined;
const actions = {
  onOpenPeriod: noop, onOpenNote: noop, onEdit: noop, onToggle: noop, onSetProperty: noop, onAddTask: noop,
  onSetSummary: () => Promise.resolve(undefined), onSetMinutes: noop, onEditTask: (task) => Promise.resolve(task),
  onDeleteTask: () => Promise.resolve(), onFocus: noop, onAddRecord: noop, onUpdateRecord: noop, onDeleteRecord: noop,
  onQuestToggle: noop, onQuestProgress: noop, onQuestChange: () => Promise.resolve(undefined), onAddQuest: () => Promise.resolve(undefined),
  onSetSection: () => Promise.resolve(undefined), onSetMonthlySection: () => Promise.resolve(undefined), onRecoverMonthlySection: noop,
  onImportExpensePhoto: () => Promise.resolve('image.png'),
} satisfies PeriodicActions;

function Shell() {
  return (
    <div className="app">
      <aside className="sidebar"><p>Files</p></aside>
      <div className="workspace">
        <div className="tabbar" />
        <main className="main" data-testid="pane">
          <PeriodicPage spec={spec} path="d.md" text={DAY} actions={actions} />
        </main>
      </div>
    </div>
  );
}

const scrolls = (element: Element) => /^(auto|scroll)$/.test(getComputedStyle(element).overflowY);

/** The element an absolutely positioned box is placed against: its nearest positioned ancestor. */
function containingBlock(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (getComputedStyle(node).position !== 'static') return node;
  }
  return null;
}

describe('the Daily Note in the app shell', () => {
  it('resolves the shell styles from the sheets', () => {
    render(<Shell />);
    const app = document.querySelector('.app')!;
    expect(getComputedStyle(app).overflow).toBe('clip');
    expect(getComputedStyle(screen.getByTestId('pane')).position).toBe('relative');
  });

  it.for(['Overview', 'Tasks', 'Habits', 'Quests', 'CBT'] as const)('scrolls the %s tab in the pane alone, with nothing escaping it', async (tab) => {
    const user = userEvent.setup();
    render(<Shell />);
    await act(async () => { await user.click(screen.getByRole('tab', { name: tab })); });
    const pane = screen.getByTestId('pane');
    const app = document.querySelector('.app')!;
    const scrollers = [...app.querySelectorAll('*')].filter(scrolls);
    expect(scrollers.filter((node) => pane.contains(node) && node !== pane)).toEqual([]);
    expect(scrollers).toEqual([document.querySelector('.sidebar'), pane]);
    const escaped = [...pane.querySelectorAll('*')]
      .filter((node) => getComputedStyle(node).position === 'absolute')
      .filter((node) => { const block = containingBlock(node); return !block || !pane.contains(block); })
      .map((node) => node.className || node.tagName);
    expect(escaped).toEqual([]);
  });
});
