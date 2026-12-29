import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { createDayCreationsIndex } from '../../lib/dayCreations';
import { day } from '../../lib/dates';
import { linkResolver } from '../../lib/links';
import { DEFAULT_PERIODIC, periodicCatalog } from '../../lib/periodic';
import { createLibraryIndex } from '../../lib/vaultIndex';
import { Calendar } from '../Calendar';
import { HoverNotePopover } from '../hover/HoverNotePopover';
import { HOVER_INTENT_DELAY_MS, useHoverNoteController } from '../hover/useHoverNoteController';
import { CalendarDayPopover } from './CalendarDayPopover';
import { TimeGrid } from './TimeGrid';
import { HOVER_CLOSE_GRACE_MS, HOVER_OPEN_DELAY_MS } from './useCalendarDayHover';

vi.mock('../../lib/api', () => ({
  readNote: vi.fn(() => Promise.resolve('# Field Notes\n\nBody text.')),
  writeNote: vi.fn(() => Promise.resolve()),
  writeNoteScoped: vi.fn(() => Promise.resolve()),
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  openExternalUrl: vi.fn(() => Promise.resolve()),
}));

function note(path: string, createdMs: number): VaultFile {
  return { path, kind: 'note', created: createdMs, modified: createdMs };
}

function makeAnchor(dateIso: string) {
  const rect = new DOMRect(100, 120, 32, 28);
  const containerRect = new DOMRect(0, 60, 260, 240);
  return { dateIso, anchorRect: rect, containerRect };
}

describe('CalendarDayPopover', () => {
  it('fits a date preview beside a wide sidebar before resorting to the other side', () => {
    const file = note('Example.md', Date.UTC(2026, 11, 27, 11));
    const data = createDayCreationsIndex()({
      files: [file], texts: new Map([[file.path, 'Example']]), timeZone: 'UTC',
    }).hydrateDayCreations('2026-12-27');
    // 311px remains between the month and the edge of the app.
    const right = window.innerWidth - 311;
    const anchor = {
      dateIso: '2026-12-27',
      anchorRect: new DOMRect(right - 36, 200, 30, 30),
      containerRect: new DOMRect(10, 70, right - 10, 260),
    };
    render(<CalendarDayPopover anchor={anchor} placement="right" hydrated={data}
      onMouseEnter={vi.fn()} onMouseLeave={vi.fn()} onClose={vi.fn()} />);
    const card = screen.getByTestId('calendar-day-popover');
    const left = parseFloat(card.style.left);
    expect(left).toBeGreaterThan(right);
    expect(left + parseFloat(card.style.width)).toBeLessThan(window.innerWidth);
  });

  it('renders serif date, tabular count, up to 6 aligned rows with data-wikilink, and expand/footer actions', () => {
    const files: VaultFile[] = [
      note('2026-06-17.md', Date.UTC(2026, 5, 17, 7, 0)),
      note('Rating/kino/Past Lives.md', Date.UTC(2026, 5, 10, 10, 0)),
      note('Kaizen/Note 1.md', Date.UTC(2026, 5, 17, 9, 10)),
      note('Kaizen/Note 2.md', Date.UTC(2026, 5, 17, 10, 20)),
      note('Kaizen/Note 3.md', Date.UTC(2026, 5, 17, 11, 30)),
      note('Kaizen/Note 4.md', Date.UTC(2026, 5, 17, 12, 40)),
      note('Kaizen/Note 5.md', Date.UTC(2026, 5, 17, 13, 50)),
      note('Kaizen/Note 6.md', Date.UTC(2026, 5, 17, 14, 55)),
    ];
    const texts = new Map<string, string>([
      ['2026-06-17.md', '---\nperiod: day\ndate: 2026-06-17\n---\n\n### Captures\n- 15:10 Sunset walk [captured:: 2026-06-17T15:10:00Z] ^c1\n'],
      ['Rating/kino/Past Lives.md', '---\nDirector: Celine Song\nWatched: 2026-06-17\nRating: 92\n---\n'],
      ['Kaizen/Note 1.md', '# Note 1'],
      ['Kaizen/Note 2.md', '# Note 2'],
      ['Kaizen/Note 3.md', '# Note 3'],
      ['Kaizen/Note 4.md', '# Note 4'],
      ['Kaizen/Note 5.md', '# Note 5'],
      ['Kaizen/Note 6.md', '# Note 6'],
    ]);

    const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
    const resolve = linkResolver(files);
    const library = createLibraryIndex()(texts, files, true, resolve);
    const hydrated = createDayCreationsIndex()({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'UTC',
    }).hydrateDayCreations('2026-06-17');

    const onClose = vi.fn();
    const onOpenNote = vi.fn();
    const onOpenCreations = vi.fn();

    render(
      <CalendarDayPopover
        anchor={makeAnchor('2026-06-17')}
        placement="right"
        hydrated={hydrated}
        onMouseEnter={vi.fn()}
        onMouseLeave={vi.fn()}
        onClose={onClose}
        onOpenNote={onOpenNote}
        onOpenCreations={onOpenCreations}
      />,
    );

    const card = screen.getByTestId('calendar-day-popover');
    expect(card).toHaveTextContent('17 Jun 2026');
    expect(card).toHaveTextContent('8 created');

    // Capped at 6 rows; footer displays full count
    const rows = screen.getAllByTestId('calendar-popover-row');
    expect(rows).toHaveLength(6);
    expect(screen.getByTestId('calendar-popover-view-all')).toHaveTextContent('View all 8 from this day');
    expect(screen.getByTestId('calendar-popover-view-all')).toHaveTextContent('⌘⇧Click');

    // Note rows carry data-wikilink="/<path>" for Track A ⌘+Hover chaining
    const noteRow = rows.find((el) => el.getAttribute('data-kind') === 'note')!;
    expect(noteRow.getAttribute('data-wikilink')).toBe('/Kaizen/Note 6.md');

    // Clicking a note row opens it and closes popover (⌘+Click -> newTab = true)
    fireEvent.click(noteRow, { metaKey: true });
    expect(onOpenNote).toHaveBeenCalledWith('Kaizen/Note 6.md', true);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clicking ⤢ expand button opens Day Creations
    fireEvent.click(screen.getByTestId('calendar-popover-expand'));
    expect(onOpenCreations).toHaveBeenCalledWith('2026-06-17', false);

    // Clicking footer button opens Day Creations
    fireEvent.click(screen.getByTestId('calendar-popover-view-all'));
    expect(onOpenCreations).toHaveBeenCalledTimes(2);
  });

  it('stamps data-wikilink on Library rows and opens them cleanly', () => {
    const files: VaultFile[] = [note('Rating/kino/Past Lives.md', Date.UTC(2026, 5, 17, 13, 0))];
    const texts = new Map([
      ['Rating/kino/Past Lives.md', '---\nDirector: Celine Song\nWatched: 2026-06-17\nRating: 92\n---\n'],
    ]);
    const resolve = linkResolver(files);
    const library = createLibraryIndex()(texts, files, true, resolve);
    const hydrated = createDayCreationsIndex()({
      files,
      texts,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'UTC',
    }).hydrateDayCreations('2026-06-17');

    const onOpenNote = vi.fn();
    render(
      <CalendarDayPopover
        anchor={makeAnchor('2026-06-17')}
        placement="below"
        hydrated={hydrated}
        onMouseEnter={vi.fn()}
        onMouseLeave={vi.fn()}
        onClose={vi.fn()}
        onOpenNote={onOpenNote}
        onOpenCreations={vi.fn()}
      />,
    );

    const row = screen.getByTestId('calendar-popover-row');
    expect(row).toHaveAttribute('data-kind', 'library');
    expect(row).toHaveAttribute('data-wikilink', '/Rating/kino/Past Lives.md');
    expect(row).toHaveTextContent('Past Lives');
    expect(row).toHaveTextContent('Celine Song');
    expect(row).toHaveTextContent('92');

    fireEvent.click(row);
    expect(onOpenNote).toHaveBeenCalledWith('Rating/kino/Past Lives.md', false);
  });

  it('wires TimeGrid day headers for hover preview and ⌘⇧Click / ⌥Click while preserving plain click', () => {
    vi.useFakeTimers();
    try {
      const files: VaultFile[] = [note('Notes/Field Notes.md', Date.UTC(2026, 5, 17, 11, 0))];
      const texts = new Map([['Notes/Field Notes.md', '# Field Notes\n']]);
      const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
      const onHead = vi.fn();
      const onOpenCreations = vi.fn();

      render(
        <TimeGrid
          rangeKey="week-2026-06-15"
          zone="UTC"
          now={Date.UTC(2026, 5, 17, 12, 0)}
          columns={[
            { date: day(2026, 5, 17), key: '2026-06-17', plans: [], allDay: [], tasks: [], total: 0 },
          ]}
          hours={{ first: 8 * 60, last: 20 * 60 }}
          dayHours={{ first: 8 * 60, last: 20 * 60 }}
          early={false}
          late={false}
          onFold={vi.fn()}
          categories={[]}
          plans={{ calendars: [] }}
          onManageCalendars={vi.fn()}
          calendarFor={() => undefined}
          calendarOnly={() => false}
          onPlan={() => Promise.resolve()}
          onMovePlan={() => Promise.resolve()}
          onDeletePlan={vi.fn()}
          onDeleteTask={vi.fn()}
          onFocus={vi.fn()}
          onEditPlan={vi.fn()}
          onOpenDay={vi.fn()}
          onOpenLinkedNote={vi.fn()}
          onHead={onHead}
          dayCreations={snapshot}
          onOpenCreations={onOpenCreations}
        />,
      );

      const head = screen.getByTestId('cal-day-head');
      expect(head).toHaveClass('has-creations');

      // Hover opens popover below the header
      fireEvent.mouseEnter(head);
      act(() => {
        vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS + 10);
      });
      expect(screen.getByTestId('calendar-day-popover')).toHaveTextContent('Field Notes');

      // Plain click still calls onHead
      fireEvent.click(head);
      expect(onHead).toHaveBeenCalledWith(day(2026, 5, 17));
      expect(onOpenCreations).not.toHaveBeenCalled();

      // ⌘⇧Click & ⌥Click open Day Creations
      fireEvent.click(head, { metaKey: true, shiftKey: true });
      fireEvent.click(head, { altKey: true });
      expect(onOpenCreations).toHaveBeenCalledTimes(2);
      expect(onOpenCreations).toHaveBeenLastCalledWith('2026-06-17', false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps CalendarDayPopover open while hovering child HoverNotePopover and peels Escape strictly LIFO', async () => {
    vi.useFakeTimers();
    try {
      const files: VaultFile[] = [note('Notes/Field Notes.md', Date.UTC(2026, 5, 17, 11, 0))];
      const texts = new Map([['Notes/Field Notes.md', '# Field Notes\n\nBody text.']]);
      const resolve = linkResolver(files);
      const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });

      function StackedPopoversHarness() {
        const hoverController = useHoverNoteController({
          enabled: true,
          vaultRoot: '/vault',
          files,
          frontNote: undefined,
          resolveVaultLink: resolve,
        });
        return (
          <div>
            <Calendar
              month={day(2026, 5, 1)}
              onMonthChange={vi.fn()}
              has={() => false}
              onOpen={vi.fn()}
              onOpenCalendar={vi.fn()}
              dayCreations={snapshot}
              onOpenNote={vi.fn()}
              onOpenCreations={vi.fn()}
            />
            {hoverController.stack.map((entry) => (
              <HoverNotePopover
                key={entry.id}
                entry={entry}
                vaultRoot="/vault"
                files={files}
                texts={texts}
                linkTargets={[]}
                onSaved={vi.fn()}
                onUnsaved={vi.fn()}
                onOpenLink={vi.fn()}
                onPromote={vi.fn()}
                onOpenImage={vi.fn()}
                onPin={hoverController.pinPopover}
                onRegisterHandle={hoverController.registerHandle}
                onMouseEnter={hoverController.notifyPopoverMouseEnter}
                onMouseLeave={hoverController.notifyPopoverMouseLeave}
              />
            ))}
          </div>
        );
      }

      render(<StackedPopoversHarness />);

      // 1. Hover June 17 cell -> CalendarDayPopover opens.
      const dayCell = document.querySelector<HTMLElement>('[data-testid="calendar-day"][data-date="2026-06-17"]')!;
      fireEvent.mouseEnter(dayCell);
      await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_OPEN_DELAY_MS + 10); });
      const dayPop = screen.getByTestId('calendar-day-popover');
      const row = screen.getByTestId('calendar-popover-row');

      // 2. ⌘+Hover the row inside CalendarDayPopover -> HoverNotePopover opens above it.
      fireEvent.mouseMove(row, { metaKey: true, clientX: 160, clientY: 160 });
      await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS + 10); });
      const notePop = screen.getByTestId('hover-note-popover');
      expect(notePop).toBeVisible();

      // 3. Move pointer out of CalendarDayPopover into HoverNotePopover -> CalendarDayPopover stays open past grace!
      fireEvent.mouseLeave(dayPop, { relatedTarget: notePop });
      await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_CLOSE_GRACE_MS + 100); });
      expect(screen.getByTestId('calendar-day-popover')).toBeVisible();
      expect(screen.getByTestId('hover-note-popover')).toBeVisible();

      // 4. First Escape closes ONLY HoverNotePopover; CalendarDayPopover remains open!
      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape' });
        await Promise.resolve();
      });
      expect(screen.queryByTestId('hover-note-popover')).toBeNull();
      expect(screen.getByTestId('calendar-day-popover')).toBeVisible();

      // 5. Second Escape closes CalendarDayPopover cleanly.
      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape' });
        await Promise.resolve();
      });
      expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows subtle bulk-imported cue on mini-calendar cells and popover when bulkImportedNotes > 0 and total === 0', async () => {
    vi.useFakeTimers();
    try {
      const burstStart = Date.UTC(2026, 5, 17, 6, 0, 0);
      const files: VaultFile[] = [];
      const texts = new Map<string, string>();
      for (let i = 0; i < 28; i += 1) {
        const path = `Imported/Note ${i}.md`;
        files.push(note(path, burstStart + i * 500));
        texts.set(path, `# Imported ${i}`);
      }
      const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
      const onOpenCreations = vi.fn();

      render(
        <Calendar
          month={day(2026, 5, 1)}
          onMonthChange={vi.fn()}
          has={() => false}
          onOpen={vi.fn()}
          onOpenCalendar={vi.fn()}
          dayCreations={snapshot}
          onOpenNote={vi.fn()}
          onOpenCreations={onOpenCreations}
        />,
      );

      const cell = document.querySelector<HTMLElement>('[data-testid="calendar-day"][data-date="2026-06-17"]')!;
      expect(cell).toHaveClass('has-bulk-creations');
      expect(cell).not.toHaveClass('has-creations');
      expect(cell).toHaveAttribute('data-bulk-count', '28');

      fireEvent.mouseEnter(cell);
      await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_OPEN_DELAY_MS + 10); });
      expect(screen.getByTestId('calendar-day-popover')).toHaveTextContent('28 synced');
      expect(screen.getByTestId('calendar-popover-bulk-note')).toHaveTextContent('28 synced notes hidden');
      fireEvent.click(screen.getByTestId('calendar-popover-view-all'));
      expect(onOpenCreations).toHaveBeenCalledWith('2026-06-17', false);
    } finally {
      vi.useRealTimers();
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
});
