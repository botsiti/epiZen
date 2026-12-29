import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isoDate, mediaRelogLabel, validatePastLogDate, type LogMediaActivityInput, type MediaKind } from '../../lib/library';
import { DateField } from '../DateField';

interface Props {
  kind: MediaKind;
  dateLabel: string;
  currentDate?: string;
  today?: Date;
  busy: boolean;
  error?: string;
  onClearError: () => void;
  /** Returns true when the write succeeded so the popover closes and restores focus. */
  onLog: (input: LogMediaActivityInput) => Promise<boolean>;
}

/**
 * Compact anchored popover replacing the multi-button relogging header on MediaPage:
 * 1-click "Today" (offset-aware timestamp) and a civil date picker + "Log date" for past dates.
 */
export function RelogPopover({
  kind,
  dateLabel,
  currentDate,
  today,
  busy,
  error,
  onClearError,
  onLog,
}: Props) {
  const [open, setOpen] = useState(false);
  const [pastDate, setPastDate] = useState('');
  const [localError, setLocalError] = useState<string>();
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const todayBtnRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  const label = mediaRelogLabel(kind, Boolean(currentDate));
  const todayDate = today ?? new Date();
  const todayIso = isoDate(todayDate);
  const shownError = localError ?? error;

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    setLocalError(undefined);
    onClearError();
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useLayoutEffect(() => {
    if (open) todayBtnRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;

    // DateField renders its calendar in a portal. Only this input's calendar
    // counts as part of the popover when testing outside clicks and Escape.
    const calendar = () => {
      const id = anchorRef.current?.querySelector('input[aria-controls]')?.getAttribute('aria-controls');
      return id ? document.getElementById(id) : null;
    };

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || anchorRef.current?.contains(target) || calendar()?.contains(target)) return;
      setOpen(false);
      setLocalError(undefined);
      onClearError();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // If DateField's calendar is open inside the popover, let its own Escape handler close it first.
      if (calendar()) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setLocalError(undefined);
      onClearError();
      requestAnimationFrame(() => triggerRef.current?.focus());
    };

    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClearError]);

  const submitToday = async () => {
    if (busy) return;
    setLocalError(undefined);
    onClearError();
    const ok = await onLog({ at: Date.now() });
    if (ok) {
      setPastDate('');
      close(true);
    }
  };

  const submitPastDate = async () => {
    if (busy) return;
    const checked = validatePastLogDate(pastDate, todayIso);
    if (!checked.value) {
      setLocalError(checked.error);
      return;
    }
    setLocalError(undefined);
    onClearError();
    const ok = await onLog({ date: checked.value });
    if (ok) {
      setPastDate('');
      close(true);
    }
  };

  return (
    <div className="media-relog-anchor" ref={anchorRef}>
      <button
        ref={triggerRef}
        type="button"
        className="nav-chip media-relog-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        disabled={busy}
        data-testid="media-relog-trigger"
        onClick={() => {
          if (open) close(false);
          else {
            setLocalError(undefined);
            onClearError();
            setOpen(true);
          }
        }}
      >
        {label}
      </button>
      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={label}
          className="media-relog-popover"
          data-testid="media-relog-popover"
        >
          <button
            ref={todayBtnRef}
            type="button"
            className="media-relog-today"
            disabled={busy}
            data-testid="media-log-today"
            onClick={() => void submitToday()}
          >
            <span>Today</span>
            <span className="media-relog-today-date">{todayIso}</span>
          </button>
          <div className="media-relog-divider" aria-hidden="true" />
          <div className="media-relog-past">
            <span className="media-relog-past-label">Past date</span>
            <div className="media-relog-past-row">
              <DateField
                label={`Log ${dateLabel.toLowerCase()} date`}
                inputProps={{ 'aria-label': 'Past date' }}
                testId="media-log-past-date"
                value={pastDate}
                today={todayDate}
                onChange={(next) => {
                  setPastDate(next);
                  if (localError) setLocalError(undefined);
                }}
              />
              <button
                type="button"
                className="nav-chip is-action media-relog-submit"
                disabled={busy || !pastDate.trim()}
                data-testid="media-log-past-submit"
                onClick={() => void submitPastDate()}
              >
                Log date
              </button>
            </div>
          </div>
          {shownError && (
            <p className="media-relog-error" role="alert" data-testid="media-log-error">
              {shownError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
