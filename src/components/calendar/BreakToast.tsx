import { useEffect, useRef, useState } from 'react';
import { openNotificationSettings } from '../../lib/api';
import { formatSeconds, restLeft, type Rest } from '../../lib/timer';
import { useNow } from './useNow';
import type { BreakAlert } from './notifications';
import './breakToast.css';

interface Props {
  alert: BreakAlert;
  rest?: Rest;
  onStartBreak?: (seconds?: number, kind?: 'short' | 'long') => void;
  onSkipBreak?: () => void;
  onStartNext?: () => void;
  onPause?: () => void;
  onDismiss: () => void;
}

/** Calm in-app Pomodoro break & return banner mounted inside `.workspace`. */
export function BreakToast({ alert, rest, onStartBreak, onSkipBreak, onStartNext, onPause, onDismiss }: Props) {
  const pausedRef = useRef(false);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const now = useNow(Boolean(rest && alert.action === 'skip-break'), 500);
  const remaining = rest && alert.action === 'skip-break' ? restLeft(rest, now) : undefined;

  useEffect(() => {
    if (!alert.autoDismissMs) return;
    let remainingMs = alert.autoDismissMs;
    let last = Date.now();
    const tick = setInterval(() => {
      const current = Date.now();
      if (!pausedRef.current) {
        remainingMs -= current - last;
        if (remainingMs <= 0) onDismiss();
      }
      last = current;
    }, 250);
    return () => clearInterval(tick);
  }, [alert.id, alert.autoDismissMs, onDismiss]);

  const handlePrimary = () => {
    if (alert.action === 'start-break') onStartBreak?.(alert.breakSeconds, alert.breakKind);
    else if (alert.action === 'skip-break') onSkipBreak?.();
    else if (alert.action === 'start-next') onStartNext?.();
    else if (alert.action === 'pause') onPause?.();
    onDismiss();
  };

  const handleSecondary = () => {
    if (alert.action === 'start-break') onSkipBreak?.();
    onDismiss();
  };

  return (
    <aside
      className={`break-toast is-${alert.tone}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="break-toast"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
      onFocus={() => {
        pausedRef.current = true;
      }}
      onBlur={() => {
        pausedRef.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDismiss();
      }}
    >
      <div className="break-toast-head">
        <span className="break-toast-mark" aria-hidden="true">
          {alert.tone === 'rest' ? (
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12.2 10.2A4.8 4.8 0 0 1 5.8 3.8a5.2 5.2 0 1 0 6.4 6.4z" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="8.5" r="5.2" />
              <path d="M8 5.5v3l2 1.2M6.2 2h3.6" />
            </svg>
          )}
        </span>
        <div className="break-toast-copy">
          <span className="break-toast-kicker">{alert.kicker}</span>
          <strong className="break-toast-title">{alert.title}</strong>
          <p className="break-toast-body">{alert.body}</p>
          {alert.deliveryError && <div className="break-toast-warning">
            <p role="alert">{settingsFailed ? 'Open System Settings → Notifications → Epizen.' : alert.deliveryError}</p>
            <button type="button" onClick={() => {
              setSettingsFailed(false);
              void openNotificationSettings().catch(() => setSettingsFailed(true));
            }}>Open notification settings</button>
          </div>}
        </div>
        <button type="button" className="break-toast-close" aria-label="Dismiss notification" onClick={onDismiss} data-testid="break-toast-dismiss">
          ×
        </button>
      </div>
      {(alert.action || remaining !== undefined) && (
        <div className="break-toast-actions">
          {remaining !== undefined && <span className="break-toast-countdown">{formatSeconds(remaining)} left</span>}
          {alert.action && alert.actionLabel && (
            <button
              type="button"
              className={alert.action === 'start-break' || alert.action === 'start-next' ? 'break-toast-btn is-primary' : 'break-toast-btn'}
              onClick={handlePrimary}
              data-testid="break-toast-action"
            >
              {alert.actionLabel}
            </button>
          )}
          {alert.secondaryLabel && (
            <button type="button" className="break-toast-btn" onClick={handleSecondary} data-testid="break-toast-secondary">
              {alert.secondaryLabel}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
