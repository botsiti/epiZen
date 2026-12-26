import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { DayCreationsSnapshot } from '../lib/dayCreations';
import { addMonths, formatDate, isoWeek, monthGrid, sameDay, startOfMonth, today } from '../lib/dates';
import type { Period } from '../lib/periodic';
import { opensInNewTab } from '../lib/tabs';
import { CalendarDayPopover } from './calendar/CalendarDayPopover';
import { opensDayCreations, useCalendarDayHover } from './calendar/useCalendarDayHover';
import { openClicks } from './workspace/clicks';

interface Props {
  calendarEnabled?: boolean;
  /** Optional controlled month; when omitted, Calendar owns month navigation state locally so `<`/`>` never re-renders root `App()`. */
  month?: Date;
  onMonthChange?: (month: Date) => void;
  /** Whether that day's, week's or month's note exists, for the dot under it. */
  has: (period: Period, date: Date) => boolean;
  /** The day, week or month whose note is open. */
  selected?: { period: Period; date: Date };
  /** Opens the note, or creates it with built-in starting text; `newTab` for a ⌘-click or a middle click. */
  onOpen: (period: Period, date: Date, newTab: boolean) => void;
  /** Opens the big calendar: the time blocks of a week or a day, and the timer. */
  onOpenCalendar: (newTab: boolean) => void;
  /** Shared incremental day creations index for density cues and hover preview cards. */
  dayCreations?: DayCreationsSnapshot;
  /** Opens a specific vault note from the hover preview card. */
  onOpenNote?: (path: string, newTab?: boolean) => void;
  /** Opens the Day Creations visual showcase for a civil date (`⌘⇧Click`, `⌥Click`, or popover action). */
  onOpenCreations?: (dateIso: string, newTab?: boolean) => void;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** A month in the sidebar. A day opens its daily note, a week number its weekly note, the month's name its monthly note. */
export const Calendar = memo(function Calendar({
  month: controlledMonth,
  onMonthChange,
  has,
  selected,
  onOpen,
  onOpenCalendar,
  calendarEnabled = true,
  dayCreations,
  onOpenNote,
  onOpenCreations,
}: Props) {
  const [localMonth, setLocalMonth] = useState(() => startOfMonth(today()));
  const month = controlledMonth ?? localMonth;
  const setMonth = useCallback(
    (next: Date) => {
      if (controlledMonth === undefined) setLocalMonth(next);
      onMonthChange?.(next);
    },
    [controlledMonth, onMonthChange],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const now = today();
  const isSelected = (period: Period, date: Date) => selected?.period === period && sameDay(selected.date, date);
  const classes = (...names: (string | false)[]) => names.filter(Boolean).join(' ');

  const hasHoverContent = useCallback(
    (dateIso: string) => {
      if (!dayCreations) return false;
      const summary = dayCreations.getSummary(dateIso);
      return Boolean(summary && (summary.total > 0 || summary.hasDailyNote || summary.bulkImportedNotes > 0));
    },
    [dayCreations],
  );

  const hover = useCalendarDayHover({ hasContent: hasHoverContent, containerRef });

  const activeHydrated = useMemo(
    () => (dayCreations && hover.active ? dayCreations.hydrateDayCreations(hover.active.dateIso) : undefined),
    [dayCreations, hover.active],
  );

  return (
    <div ref={containerRef} className="calendar" data-testid="calendar">
      <div className="calendar-head">
        <button
          type="button"
          className={classes('calendar-month', has('month', month) && 'has-note', isSelected('month', month) && 'is-selected')}
          {...openClicks((newTab) => onOpen('month', month, newTab))}
          title="Open this month's note"
          data-testid="calendar-month"
        >
          {formatDate(month, 'MMMM YYYY')}
        </button>
        {calendarEnabled && <button type="button" className="icon-button calendar-open" {...openClicks(onOpenCalendar)} aria-label="Open the calendar" title="Open the calendar: time blocks and the timer" data-testid="calendar-open">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            <rect x="5" y="8.5" width="3" height="2.5" rx="0.6" fill="currentColor" />
          </svg>
        </button>}
        <button type="button" className="icon-button" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month" data-testid="calendar-prev">
          ‹
        </button>
        <button type="button" className="icon-button" onClick={() => setMonth(addMonths(now, 0))} aria-label="This month" title="This month">
          •
        </button>
        <button type="button" className="icon-button" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month" data-testid="calendar-next">
          ›
        </button>
      </div>
      <table className="calendar-grid">
        <thead>
          <tr>
            <th className="calendar-week-head">W</th>
            {WEEKDAYS.map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week) => {
            const monday = week[0] ?? month;
            const number = isoWeek(monday).week;
            return (
              <tr key={monday.getTime()}>
                <td>
                  <button
                    type="button"
                    className={classes('calendar-cell calendar-week', has('week', monday) && 'has-note', isSelected('week', monday) && 'is-selected')}
                    {...openClicks((newTab) => onOpen('week', monday, newTab))}
                    title={`Week ${number}`}
                    data-testid="calendar-week"
                    data-week={number}
                  >
                    {number}
                  </button>
                </td>
                {week.map((date) => {
                  const dateIso = formatDate(date, 'YYYY-MM-DD');
                  const summary = dayCreations?.getSummary(dateIso);
                  const creationCount = summary?.total ?? 0;
                  const bulkOnlyCount = creationCount === 0 ? (summary?.bulkImportedNotes ?? 0) : 0;
                  const hasNote = has('day', date);
                  const suppressTooltip = Boolean(dayCreations && (creationCount > 0 || summary?.hasDailyNote || bulkOnlyCount > 0));
                  return (
                    <td key={date.getTime()}>
                      <button
                        type="button"
                        className={classes(
                          'calendar-cell',
                          date.getMonth() !== month.getMonth() && 'is-outside',
                          sameDay(date, now) && 'is-today',
                          hasNote && 'has-note',
                          creationCount > 0 && 'has-creations',
                          creationCount >= 4 && 'has-rich-creations',
                          bulkOnlyCount > 0 && 'has-bulk-creations',
                          isSelected('day', date) && 'is-selected',
                        )}
                        data-bulk-count={bulkOnlyCount > 0 ? bulkOnlyCount : undefined}
                        onClick={(event) => {
                          event.preventDefault();
                          hover.dismiss();
                          if (onOpenCreations && opensDayCreations(event)) {
                            onOpenCreations(dateIso, false);
                            return;
                          }
                          onOpen('day', date, opensInNewTab(event));
                        }}
                        onAuxClick={(event) => {
                          if (event.button !== 1) return;
                          event.preventDefault();
                          hover.dismiss();
                          onOpen('day', date, true);
                        }}
                        onPointerDown={hover.dismiss}
                        onMouseEnter={(event) => hover.onDayEnter(dateIso, event.currentTarget)}
                        onMouseLeave={hover.onDayLeave}
                        aria-label={formatDate(date, 'dddd, D MMMM YYYY')}
                        title={suppressTooltip ? undefined : formatDate(date, 'dddd, D MMMM YYYY')}
                        data-testid="calendar-day"
                        data-date={dateIso}
                      >
                        {date.getDate()}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {hover.active && activeHydrated && (
        <CalendarDayPopover
          anchor={hover.active}
          placement="right"
          hydrated={activeHydrated}
          onMouseEnter={hover.onPopoverEnter}
          onMouseLeave={hover.onPopoverLeave}
          onClose={hover.dismiss}
          onOpenNote={onOpenNote}
          onOpenDay={(date, newTab) => onOpen('day', date, Boolean(newTab))}
          onOpenCreations={onOpenCreations}
        />
      )}
    </div>
  );
});
