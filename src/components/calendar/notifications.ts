import { timerNotify } from '../../lib/api';
import type { TimerEvent } from '../../lib/timer';

export interface BreakAlert {
  id: number;
  tone: 'rest' | 'focus';
  kicker: string;
  title: string;
  body: string;
  action?: 'start-break' | 'skip-break' | 'start-next' | 'pause';
  actionLabel?: string;
  secondaryLabel?: string;
  breakKind?: 'short' | 'long';
  breakSeconds?: number;
  autoDismissMs?: number;
}

const minutesText = (seconds: number) => {
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} min`;
};

/** Shapes a timer completion event into copy shared by native macOS banners and the in-app toast. */
export function buildBreakAlert(event: TimerEvent, id: number): BreakAlert {
  if (event.kind === 'focus') {
    const isLong = event.breakKind === 'long';
    const dur = minutesText(event.breakSeconds);
    const taskPart = event.task.label ? `“${event.task.label}” · ` : '';
    const cyclePart = `${event.cycleCompleted} of ${event.cycleTarget} in cycle`;
    if (event.autoStarted) {
      return {
        id,
        tone: 'rest',
        kicker: isLong ? `Long break · ${dur}` : `Short break · ${dur}`,
        title: isLong ? 'Cycle complete. Time for a long break.' : 'You finished a Pomodoro. Time to relax.',
        body: `${taskPart}${event.minutes}m logged · ${cyclePart}`,
        action: 'skip-break',
        actionLabel: 'Skip break',
        breakKind: event.breakKind,
        breakSeconds: event.breakSeconds,
        autoDismissMs: 12_000,
      };
    }
    return {
      id,
      tone: 'rest',
      kicker: isLong ? `Long break ready · ${dur}` : `Short break ready · ${dur}`,
      title: isLong ? 'Cycle complete. Time for a long break.' : 'You’ve got a Pomo. Time to relax.',
      body: `${taskPart}${event.minutes}m logged · ${cyclePart}`,
      action: 'start-break',
      actionLabel: isLong ? `Relax · ${dur}` : `Relax · ${dur}`,
      secondaryLabel: 'Skip',
      breakKind: event.breakKind,
      breakSeconds: event.breakSeconds,
    };
  }

  const label = event.task?.label;
  if (event.autoStartedFocus) {
    return {
      id,
      tone: 'focus',
      kicker: `Pomodoro · ${event.nextMinutes} min`,
      title: 'Break complete. Next round started.',
      body: label ? `Focusing on “${label}”` : 'Back to focus.',
      action: 'pause',
      actionLabel: 'Pause',
      autoDismissMs: 10_000,
    };
  }
  return {
    id,
    tone: 'focus',
    kicker: 'Break complete',
    title: 'Ready for your next Pomodoro?',
    body: label ? `Continue “${label}” for ${event.nextMinutes} min.` : `Start a ${event.nextMinutes} min focus round whenever you’re ready.`,
    ...(event.task ? { action: 'start-next' as const, actionLabel: `Start ${event.nextMinutes}m round`, secondaryLabel: 'Dismiss' } : {}),
    autoDismissMs: event.task ? undefined : 10_000,
  };
}

export function testBreakAlert(id: number, shortBreakSeconds: number): BreakAlert {
  const dur = minutesText(shortBreakSeconds);
  return {
    id,
    tone: 'rest',
    kicker: `Short break · ${dur}`,
    title: 'You finished a Pomodoro. Time to relax.',
    body: 'Notifications and your selected break melody will appear here when a round finishes.',
    autoDismissMs: 8_000,
  };
}

/** Fires a native macOS notification (or Web Notification outside Tauri); never throws. */
export async function deliverSystemNotification(alert: Pick<BreakAlert, 'title' | 'body' | 'kicker'>): Promise<void> {
  try {
    await timerNotify('Epizen', alert.title, alert.kicker);
    return;
  } catch {
    // Non-Tauri web preview or test environment: fall back to browser Notification when granted.
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(alert.title, { body: alert.body });
    } catch {
      // Ignore browser notification failure.
    }
  }
}
