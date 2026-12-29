import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../lib/api';
import { createDayCreationsIndex } from '../lib/dayCreations';
import { day, formatDate } from '../lib/dates';
import { DEFAULT_PERIODIC, periodicCatalog } from '../lib/periodic';
import { Calendar } from './Calendar';
import { HOVER_OPEN_DELAY_MS, HOVER_SCRUB_DELAY_MS } from './calendar/useCalendarDayHover';

vi.mock('../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  openExternalUrl: vi.fn(() => Promise.resolve()),
}));

function note(path: string, createdMs: number, modifiedMs = createdMs): VaultFile {
  return { path, kind: 'note', created: createdMs, modified: modifiedMs };
}

describe('Calendar mini-calendar density cues, gestures, and hover preview', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies monochrome/sage density classes accurately and excludes bulk-cloned bursts', () => {
    const burstStart = Date.UTC(2026, 5, 22, 10, 0, 0);
    const files: VaultFile[] = [
      // June 10: Daily Note only (0 creations)
      note('2026-06-10.md', Date.UTC(2026, 5, 10, 8, 0)),
      // June 12: 2 creations, NO Daily Note
      note('Notes/Idea A.md', Date.UTC(2026, 5, 12, 9, 0)),
      note('Notes/Idea B.md', Date.UTC(2026, 5, 12, 11, 0)),
      // June 15: Daily Note + 2 creations (companion pip)
      note('2026-06-15.md', Date.UTC(2026, 5, 15, 8, 0)),
      note('Notes/Work 1.md', Date.UTC(2026, 5, 15, 10, 0)),
      note('Notes/Work 2.md', Date.UTC(2026, 5, 15, 14, 0)),
      // June 17: Daily Note + 5 creations (rich micro-capsule)
      note('2026-06-17.md', Date.UTC(2026, 5, 17, 8, 0)),
      note('Notes/Rich 1.md', Date.UTC(2026, 5, 17, 9, 0)),
      note('Notes/Rich 2.md', Date.UTC(2026, 5, 17, 10, 0)),
      note('Notes/Rich 3.md', Date.UTC(2026, 5, 17, 11, 0)),
      note('Notes/Rich 4.md', Date.UTC(2026, 5, 17, 12, 0)),
      note('Notes/Rich 5.md', Date.UTC(2026, 5, 17, 13, 0)),
    ];
    // June 22: 30 bulk-cloned un-frontmattered notes -> excluded from density dots!
    for (let i = 0; i < 30; i += 1) {
      files.push(note(`Cloned/File ${i}.md`, burstStart + i * 500, burstStart + i * 500 + 100));
    }

    const texts = new Map<string, string>();
    for (const f of files) {
      if (/^\d{4}-\d{2}-\d{2}\.md$/.test(f.path)) {
        const iso = f.path.slice(0, 10);
        texts.set(f.path, `---\nperiod: day\ndate: ${iso}\n---\n`);
      } else {
        texts.set(f.path, '# Body\n');
      }
    }

    const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
    const snapshot = createDayCreationsIndex()({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      timeZone: 'UTC',
    });

    const has = (period: string, date: Date) =>
      period === 'day' && periodic.index.has(`day:${formatDate(date, 'YYYY-MM-DD')}`);

    render(
      <Calendar
        month={day(2026, 5, 1)}
        onMonthChange={vi.fn()}
        has={has}
        onOpen={vi.fn()}
        onOpenCalendar={vi.fn()}
        dayCreations={snapshot}
        onOpenNote={vi.fn()}
        onOpenCreations={vi.fn()}
      />,
    );

    const cell = (iso: string) =>
      screen.getAllByTestId('calendar-day').find((el) => el.getAttribute('data-date') === iso)!;

    // Daily Note only
    expect(cell('2026-06-10')).toHaveClass('has-note');
    expect(cell('2026-06-10')).not.toHaveClass('has-creations');
    expect(cell('2026-06-10')).not.toHaveClass('has-rich-creations');

    // Creations only (no Daily Note)
    expect(cell('2026-06-12')).not.toHaveClass('has-note');
    expect(cell('2026-06-12')).toHaveClass('has-creations');
    expect(cell('2026-06-12')).not.toHaveClass('has-rich-creations');

    // Daily Note + 2 creations
    expect(cell('2026-06-15')).toHaveClass('has-note', 'has-creations');
    expect(cell('2026-06-15')).not.toHaveClass('has-rich-creations');

    // Daily Note + 5 creations -> rich capsule
    expect(cell('2026-06-17')).toHaveClass('has-note', 'has-creations', 'has-rich-creations');

    // Bulk-cloned burst excluded from density dots
    expect(cell('2026-06-22')).not.toHaveClass('has-creations');
    expect(cell('2026-06-22')).not.toHaveClass('has-rich-creations');
  });

  it('keeps plain Click and ⌘+Click opening Daily Notes while ⌘⇧Click and ⌥Click open Day Creations', () => {
    const onOpen = vi.fn();
    const onOpenCreations = vi.fn();

    render(
      <Calendar
        month={day(2026, 5, 1)}
        onMonthChange={vi.fn()}
        has={() => false}
        onOpen={onOpen}
        onOpenCalendar={vi.fn()}
        onOpenCreations={onOpenCreations}
      />,
    );

    const june17 = screen.getAllByTestId('calendar-day').find((el) => el.getAttribute('data-date') === '2026-06-17')!;

    // Plain click -> Daily Note in current tab
    fireEvent.click(june17);
    expect(onOpen).toHaveBeenLastCalledWith('day', day(2026, 5, 17), false);
    expect(onOpenCreations).not.toHaveBeenCalled();

    // ⌘+Click (without Shift) -> Daily Note in new tab
    fireEvent.click(june17, { metaKey: true });
    expect(onOpen).toHaveBeenLastCalledWith('day', day(2026, 5, 17), true);
    expect(onOpenCreations).not.toHaveBeenCalled();

    // Middle-click -> Daily Note in new tab
    fireEvent(june17, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(onOpen).toHaveBeenLastCalledWith('day', day(2026, 5, 17), true);
    expect(onOpenCreations).not.toHaveBeenCalled();

    // ⌘⇧Click -> Day Creations showcase
    fireEvent.click(june17, { metaKey: true, shiftKey: true });
    expect(onOpenCreations).toHaveBeenCalledTimes(1);
    expect(onOpenCreations).toHaveBeenLastCalledWith('2026-06-17', false);

    // ⌥Click (Option+Click) -> Day Creations showcase
    fireEvent.click(june17, { altKey: true });
    expect(onOpenCreations).toHaveBeenCalledTimes(2);
    expect(onOpenCreations).toHaveBeenLastCalledWith('2026-06-17', false);
  });

  it('keeps December 31 reachable past occupied and empty dates, and supports Shift and keyboard pinning', () => {
    const files = [note('First.md', Date.UTC(2026, 11, 31, 12)), note('Other.md', Date.UTC(2027, 0, 1, 12))];
    const texts = new Map([['First.md', 'One'], ['Other.md', 'Two']]);
    const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
    const onOpen = vi.fn();
    const onBrowseNotes = vi.fn();
    const onOpenNote = vi.fn();
    render(<Calendar month={day(2026, 11, 1)} has={() => false} onOpen={onOpen} onOpenCalendar={vi.fn()}
      dayCreations={snapshot} onOpenNote={onOpenNote} onBrowseNotes={onBrowseNotes} />);
    const cell = (iso: string) => screen.getAllByTestId('calendar-day').find((el) => el.dataset.date === iso)!;
    const origin = cell('2026-12-31');
    origin.getBoundingClientRect = () => new DOMRect(120, 310, 32, 30);
    fireEvent.mouseEnter(origin);
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS); });
    const preview = screen.getByTestId('calendar-day-popover');
    preview.getBoundingClientRect = () => new DOMRect(300, 300, 340, 210);
    fireEvent.mouseLeave(origin);
    fireEvent.mouseEnter(cell('2027-01-01'), { clientX: 154, clientY: 327 });
    act(() => { vi.advanceTimersByTime(95); });
    fireEvent.mouseLeave(cell('2027-01-01'));
    fireEvent.mouseEnter(cell('2027-01-02'), { clientX: 187, clientY: 334 });
    act(() => { vi.advanceTimersByTime(120); });
    fireEvent.mouseEnter(preview);
    act(() => { vi.advanceTimersByTime(500); });
    expect(preview).toHaveAttribute('data-date', '2026-12-31');
    fireEvent.click(screen.getByTestId('calendar-popover-row'));
    expect(onOpenNote).toHaveBeenCalledWith('First.md', false);

    fireEvent.mouseEnter(origin);
    act(() => { vi.advanceTimersByTime(40); });
    fireEvent.keyDown(window, { key: 'Shift', shiftKey: true });
    fireEvent.mouseLeave(origin);
    fireEvent.mouseEnter(cell('2027-01-01'));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByTestId('calendar-day-popover')).toHaveAttribute('data-pinned', 'true');
    fireEvent.click(screen.getByTestId('calendar-filter-day'));
    expect(onBrowseNotes).toHaveBeenCalledWith('2026-12-31');
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();

    fireEvent.keyDown(origin, { key: ' ' });
    expect(screen.getByTestId('calendar-popover-row')).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    expect(origin).toHaveFocus();
    const search = document.createElement('input');
    const onFieldEscape = vi.fn((event: Event) => event.preventDefault());
    search.addEventListener('keydown', onFieldEscape);
    document.body.append(search);
    search.focus();
    fireEvent.mouseEnter(origin, { shiftKey: true });
    expect(screen.getByTestId('calendar-day-popover')).toBeVisible();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    expect(onFieldEscape).not.toHaveBeenCalled();
    search.remove();

    fireEvent.click(origin, { shiftKey: true });
    expect(screen.getByTestId('calendar-day-popover')).toBeVisible();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens hover card after 210ms, scrubs in 60ms on adjacent days, and never opens on empty days', () => {
    const files: VaultFile[] = [
      note('Kaizen/Morning Note.md', Date.UTC(2026, 5, 17, 10, 15)),
      note('Kaizen/Next Day Note.md', Date.UTC(2026, 5, 18, 11, 30)),
    ];
    const texts = new Map([
      ['Kaizen/Morning Note.md', '# Morning Note\nBody.'],
      ['Kaizen/Next Day Note.md', '# Next Day Note\nBody.'],
    ]);
    const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
    const onOpenNote = vi.fn();
    const onOpenCreations = vi.fn();

    render(
      <Calendar
        month={day(2026, 5, 1)}
        onMonthChange={vi.fn()}
        has={() => false}
        onOpen={vi.fn()}
        onOpenCalendar={vi.fn()}
        dayCreations={snapshot}
        onOpenNote={onOpenNote}
        onOpenCreations={onOpenCreations}
      />,
    );

    const cell = (iso: string) =>
      screen.getAllByTestId('calendar-day').find((el) => el.getAttribute('data-date') === iso)!;

    // Empty day -> never opens hover card
    fireEvent.mouseEnter(cell('2026-06-16'));
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS + 100);
    });
    expect(screen.queryByTestId('calendar-day-popover')).not.toBeInTheDocument();

    // Active day -> opens after 210ms (not before)
    fireEvent.mouseEnter(cell('2026-06-17'));
    act(() => {
      vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS - 30);
    });
    expect(screen.queryByTestId('calendar-day-popover')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(40);
    });
    const popover = screen.getByTestId('calendar-day-popover');
    expect(popover).toHaveAttribute('data-date', '2026-06-17');
    expect(popover).toHaveTextContent('Morning Note');

    // Scrubbing directly to adjacent active day switches in 60ms
    fireEvent.mouseEnter(cell('2026-06-18'));
    act(() => {
      vi.advanceTimersByTime(HOVER_SCRUB_DELAY_MS + 5);
    });
    expect(screen.getByTestId('calendar-day-popover')).toHaveAttribute('data-date', '2026-06-18');
    expect(screen.getByTestId('calendar-day-popover')).toHaveTextContent('Next Day Note');

    // Scrubbing onto an empty day closes immediately
    fireEvent.mouseEnter(cell('2026-06-19'));
    expect(screen.queryByTestId('calendar-day-popover')).not.toBeInTheDocument();
  });
});
