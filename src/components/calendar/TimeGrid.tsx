import { useTaskColor } from '../CategoryColors';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { CalendarEvent, CalendarInfo } from '../../lib/api';
import type { DayCreationsSnapshot } from '../../lib/dayCreations';
import { formatDate } from '../../lib/dates';
import { clock, formatMinutes } from '../../lib/day';
import { calendarHourLabel, clip, dragged, drawn, lanes, snapDown, type DragEdge, type Hours } from '../../lib/schedule';
import { planText, type PlanBlock } from '../../lib/plans';
import type { Session } from '../../lib/timer';
import { FocusMenu, type FocusHow } from './FocusMenu';
import { calendarLabel } from '../../lib/plans';
import { Select } from '../Select';
import { Layer } from '../Layer';
import { TaskPicker } from './TaskPicker';
import type { DayTaskRef, TaskChoice } from './types';
import { useEscape } from './useEscape';
import { eventColor } from '../../lib/calendarSources';
import { calendarMoment } from '../../lib/calendarZone';
import type { PlansApi } from './usePlans';
import { CalendarDayPopover } from './CalendarDayPopover';
import { CalendarGlyph } from './CalendarGlyph';
import { opensDayCreations, useCalendarDayHover } from './useCalendarDayHover';

/** A plan on a day: its event in Calendar, and the task it is bound to, when Epizen finds it. */
export interface GridPlan extends PlanBlock {
  canTrack?: boolean;
  task?: DayTaskRef;
  /** The task's note is this day's, so the task can be timed from here. */
  here: boolean;
}

export interface Column {
  date: Date;
  path?: string;
  /** `YYYY-MM-DD`. */
  key: string;
  /** Apple Calendar's timed events, and its all-day ones. */
  plans: GridPlan[];
  allDay: GridPlan[];
  tasks: DayTaskRef[];
  /** Minutes the day's note logs. */
  total: number;
}

interface Props {
  projectTasks?: ReactNode;
  periodicEnabled?: boolean;
  fitHours?: boolean;
  selectedDay?: string;
  /** Identifies the displayed range/mode/zone so transient gestures clear without remounting. */
  rangeKey: string;
  /** Incremented by explicit "Today" navigation to recenter the current time when off-screen. */
  scrollNowToken?: number;
  zone: string;
  now: number;
  focusEnabled?: boolean;
  onManageCalendars: (trigger: HTMLElement) => void;
  columns: Column[];
  hours: Hours;
  dayHours: Hours;
  onDayHours?: (edge: 'start' | 'end', trigger: HTMLElement) => void;
  early: boolean;
  late: boolean;
  onFold: (edge: 'early' | 'late') => void;
  categories: string[];
  session?: Session;
  /** One wide day rather than a week. */
  wide?: boolean;
  /** A task line whose blocks stand out, in the day view. */
  highlight?: number;
  plans: Pick<PlansApi, 'calendars'> & { loading?: boolean };
  /** The calendar a plan of that category goes to, unless another is picked. */
  calendarFor: (category?: string) => CalendarInfo | undefined;
  calendarOnly: (category: string | undefined, calendar: string) => boolean;
  /** Plans a task (new or the day's) from `start` to `end`, in that calendar. */
  onPlan: (date: Date, start: number, end: number, choice: TaskChoice, calendar: string) => Promise<unknown>;
  onMovePlan: (date: Date, plan: GridPlan, start: number, end: number, edge: DragEdge) => Promise<unknown>;
  onDeletePlan: (plan: GridPlan) => void;
  onDeleteTask: (plan: GridPlan) => void;
  /** A focus round on a plan's task, from the right-click menu. */
  onFocus: (date: Date, item: DayTaskRef, how: FocusHow) => void;
  onEditPlan: (plan: GridPlan) => void;
  /** A block's title: opens the day's page. */
  onOpenDay: (date: Date, newTab?: boolean) => void;
  onOpenLinkedNote?: (path: string, newTab?: boolean) => void;
  /** A day's name above its column. */
  onHead: (date: Date) => void;
  /** Shared incremental day creations index for day header cues and hover preview card. */
  dayCreations?: DayCreationsSnapshot;
  onBrowseNotes?: (dateIso: string) => void;
  /** Opens the Day Creations visual showcase for a civil date (`⌘⇧Click`, `⌥Click`, or popover action). */
  onOpenCreations?: (dateIso: string, newTab?: boolean) => void;
}

type Popover =
  | { kind: 'new'; col: number; start: number; end: number; x: number; y: number }
  | { kind: 'delete-plan'; col: number; plan: GridPlan; x: number; y: number }
  | { kind: 'plan-menu'; col: number; plan: GridPlan; x: number; y: number };

const NO_FOCUS = 'Focus runs on today’s tasks: the timer logs into today’s note.';

const GUTTER = 60;
const POPOVER_WIDTH = 300;
const HOUR_HEIGHT = 64;
const FIT_MIN_HEIGHT = 16;
const MIN_EVENT_HEIGHT = 20;

interface Drag {
  key: string;
  origin: number;
  col: number;
  start: number;
  end: number;
}

function scrollGrid(grid: HTMLElement, position: ScrollToOptions) {
  const reduced = document.documentElement.dataset.motion === 'off'
    || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (typeof grid.scrollTo === 'function') grid.scrollTo({ ...position, behavior: reduced ? 'auto' : 'smooth' });
  else {
    if (position.top !== undefined) grid.scrollTop = position.top;
    if (position.left !== undefined) grid.scrollLeft = position.left;
  }
}

const wordsOf = (plan: GridPlan) => plan.task && !plan.canTrack
  ? planText(plan.task.task.category?.name, plan.task.task.label)
  : plan.event;

/**
 * Days side by side, hours down: Apple Calendar's events, as Calendar and Senioro draw them. A
 * plan is drawn on empty time; events are moved, resized and deleted in place, in Calendar.
 */
export function TimeGrid(props: Props) {
  const taskColor = useTaskColor();
  const hoursTrigger = useRef<HTMLButtonElement>(null);
  const { rangeKey, fitHours = false, scrollNowToken = 0, columns, hours, dayHours, early, late, onFold, onDayHours, categories, session, wide, highlight, plans, calendarFor, onPlan, onMovePlan, onDeletePlan, onDeleteTask, onFocus, onEditPlan, onOpenDay, onOpenLinkedNote, onHead, dayCreations, onOpenCreations } = props;
  const grid = useRef<HTMLDivElement>(null);
  const days = useRef<HTMLDivElement>(null);
  const allDay = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const hourCount = (hours.last - hours.first) / 60;
  const minHourHeight = fitHours ? FIT_MIN_HEIGHT : HOUR_HEIGHT;
  const minBodyHeight = hourCount * minHourHeight;
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    setMeasuredHeight(element.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasuredHeight(entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [minBodyHeight]);
  const clicked = useRef(false);
  const [draft, setDraft] = useState<{ col: number; start: number; end: number; saving?: boolean }>();
  const [drag, setDrag] = useState<Drag>();
  const endGesture = useRef<() => void>(undefined);
  useEffect(() => () => endGesture.current?.(), []);
  const trackGesture = useCallback((move: (event: PointerEvent) => void, finish: (event: PointerEvent) => void) => {
    endGesture.current?.();
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      endGesture.current = undefined;
    };
    const up = (event: PointerEvent) => { stop(); finish(event); };
    const cancel = () => { stop(); setDraft(undefined); setDrag(undefined); };
    endGesture.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  }, []);
  const [held, setHeld] = useState<ReadonlyMap<string, { start: number; end: number }>>(new Map());
  const [popover, setPopover] = useState<Popover>();
  const [prevRangeKey, setPrevRangeKey] = useState(rangeKey);
  const [settleTick, setSettleTick] = useState(0);
  if (rangeKey !== prevRangeKey) {
    setPrevRangeKey(rangeKey);
    setSettleTick((tick) => tick + 1);
    setPopover(undefined);
    setDrag(undefined);
    setDraft(undefined);
  }
  useLayoutEffect(() => { endGesture.current?.(); }, [rangeKey]);

  const hasAllDay = columns.some((col) => col.allDay.length > 0);
  const [allDayReserve, setAllDayReserve] = useState(0);
  if (!hasAllDay && !plans.loading && allDayReserve !== 0) setAllDayReserve(0);
  const showAllDayPlaceholder = !hasAllDay && Boolean(plans.loading) && allDayReserve > 0;
  useLayoutEffect(() => {
    const element = allDay.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const next = Math.ceil(element.offsetHeight);
      if (next > 0) setAllDayReserve((current) => (current === next ? current : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasAllDay]);

  const now = calendarMoment(props.now, props.zone);
  const todayKey = now.toPlainDate().toString();
  const nowMinute = now.hour * 60 + now.minute + now.second / 60;

  // On a very narrow pane the week can pan horizontally. Keep the chosen day in
  // sight when returning from Day, jumping to Today or resizing a sidebar.
  const selectedColumn = columns.findIndex((column) => column.key === (props.selectedDay ?? todayKey));
  const columnCount = columns.length;
  useLayoutEffect(() => {
    const node = grid.current;
    if (!node || selectedColumn < 0 || columnCount === 1) return;
    const reveal = () => {
      if (node.scrollWidth <= node.clientWidth) return;
      const width = (node.scrollWidth - GUTTER) / columnCount;
      const start = width * selectedColumn;
      const space = node.clientWidth - GUTTER;
      if (start < node.scrollLeft || start + width > node.scrollLeft + space) {
        const visibleDays = Math.max(1, Math.round(space / width));
        node.scrollLeft = width * Math.max(0, selectedColumn - Math.floor((visibleDays - 1) / 2));
      }
    };
    reveal();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reveal) : undefined;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [columnCount, selectedColumn, rangeKey, scrollNowToken, fitHours]);

  const hourHeight = Math.max(minHourHeight, measuredHeight / hourCount);
  const y = (minutes: number) => ((minutes - hours.first) / 60) * hourHeight;
  const showNow = nowMinute >= hours.first && nowMinute <= hours.last && columns.some((col) => col.key === todayKey);
  const nowOffsetY = ((nowMinute - hours.first) / 60) * hourHeight;
  const didInitialScroll = useRef(false);
  const lastFit = useRef(fitHours);
  const lastScrollNowToken = useRef(scrollNowToken);
  useLayoutEffect(() => {
    if (!measuredHeight) return;
    const jump = scrollNowToken !== lastScrollNowToken.current;
    const zoomingIn = lastFit.current && !fitHours;
    const initial = !didInitialScroll.current;
    lastFit.current = fitHours;
    lastScrollNowToken.current = scrollNowToken;
    didInitialScroll.current = true;
    if (!initial && !jump && !zoomingIn) return;
    const gridEl = grid.current;
    if (!gridEl) return;
    const maxScroll = gridEl.scrollHeight - gridEl.clientHeight;
    if (maxScroll <= 0) return;
    if (!showNow) {
      if (jump) scrollGrid(gridEl, { top: nowMinute < hours.first ? 0 : maxScroll });
      return;
    }
    const headerH = days.current?.offsetHeight ?? 0;
    const bodyTop = body.current ? body.current.offsetTop : headerH;
    const visibleBody = Math.max(120, gridEl.clientHeight - headerH);
    const nowY = bodyTop + nowOffsetY;
    const minComfort = gridEl.scrollTop + headerH + visibleBody * 0.15;
    const maxComfort = gridEl.scrollTop + headerH + visibleBody * 0.85;
    if (nowY >= minComfort && nowY <= maxComfort) return;
    const desired = Math.max(0, Math.min(maxScroll, nowY - headerH - visibleBody / 3));
    if (jump) scrollGrid(gridEl, { top: desired });
    else gridEl.scrollTop = desired;
  }, [fitHours, hours.first, measuredHeight, nowMinute, scrollNowToken, showNow, nowOffsetY]);

  // The late-hours button stays pinned even when the new hours are below the viewport.
  const previousLate = useRef(late);
  useLayoutEffect(() => {
    if (late && !previousLate.current && grid.current) scrollGrid(grid.current, { top: grid.current.scrollHeight });
    previousLate.current = late;
  }, [late]);
  const minuteAt = (clientY: number) => {
    const top = body.current?.getBoundingClientRect().top ?? 0;
    return Math.max(hours.first, Math.min(hours.last, hours.first + ((clientY - top) / hourHeight) * 60));
  };
  /** Anchor to the selected time in window coordinates, even after scrolling the grid. */
  const placeAt = useCallback((col: number, start: number) => {
    const box = body.current?.getBoundingClientRect();
    const width = box?.width ?? 800;
    const column = (width - GUTTER) / Math.max(1, columns.length);
    let x = GUTTER + (col + 1) * column + 8;
    if (x + POPOVER_WIDTH > width) x = GUTTER + col * column - POPOVER_WIDTH - 8;
    if (x < 8) x = width - POPOVER_WIDTH - 16;
    return { x: x + (box?.left ?? 0), y: (box?.top ?? 0) + ((start - hours.first) / 60) * hourHeight - 8 };
  }, [columns.length, hours.first, hourHeight]);
  const close = useCallback(() => {
    setPopover(undefined);
    setDraft((current) => (current?.saving ? current : undefined));
  }, []);

  // Drawing: press on empty time, drag down or up, let go; a click draws half an hour.
  const drawStart = (event: ReactPointerEvent<HTMLDivElement>, col: number) => {
    if (event.button !== 0 || (event.target as Element).closest('.cal-block, .cal-popover')) return;
    if (popover) {
      close();
      return;
    }
    event.preventDefault();
    const from = minuteAt(event.clientY);
    const y0 = event.clientY;
    let moved = false;
    setDraft({ col, ...drawn(from, from, hours) });
    const move = (e: PointerEvent) => {
      if (Math.abs(e.clientY - y0) > 4) moved = true;
      if (moved) {
        const range = drawn(from, minuteAt(e.clientY), hours);
        setDraft((current) => current?.start === range.start && current.end === range.end ? current : { col, ...range });
      }
    };
    const up = (e: PointerEvent) => {
      let range = drawn(from, minuteAt(e.clientY), hours);
      if (!moved) {
        const start = Math.min(snapDown(from), hours.last - 30);
        range = { start, end: start + 30 };
      }
      setDraft({ col, ...range });
      setPopover({ kind: 'new', col, ...range, ...placeAt(col, range.start) });
    };
    trackGesture(move, up);
  };

  // Moving and resizing: the body moves an event, its top and bottom edges resize it. `fixed`
  // keeps one where it is: one Calendar won't let change, or one running past this day.
  const itemDown = useCallback((event: ReactPointerEvent<HTMLDivElement>, item: GridPlan, col: number) => {
    if (event.button !== 0 || (event.target as Element).closest('.cal-block-x')) return;
    event.stopPropagation();
    close();
    if (item.cut || !item.event.writable) return;
    const edge = ((event.target as HTMLElement).dataset.edge as DragEdge | undefined) ?? 'move';
    const y0 = event.clientY, x0 = event.clientX;
    let moved = false;
    const targetAt = (e: PointerEvent) => {
      if (edge !== 'move') return col;
      const bounds = body.current?.getBoundingClientRect();
      if (!bounds || bounds.width <= GUTTER) return col;
      const width = (bounds.width - GUTTER) / columns.length;
      return Math.max(0, Math.min(columns.length - 1, Math.floor((e.clientX - bounds.left - GUTTER) / width)));
    };
    const at = (e: PointerEvent) => dragged(item, edge, ((e.clientY - y0) / hourHeight) * 60);
    const move = (e: PointerEvent) => {
      if (Math.abs(e.clientY - y0) > 3 || edge === 'move' && Math.abs(e.clientX - x0) > 3) moved = true;
      if (moved) {
        const next = at(e);
        const target = targetAt(e);
        setDrag((current) => current?.col === target && current.start === next.start && current.end === next.end
          ? current : { key: item.key, origin: col, col: target, ...next });
      }
    };
    const up = (e: PointerEvent) => {
      setDrag(undefined);
      if (!moved) return;
      // The click that ends a drag on the title isn't a click on the title.
      clicked.current = true;
      setTimeout(() => (clicked.current = false), 0);
      const next = at(e);
      const target = targetAt(e);
      if (target === col && next.start === item.start && next.end === item.end) return;
      const day = columns[target]?.date;
      if (!day) return;
      setHeld((prev) => new Map(prev).set(item.key, next));
      void onMovePlan(day, item, next.start, next.end, edge).finally(() =>
        setHeld((prev) => {
          const rest = new Map(prev);
          rest.delete(item.key);
          return rest;
        }),
      );
    };
    trackGesture(move, up);
  }, [close, columns, hourHeight, onMovePlan, trackGesture]);

  const openLinkedDay = (col: number, plan: GridPlan) => {
    if (plan.task && plan.link && props.onOpenLinkedNote) props.onOpenLinkedNote(plan.link.note);
    else if (plan.here && columns[col]) onOpenDay(columns[col].date);
  };
  const openEditor = useCallback((plan: GridPlan) => {
    if (clicked.current || held.has(plan.key) || (!plan.task && !plan.canTrack && !plan.event.writable)) return;
    close();
    onEditPlan(plan);
  }, [held, close, onEditPlan]);
  const askRemoveEvent = useCallback((col: number, plan: GridPlan) => setPopover({ kind: 'delete-plan', col, plan, ...placeAt(col, plan.start) }), [placeAt]);
  const askDeletePlan = useCallback((col: number, plan: GridPlan) => {
    if (plan.task && !plan.canTrack) {
      close();
      onDeleteTask(plan);
    } else askRemoveEvent(col, plan);
  }, [close, onDeleteTask, askRemoveEvent]);
  const openMenu = useCallback((col: number, plan: GridPlan, x: number, y: number) =>
    setPopover({ kind: 'plan-menu', col, plan, x, y }), []);

  const save = (choice: TaskChoice, calendar: string) => {
    if (popover?.kind !== 'new') return;
    const { col, start, end } = popover;
    setPopover(undefined);
    const pending = { col, start, end, saving: true };
    setDraft(pending);
    void onPlan(columns[col]?.date ?? new Date(), start, end, choice, calendar).finally(() =>
      setDraft((current) => current === pending ? undefined : current));
  };


  // Each event in its calendar's colour, as Calendar and Senioro draw it.
  const toneOf = (event: CalendarEvent) => eventColor(event, plans.calendars, taskColor);
  const hourMarks = Array.from({ length: hourCount + 1 }, (_, i) => hours.first + i * 60);
  const foldCounts = (edge: 'early' | 'late') =>
    columns.map((col) => col.plans.filter((plan) => (edge === 'early' ? plan.start < hours.first : plan.end > hours.last)).map((plan) => ({ key: plan.key, tone: toneOf(plan.event) })));

  const hasHoverContent = useCallback(
    (dateIso: string) => {
      if (!dayCreations) return false;
      const summary = dayCreations.getSummary(dateIso);
      return Boolean(summary && (summary.total > 0 || summary.hasDailyNote || summary.bulkImportedNotes > 0));
    },
    [dayCreations],
  );
  const dayHover = useCalendarDayHover({ hasContent: hasHoverContent });
  const dismissDayPreview = dayHover.dismiss;
  useEffect(() => { dismissDayPreview(); }, [dismissDayPreview, rangeKey, fitHours]);
  const hoveredCreations = useMemo(
    () => (dayCreations && dayHover.active ? dayCreations.hydrateDayCreations(dayHover.active.dateIso) : undefined),
    [dayCreations, dayHover.active],
  );

  return (
    <div ref={grid} className={wide ? 'cal-grid is-day' : 'cal-grid'} style={{ '--cols': columns.length, '--gutter': `${GUTTER}px` } as CSSProperties}
      role="region" aria-label={wide ? 'Day timeline' : 'Week timeline'} tabIndex={0} data-testid="cal-grid" data-fit={fitHours} aria-busy={plans.loading}>
      <div ref={days} className="cal-days">
        <div className="cal-head">
          {onDayHours ? <button ref={hoursTrigger} type="button" className="cal-hours-trigger" onClick={(event) => onDayHours('start', event.currentTarget)}
            aria-label={`Day hours, ${calendarHourLabel(dayHours.first)} to ${calendarHourLabel(dayHours.last)}`} aria-haspopup="dialog" title="Change day hours" data-testid="cal-day-hours">
            <span className="cal-hours-clock" aria-hidden="true" />
            <span>{dayHours.first / 60}–{dayHours.last / 60}</span>
          </button> : <span />}
          {columns.map((col) => {
            const weekend = col.date.getDay() === 0 || col.date.getDay() === 6;
            const creationSummary = dayCreations?.getSummary(col.key);
            const creationCount = creationSummary?.total ?? 0;
            const suppressTooltip = hasHoverContent(col.key);
            return (
              <button
                key={col.key}
                type="button"
                aria-current={col.key === todayKey ? 'date' : undefined}
                aria-keyshortcuts={suppressTooltip ? 'Space Shift+Enter' : undefined}
                aria-description={suppressTooltip ? 'Hold Shift to keep the preview open, or press Space to browse the notes.' : undefined}
                className={`cal-day-head${col.key === todayKey ? ' is-today' : ''}${weekend ? ' is-weekend' : ''}${creationCount > 0 ? ' has-creations' : ''}${creationCount >= 4 ? ' has-rich-creations' : ''}`}
                onClick={(event) => {
                  if (suppressTooltip && event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
                    event.preventDefault();
                    dayHover.pin(col.key, event.currentTarget, event.detail === 0);
                    return;
                  }
                  dayHover.dismiss();
                  if (onOpenCreations && opensDayCreations(event)) {
                    event.preventDefault();
                    onOpenCreations(col.key, false);
                    return;
                  }
                  onHead(col.date);
                }}
                onPointerDown={dayHover.dismiss}
                onKeyDown={(event) => {
                  if (event.ctrlKey || event.metaKey || event.altKey) return;
                  if (event.key === ' ' && suppressTooltip) {
                    event.preventDefault();
                    dayHover.pin(col.key, event.currentTarget, true);
                  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    const button = event.currentTarget;
                    const adjacent = event.key === 'ArrowLeft' ? button.previousElementSibling : button.nextElementSibling;
                    if (adjacent instanceof HTMLButtonElement && adjacent.classList.contains('cal-day-head')) {
                      event.preventDefault();
                      dayHover.dismiss();
                      adjacent.focus();
                    }
                  }
                }}
                onMouseEnter={(event) => dayHover.onDayEnter(col.key, event.currentTarget, event)}
                onMouseLeave={dayHover.onDayLeave}
                title={suppressTooltip ? undefined : !wide ? 'Show this day' : props.periodicEnabled === false ? 'Show this week' : 'Open the day’s page'}
                data-testid="cal-day-head"
                data-date={col.key}
              >
                <span className="cal-weekday">{formatDate(col.date, wide ? 'dddd' : 'ddd')}</span>
                <span className="cal-date">{col.date.getDate()}</span>
                <span className="cal-total">
                  {col.total ? formatMinutes(col.total) : ''}
                  {creationCount > 0 && <span className="cal-day-creations-cue" aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>

        {!wide && !fitHours && <WeekPan grid={grid} count={columns.length} />}
        {props.projectTasks}
        {hasAllDay ? (
          <div ref={allDay} className="cal-allday" data-testid="cal-allday">
            <span className="cal-allday-label">all-day</span>
            <div className="cal-allday-events">{columns.map((col) => (
              <div key={col.key} className="cal-allday-day">
                {col.allDay.map(plan => {
                  const { event } = plan;
                  const label = plan.canTrack ? event.title : plan.task?.task.label ?? event.title;
                  return <button type="button" key={plan.key} className="cal-allday-event" style={{ '--tone': toneOf(event) } as CSSProperties}
                    disabled={!plan.canTrack && !plan.task && !event.writable} onClick={() => openEditor(plan)} title={event.notes ?? event.title}>
                    {plan.task?.task.done && '✓ '}{label}
                  </button>;
                })}
              </div>
            ))}</div>
          </div>
        ) : showAllDayPlaceholder ? (
          <div className="cal-allday-placeholder" style={{ height: allDayReserve }} aria-hidden="true" />
        ) : null}
      </div>

      {dayHours.first > 0 && <Fold edge="early" open={early} from={0} to={dayHours.first} hidden={early ? [] : foldCounts('early')}
        onToggle={() => onFold('early')} onConfigure={onDayHours && ((trigger) => onDayHours('start', hoursTrigger.current ?? trigger))} />}

      <div className="cal-body" ref={body} style={{ minHeight: minBodyHeight }}>
        <div className="cal-hours" aria-hidden="true">
          {hourMarks.filter((minute) => !showNow || Math.abs(y(minute) - y(nowMinute)) > 15).map((minute) => (
            <span key={minute} className={minute % 180 === 0 ? 'cal-hour is-third' : 'cal-hour'} style={{ top: y(minute) }}>
              {calendarHourLabel(minute)}
            </span>
          ))}
          {showNow && <span className="cal-hour is-now" style={{ top: y(nowMinute) }}>{clock(Math.floor(nowMinute))}</span>}
        </div>
        <div className="cal-lines" aria-hidden="true">
          {hourMarks.map((minute) => (
            <span key={minute} className={minute % 180 === 0 ? 'cal-line is-third' : 'cal-line'} style={{ top: y(minute) }} />
          ))}
        </div>
        <div className={`cal-cols${settleTick ? (settleTick % 2 === 0 ? ' is-settling-a' : ' is-settling-b') : ''}`}>
          {columns.map((col, c) => {
            return (
              <div
                key={col.key}
                className={col.key === todayKey ? 'cal-col is-today' : 'cal-col'}
                onPointerDown={(event) => drawStart(event, c)}
                data-testid="cal-col"
                data-date={col.key}
              >
                <TimedPlans items={col.plans} index={c} first={hours.first} last={hours.last} hourHeight={hourHeight}
                  now={props.now} calendars={plans.calendars} highlight={highlight} held={held}
                  drag={drag?.origin === c ? drag : undefined} onDown={itemDown} onEdit={openEditor}
                  onDelete={askDeletePlan} onMenu={openMenu} />
                {drag?.col === c && !col.plans.some((plan) => plan.key === drag.key) && <div className="cal-block is-draft" style={{ top: y(drag.start), height: Math.max(4, y(drag.end) - y(drag.start)), '--lane': 0, '--lanes': 1, '--tone': 'var(--accent)' } as CSSProperties} aria-hidden="true" />}
                {draft?.col === c && (
                  <div className={draft.saving ? 'cal-block is-draft is-saving' : 'cal-block is-draft'} style={{ top: y(draft.start), height: Math.max(4, y(draft.end) - y(draft.start) - 2) }} data-testid="cal-draft">
                    <span className="cal-block-time">
                      {clock(draft.start)}–{clock(draft.end)}
                    </span>
                  </div>
                )}
                {showNow && col.key === todayKey && <div className="cal-now" style={{ top: y(nowMinute) }} aria-hidden="true" data-testid="cal-now" />}
              </div>
            );
          })}
        </div>
        {popover?.kind === 'new' && <GridPopover at={popover}>
          <NewPlan
            eventOnly={props.periodicEnabled === false}
            key={`${popover.col}-${popover.start}-${popover.end}`}
            at={popover}
            date={columns[popover.col]?.date ?? new Date()}
            tasks={columns[popover.col]?.tasks ?? []}
            categories={categories}
            plans={plans}
            calendarFor={calendarFor}
            calendarOnly={props.calendarOnly}
            onCancel={close}
            onManageCalendars={props.onManageCalendars}
            onSave={save}
          />
        </GridPopover>}
        {popover?.kind === 'plan-menu' && (
          <PlanMenu
            focusEnabled={props.focusEnabled}
            at={popover}
            plan={popover.plan}
            today={columns[popover.col]?.key === todayKey}
            running={Boolean(session)}
            onFocus={(item, how) => onFocus(columns[popover.col]?.date ?? new Date(), item, how)}
            onOpenDay={popover.plan.here || (popover.plan.task && props.onOpenLinkedNote) ? () => openLinkedDay(popover.col, popover.plan) : undefined}
            onEdit={() => openEditor(popover.plan)}
            onDelete={() => askRemoveEvent(popover.col, popover.plan)}
            onDeleteTask={() => props.onDeleteTask(popover.plan)}
            onClose={close}
          />
        )}
        {popover?.kind === 'delete-plan' && <GridPopover at={popover}>
          <Confirm
            label="Delete the plan"
            words={
              <>
                Delete <strong>{clock(popover.plan.start)}–{clock(popover.plan.end)}</strong> “{wordsOf(popover.plan).title}”{wordsOf(popover.plan).notes ? `, ${wordsOf(popover.plan).notes?.split('\n')[0]},` : ''} from Calendar?
              </>
            }
            note={popover.plan.event.recurring ? 'Only this occurrence is removed. Tasks and other dates stay unchanged.' : popover.plan.task ? 'The task stays in its note, with its minutes.' : 'It goes from Calendar on every device.'}
            onCancel={close}
            onConfirm={() => {
              const { plan } = popover;
              setPopover(undefined);
              onDeletePlan(plan);
            }}
            testId="plan-delete"
          />
        </GridPopover>}
      </div>

      {dayHours.last < 24 * 60 && <Fold edge="late" open={late} from={dayHours.last} to={24 * 60} hidden={late ? [] : foldCounts('late')}
        onToggle={() => onFold('late')} onConfigure={onDayHours && ((trigger) => onDayHours('end', hoursTrigger.current ?? trigger))} />}
      {dayHover.active && hoveredCreations && (
        <CalendarDayPopover
          anchor={dayHover.active}
          placement="below"
          hydrated={hoveredCreations}
          onMouseEnter={dayHover.onPopoverEnter}
          onMouseLeave={dayHover.onPopoverLeave}
          onClose={dayHover.dismiss}
          onTogglePin={dayHover.togglePin}
          onBrowseNotes={props.onBrowseNotes}
          onOpenNote={onOpenLinkedNote}
          onOpenDay={onOpenDay}
          onOpenCreations={onOpenCreations}
        />
      )}
    </div>
  );
}

/** Trackpad scrolling has a visible button equivalent in a narrow workspace. */
function WeekPan({ grid, count }: { grid: RefObject<HTMLDivElement | null>; count: number }) {
  const [edges, setEdges] = useState({ earlier: false, later: false });
  useEffect(() => {
    const node = grid.current;
    if (!node) return;
    let left = node.scrollLeft;
    const update = () => {
      left = node.scrollLeft;
      const earlier = left > 1;
      const later = left + node.clientWidth < node.scrollWidth - 1;
      setEdges((current) => current.earlier === earlier && current.later === later ? current : { earlier, later });
    };
    const pan = () => { if (node.scrollLeft !== left) update(); };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : undefined;
    observer?.observe(node);
    node.addEventListener('scroll', pan, { passive: true });
    return () => { observer?.disconnect(); node.removeEventListener('scroll', pan); };
  }, [grid]);
  const pan = (step: number) => {
    const node = grid.current;
    if (!node || count <= 0) return;
    const width = (node.scrollWidth - GUTTER) / count;
    scrollGrid(node, { left: (Math.round(node.scrollLeft / width) + step) * width });
  };
  if (!edges.earlier && !edges.later) return null;
  return <div className="cal-week-pan">
    {edges.earlier && <button type="button" className="is-earlier" title="Show earlier days" aria-label="Show earlier days" onClick={() => pan(-1)}><CalendarGlyph name="previous" /></button>}
    {edges.later && <button type="button" className="is-later" title="Show later days" aria-label="Show later days" onClick={() => pan(1)}><CalendarGlyph name="next" /></button>}
  </div>;
}

interface TimedPlansProps {
  items: GridPlan[];
  index: number;
  first: number;
  last: number;
  hourHeight: number;
  now: number;
  calendars: CalendarInfo[];
  highlight?: number;
  held: ReadonlyMap<string, { start: number; end: number }>;
  drag?: Drag;
  onDown: (event: ReactPointerEvent<HTMLDivElement>, plan: GridPlan, col: number) => void;
  onEdit: (plan: GridPlan) => void;
  onDelete: (col: number, plan: GridPlan) => void;
  onMenu: (col: number, plan: GridPlan, x: number, y: number) => void;
}

/** Hovering a date or drawing a draft leaves all existing columns alone. While dragging,
 *  only the source column needs to recompute lanes. */
const TimedPlans = memo(function TimedPlans({
  items, index, first, last, hourHeight, now, calendars, highlight, held, drag, onDown, onEdit, onDelete, onMenu,
}: TimedPlansProps) {
  const taskColor = useTaskColor();
  const y = (minutes: number) => ((minutes - first) / 60) * hourHeight;
  const height = y(last);
  // Place by the visible footprint so two short, adjacent labels both stay reachable.
  const placed = lanes(items.flatMap((plan) => {
    const range = (drag?.key === plan.key && drag.col === index ? drag : held.get(plan.key)) ?? plan;
    const visible = clip(range, { first, last });
    if (!visible) return [];
    const start = Math.min(y(visible.start), height - MIN_EVENT_HEIGHT);
    const end = Math.max(y(visible.end), start + MIN_EVENT_HEIGHT);
    return [{ plan, range, start, end }];
  }));
  return placed.map(({ item, lane, lanes: count }) => {
    const { plan } = item;
    const top = item.start;
    const tall = item.end - top;
    const { start, end } = item.range;
    const fixed = plan.cut || !plan.event.writable;
    const words = wordsOf(plan);
    const notes = words.notes?.split('\n', 1)[0];
    const calendar = calendars.find((one) => one.id === plan.event.calendar)?.title;
    const classes = ['cal-block'];
    if (plan.event.end <= now) classes.push('is-past');
    if (drag?.key === plan.key) classes.push('is-dragging');
    if (held.has(plan.key)) classes.push('is-saving');
    if (tall < 44) classes.push('is-thin');
    if (tall >= 62) classes.push('is-roomy');
    if (plan.task?.task.done) classes.push('is-complete');
    if (fixed) classes.push('is-fixed');
    if (highlight !== undefined && plan.here && plan.task?.task.line === highlight) classes.push('is-lit');
    return (
      <div
        key={plan.key}
        className={classes.join(' ')}
        style={{ top, height: tall - 1, '--lane': lane, '--lanes': count, '--tone': eventColor(plan.event, calendars, taskColor) } as CSSProperties}
        onPointerDown={(event) => onDown(event, plan, index)}
        onDoubleClick={(event) => {
          if (!(event.target as Element).closest('.cal-block-x')) onEdit(plan);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu(index, plan, event.clientX, event.clientY);
        }}
        title={`${words.title} · ${clock(start)}–${clock(end)}${notes ? ` · ${notes}` : ''}${calendar ? ` · ${calendar}` : ''}${plan.event.writable ? '' : ' · read-only'}`}
        data-testid="cal-plan"
        data-start={start}
        data-end={end}
      >
        {!fixed && <span className="cal-edge is-top" data-edge="top" />}
        <span className="cal-block-head">
          <button
            type="button"
            className="cal-block-title"
            aria-description={`${clock(start)}–${clock(end)}${notes ? ` · ${notes}` : ''}${calendar ? ` · ${calendar}` : ''}`}
            onClick={(event) => { if (event.detail === 0) onEdit(plan); }}
          >
            {(plan.task?.task.done) && <span aria-label="Completed" role="img">✓ </span>}
            {words.title || 'untitled'}
          </button>
          <span className="cal-block-time">
            {clock(start)}–{clock(end)}
          </span>
        </span>
        {tall >= 32 && notes && <span className="cal-block-notes">{notes}</span>}
        {tall >= 22 && plan.event.writable && (
          <button type="button" className="cal-block-x" aria-label={plan.task && !plan.canTrack ? 'Delete this task' : 'Delete this event'} title={plan.task && !plan.canTrack ? 'Delete this task' : 'Delete this event from Calendar'} onClick={() => onDelete(index, plan)} data-testid="cal-plan-delete">
            ×
          </button>
        )}
        {!fixed && <span className="cal-edge is-bottom" data-edge="bottom" />}
      </div>
    );
  });
});

/** The folded night above or below the hours: its hours, and a mark in each day for every block it hides. */
function Fold({ edge, open, from, to, hidden, onToggle, onConfigure }: { edge: 'early' | 'late'; open: boolean; from: number; to: number; hidden: { key: string; tone: string }[][]; onToggle: () => void; onConfigure?: (trigger: HTMLElement) => void }) {
  const count = hidden.reduce((sum, blocks) => sum + blocks.length, 0);
  const span = `${calendarHourLabel(from)}–${calendarHourLabel(to)}`;
  const short = `${String(from / 60).padStart(2, '0')}–${String(to / 60).padStart(2, '0')}`;
  return (
    <button
      type="button"
      className={`cal-fold is-${edge}${open ? ' is-open' : ''}`}
      onClick={onToggle}
      onContextMenu={onConfigure && ((event) => { event.preventDefault(); onConfigure(event.currentTarget); })}
      title={open ? `Fold ${span} away` : `Show ${span}${count ? `: ${count} block${count === 1 ? '' : 's'}` : ''}`}
      aria-label={edge === "early" ? "Early hours" : "Late hours"} aria-expanded={open}
      data-testid={`cal-fold-${edge}`}
    >
      <span className="cal-fold-label">
        <span className="cal-fold-chevron" aria-hidden="true" />
        {short}
      </span>
      {hidden.map((blocks, i) => (
        <span key={i} className="cal-fold-day">
          {blocks.slice(0, 4).map((block) => (
            <span key={block.key} className="cal-fold-mark" style={{ '--tone': block.tone } as CSSProperties} />
          ))}
          {blocks.length > 4 && <span className="cal-fold-more">+{blocks.length - 4}</span>}
        </span>
      ))}
    </button>
  );
}

/** Keep the whole form reachable even at the bottom of a scrolled day. Typing a new
 *  task adds category controls, so its final height is only known after layout. */
function GridPopover({ at, children }: { at: { x: number; y: number }; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const position = () => {
      node.style.left = `${Math.max(12, Math.min(at.x, window.innerWidth - node.offsetWidth - 12))}px`;
      node.style.top = `${Math.max(12, Math.min(at.y, window.innerHeight - node.offsetHeight - 12))}px`;
    };
    position();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : undefined;
    observer?.observe(node);
    window.addEventListener('resize', position);
    return () => { observer?.disconnect(); window.removeEventListener('resize', position); };
  }, [at]);
  return <Layer><div className="periodic-layer cal-grid-popover" ref={ref}>{children}</div></Layer>;
}

/** A plan for the time drawn uses an existing or new task and a writable destination. */
function NewPlan({
  eventOnly,
  at,
  date,
  tasks,
  categories,
  plans,
  calendarFor,
  calendarOnly,
  onManageCalendars,
  onCancel,
  onSave,
}: {
  eventOnly: boolean;
  at: { x: number; y: number; start: number; end: number };
  date: Date;
  tasks: DayTaskRef[];
  categories: string[];
  plans: Pick<PlansApi, 'calendars'> & { loading?: boolean };
  calendarFor: (category?: string) => CalendarInfo | undefined;
  calendarOnly: (category: string | undefined, calendar: string) => boolean;
  onCancel: () => void;
  onManageCalendars: (trigger: HTMLElement) => void;
  onSave: (choice: TaskChoice, calendar: string) => void;
}) {
  const [choice, setChoice] = useState<TaskChoice>();
  const [previewCategory, setPreviewCategory] = useState<string | undefined>(() =>
    eventOnly ? undefined : tasks.length === 0 ? (categories[0] ?? 'code') : undefined,
  );
  const [picked, setPicked] = useState<string>();
  useEscape(onCancel);
  const activeCategory = choice?.category ?? previewCategory;
  const writable = plans.calendars.filter((one) => one.writable);
  const calendar = picked ? writable.find((one) => one.id === picked) : calendarFor(activeCategory);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (choice && calendar) onSave(choice, calendar.id);
  };
  return (
    <form className="cal-popover glass" onSubmit={submit} aria-label="New plan" data-testid="block-popover">
      <p className="kicker">
        {formatDate(date, 'ddd D MMM')} · {clock(at.start)}–{clock(at.end)} · {formatMinutes(at.end - at.start)}
      </p>
      {eventOnly ? <input className="pick-new" aria-label="Event name" placeholder="Event name" autoFocus maxLength={300}
        onChange={(event) => {
          const words = event.target.value.trim();
          setChoice(words ? { kind: 'new', words, category: '' } : undefined);
        }} /> : <TaskPicker tasks={tasks} categories={categories} value={choice} onChange={setChoice} onCategoryPreview={setPreviewCategory} onSubmit={() => submit()} autoFocus />}
      <div className="plan-calendar">
        <label htmlFor="new-plan-calendar">Calendar</label>
        <Select
          id="new-plan-calendar"
          aria-label="Calendar"
          compact
          value={calendar?.id ?? ''}
          placeholder={picked ? 'Choose another calendar' : 'Choose calendar'}
          onChange={(next) => setPicked(next)}
          options={writable.map((one) => ({
            value: one.id,
            label: calendarLabel(one),
            dotColor: one.color,
          }))}
          data-testid="plan-calendar"
        />
        <button className="plan-manage" type="button" aria-label="Manage calendars" title="Manage calendars" aria-haspopup="dialog"
          onClick={(event) => onManageCalendars(event.currentTarget)}>…</button>
      </div>
      {calendar && calendarOnly(choice?.category, calendar.id) && <p className="field-hint">Saves in Calendar only.</p>}
      <div className="popover-actions">
        <button type="button" className="quiet-chip" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary-button" disabled={!choice || !calendar} data-testid="block-save">Plan</button>
      </div>
    </form>
  );
}

/** A plan's right-click menu, with focus restricted to tasks from the current day. */
function PlanMenu({
  focusEnabled,
  at,
  plan,
  today,
  running,
  onFocus,
  onOpenDay,
  onEdit,
  onDelete,
  onDeleteTask,
  onClose,
}: {
  focusEnabled?: boolean;
  at: { x: number; y: number };
  plan: GridPlan;
  today: boolean;
  running: boolean;
  onFocus: (item: DayTaskRef, how: FocusHow) => void;
  onOpenDay?: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDeleteTask: () => void;
  onClose: () => void;
}) {
  const item = plan.here ? plan.task : undefined;
  const words = wordsOf(plan);
  const noFocus = !plan.task ? 'An event from Calendar, not one of your tasks.' : !item ? 'Its task is in another day’s note.' : today ? undefined : NO_FOCUS;
  return (
    <FocusMenu
      focusEnabled={focusEnabled}
      at={at}
      label={words.notes?.split('\n')[0] ?? words.title}
      noFocus={noFocus}
      running={running}
      onFocus={(how) => item && onFocus(item, how)}
      onOpenDay={onOpenDay}
      onEdit={plan.task || plan.canTrack || plan.event.writable ? onEdit : undefined}
      editLabel={plan.task ? undefined : 'Edit event…'}
      onDelete={plan.event.writable ? onDelete : undefined}
      deleteLabel="Delete from Calendar…"
      onDeleteTask={!plan.canTrack && plan.task && plan.event.writable ? onDeleteTask : undefined}
      onClose={onClose}
    />
  );
}

/** Asks before something goes: a block from its note, or a plan from Calendar. */
function Confirm({ label, words, note, onCancel, onConfirm, testId }: { label: string; words: ReactNode; note: string; onCancel: () => void; onConfirm: () => void; testId: string }) {
  useEscape(onCancel);
  return (
    <div className="cal-popover glass is-small" role="alertdialog" aria-label={label} data-testid={`${testId}-popover`}>
      <p className="popover-words">{words}</p>
      <p className="popover-note">{note}</p>
      <div className="popover-actions">
        <button type="button" className="quiet-chip" onClick={onCancel} autoFocus>
          Keep
        </button>
        <button type="button" className="primary-button" onClick={onConfirm} data-testid={`${testId}-confirm`}>
          Delete
        </button>
      </div>
    </div>
  );
}
