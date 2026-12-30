import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';

export const HOVER_OPEN_DELAY_MS = 210;
export const HOVER_SCRUB_DELAY_MS = 60;
export const HOVER_CLOSE_GRACE_MS = 220;
const CROSSING_PAUSE_MS = 185;

function isHoverNotePopoverOpen(): boolean {
  return document.querySelector('[data-hover-popover-depth]') !== null;
}

export function opensDayCreations(event: { metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return (event.metaKey && event.shiftKey) || (event.altKey && !event.metaKey);
}

export interface CalendarHoverAnchor {
  readonly dateIso: string;
  readonly anchorRect: DOMRect;
  readonly containerRect?: DOMRect;
  readonly pinned?: boolean;
  readonly focusPreview?: boolean;
}

interface UseCalendarDayHoverOptions {
  readonly hasContent: (dateIso: string) => boolean;
  readonly containerRef?: RefObject<HTMLElement | null>;
}

type Pointer = Pick<ReactMouseEvent, 'clientX' | 'clientY' | 'shiftKey' | 'metaKey' | 'altKey' | 'ctrlKey'>;
const previewSelector = '[data-testid="calendar-day-popover"]';
const childSelector = '[data-hover-popover-depth]';

/** Moving right from a calendar cell can cross six other dates (including empty ones).
 * Leave the original preview up while traversing this corridor. A pause chooses the new date. */
function crossingToPreview(anchor: CalendarHoverAnchor, pointer: Pointer): boolean {
  if (!anchor.containerRect || pointer.clientX < anchor.anchorRect.right - 2) return false;
  const rect = document.querySelector<HTMLElement>(previewSelector)?.getBoundingClientRect();
  if (!rect?.width || !anchor.anchorRect.width || rect.left < anchor.anchorRect.right) return false;
  const origin = anchor.anchorRect;
  const distance = Math.max(1, rect.left - origin.right);
  const fraction = Math.min(1, Math.max(0, (pointer.clientX - origin.right) / distance));
  const top = origin.top + (rect.top - origin.top) * fraction;
  const bottom = origin.bottom + (rect.bottom - origin.bottom) * fraction;
  return pointer.clientY >= top - 8 && pointer.clientY <= bottom + 8;
}

export function useCalendarDayHover({ hasContent, containerRef }: UseCalendarDayHoverOptions) {
  const [active, setActive] = useState<CalendarHoverAnchor>();
  const current = useRef<CalendarHoverAnchor>(undefined);
  const trigger = useRef<HTMLElement>(undefined);
  const timer = useRef<number>(undefined);
  const pending = useRef<{ dateIso: string; target: HTMLElement }>(undefined);
  const crossing = useRef<(() => void) | undefined>(undefined);
  const deferredClose = useRef(false);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    pending.current = undefined;
    crossing.current = undefined;
    deferredClose.current = false;
  }, []);

  const update = useCallback((anchor?: CalendarHoverAnchor) => {
    cancel();
    current.current = anchor;
    if (!anchor) trigger.current = undefined;
    setActive(anchor);
  }, [cancel]);

  const dismiss = useCallback(() => update(), [update]);

  const togglePin = useCallback(() => {
    const anchor = current.current;
    if (anchor) update({ ...anchor, pinned: !anchor.pinned, focusPreview: false });
  }, [update]);

  const show = useCallback((dateIso: string, target: HTMLElement, pinned = false, focusPreview = false) => {
    if (!target.isConnected || !hasContent(dateIso)) {
      dismiss();
      return;
    }
    trigger.current = target;
    update({
      dateIso,
      pinned,
      focusPreview,
      anchorRect: target.getBoundingClientRect(),
      containerRect: containerRef?.current?.getBoundingClientRect(),
    });
  }, [containerRef, dismiss, hasContent, update]);

  const pin = useCallback((dateIso: string, target: HTMLElement, focusPreview = false) => {
    show(dateIso, target, true, focusPreview);
  }, [show]);

  const scheduleClose = useCallback(() => {
    cancel();
    if (!current.current || current.current.pinned) return;
    timer.current = window.setTimeout(() => {
      if (isHoverNotePopoverOpen()) deferredClose.current = true;
      else dismiss();
    }, HOVER_CLOSE_GRACE_MS);
  }, [cancel, dismiss]);

  const onDayEnter = useCallback((dateIso: string, target: HTMLElement, pointer?: Pointer) => {
    cancel();
    const previous = current.current;
    if (previous?.pinned) return;
    if (!previous && document.querySelector('.calendar-day-popover[data-pinned="true"]')) return;
    if (pointer?.shiftKey && !pointer.metaKey && !pointer.ctrlKey && !pointer.altKey) {
      if (previous) update({ ...previous, pinned: true });
      else pin(dateIso, target);
      return;
    }
    if (previous?.dateIso === dateIso) return;

    const open = () => show(dateIso, target);
    if (pointer && previous && crossingToPreview(previous, pointer)) {
      crossing.current = open;
      timer.current = window.setTimeout(open, CROSSING_PAUSE_MS);
    } else if (hasContent(dateIso)) {
      pending.current = { dateIso, target };
      timer.current = window.setTimeout(open, previous ? HOVER_SCRUB_DELAY_MS : HOVER_OPEN_DELAY_MS);
    } else if (previous) {
      dismiss();
    }
  }, [cancel, dismiss, hasContent, pin, show, update]);

  const onPopoverLeave = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    if (!current.current || current.current.pinned) return;
    const related = event?.relatedTarget;
    if ((related instanceof Element && related.closest(childSelector)) || isHoverNotePopoverOpen()) {
      deferredClose.current = true;
      return;
    }
    scheduleClose();
  }, [scheduleClose]);

  // Shift may be pressed in the short interval between entering a date and
  // the first preview appearing. Do not require another mouse movement.
  useEffect(() => {
    const onPendingKey = (event: KeyboardEvent) => {
      const next = pending.current;
      if (!next || event.defaultPrevented) return;
      if (event.key === 'Escape') cancel();
      if (event.key === 'Shift' && !event.metaKey && !event.altKey && !event.ctrlKey) {
        pin(next.dateIso, next.target);
      }
    };
    window.addEventListener('keydown', onPendingKey);
    return () => window.removeEventListener('keydown', onPendingKey);
  }, [cancel, pin]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isHoverNotePopoverOpen()) return;
      if (event.key === 'Shift' && !active.pinned && !event.metaKey && !event.altKey && !event.ctrlKey
        && trigger.current?.matches(':hover')) {
        togglePin();
      }
      if (event.key === 'Escape') {
        // A pinned preview may leave focus in the search field. Dismiss the
        // top surface first, without clearing the search underneath it.
        event.preventDefault();
        event.stopPropagation();
        if (document.activeElement?.closest(previewSelector)) trigger.current?.focus({ preventScroll: true });
        dismiss();
      }
    };
    const onOutside = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && (target.closest(previewSelector) || target.closest(childSelector))) return;
      dismiss();
    };
    const onMouseMove = (event: MouseEvent) => {
      if (crossing.current) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(crossing.current, CROSSING_PAUSE_MS);
      }
      if (!deferredClose.current || isHoverNotePopoverOpen()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(previewSelector) || (target && containerRef?.current?.contains(target))) return;
      scheduleClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [active, containerRef, dismiss, scheduleClose, togglePin]);

  useEffect(() => cancel, [cancel]);

  return {
    active,
    pin,
    togglePin,
    onDayEnter,
    onDayLeave: scheduleClose,
    onPopoverEnter: cancel,
    onPopoverLeave,
    dismiss,
  };
}
