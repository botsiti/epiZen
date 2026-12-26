import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';

export const HOVER_OPEN_DELAY_MS = 210;
export const HOVER_SCRUB_DELAY_MS = 60;
export const HOVER_CLOSE_GRACE_MS = 220;

function isHoverNotePopoverOpen(): boolean {
  return document.querySelector('[data-hover-popover-depth]') !== null;
}

/**
 * Recognizes the owner-confirmed Day Creations gestures on calendar days:
 * `⌘⇧Click` (`metaKey && shiftKey`) or `⌥Click` (`altKey && !metaKey`).
 * Plain `Click` and `⌘+Click` (without `⇧`) remain reserved for Daily Notes.
 */
export function opensDayCreations(event: { metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return (event.metaKey && event.shiftKey) || (event.altKey && !event.metaKey);
}

export interface CalendarHoverAnchor {
  readonly dateIso: string;
  readonly anchorRect: DOMRect;
  readonly containerRect?: DOMRect;
}

interface UseCalendarDayHoverOptions {
  readonly hasContent: (dateIso: string) => boolean;
  readonly containerRef?: RefObject<HTMLElement | null>;
}

/**
 * Manages the hover intent lifecycle for calendar day cells and headers:
 * - 210ms initial hover delay
 * - 60ms scrub delay when gliding across adjacent days while already open
 * - 220ms bridge grace period when moving from day cell into the floating popover
 * - Zero hover card on empty days; immediate cancellation on pointerdown / click / Escape
 */
export function useCalendarDayHover({ hasContent, containerRef }: UseCalendarDayHoverOptions) {
  const [active, setActive] = useState<CalendarHoverAnchor | undefined>(undefined);
  const activeRef = useRef<CalendarHoverAnchor | undefined>(undefined);
  const openTimerRef = useRef<number | undefined>(undefined);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const deferredCloseRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== undefined) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = undefined;
    }
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    deferredCloseRef.current = false;
    activeRef.current = undefined;
    setActive(undefined);
  }, [clearTimers]);

  const scheduleClose = useCallback(() => {
    if (closeTimerRef.current !== undefined) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      if (isHoverNotePopoverOpen()) {
        deferredCloseRef.current = true;
        return;
      }
      deferredCloseRef.current = false;
      activeRef.current = undefined;
      setActive(undefined);
    }, HOVER_CLOSE_GRACE_MS);
  }, []);

  const onDayEnter = useCallback(
    (dateIso: string, target: HTMLElement) => {
      clearTimers();
      if (!hasContent(dateIso)) {
        if (activeRef.current) {
          activeRef.current = undefined;
          setActive(undefined);
        }
        return;
      }
      if (activeRef.current?.dateIso === dateIso) return;

      const anchorRect = target.getBoundingClientRect();
      const containerRect = containerRef?.current?.getBoundingClientRect();
      const delay = activeRef.current ? HOVER_SCRUB_DELAY_MS : HOVER_OPEN_DELAY_MS;

      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = undefined;
        const next: CalendarHoverAnchor = {
          dateIso,
          anchorRect,
          ...(containerRect ? { containerRect } : {}),
        };
        activeRef.current = next;
        setActive(next);
      }, delay);
    },
    [clearTimers, containerRef, hasContent],
  );

  const onDayLeave = useCallback(() => {
    if (openTimerRef.current !== undefined) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = undefined;
    }
    if (activeRef.current) {
      scheduleClose();
    }
  }, [scheduleClose]);

  const onPopoverEnter = useCallback(() => {
    deferredCloseRef.current = false;
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
    }
  }, []);

  const onPopoverLeave = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    if (!activeRef.current) return;
    const related = event?.relatedTarget;
    if (related instanceof Element && related.closest('[data-hover-popover-depth]')) {
      deferredCloseRef.current = true;
      return;
    }
    if (isHoverNotePopoverOpen()) {
      deferredCloseRef.current = true;
      return;
    }
    scheduleClose();
  }, [scheduleClose]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || isHoverNotePopoverOpen()) return;
      event.preventDefault();
      dismiss();
    };
    const onMouseMove = (event: MouseEvent) => {
      if (!deferredCloseRef.current || isHoverNotePopoverOpen()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-testid="calendar-day-popover"], [data-hover-popover-depth]')) return;
      if (target && containerRef?.current?.contains(target)) return;
      deferredCloseRef.current = false;
      scheduleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove, true);
    };
  }, [active, containerRef, dismiss, scheduleClose]);

  useEffect(() => clearTimers, [clearTimers]);

  return {
    active,
    onDayEnter,
    onDayLeave,
    onPopoverEnter,
    onPopoverLeave,
    dismiss,
  };
}
