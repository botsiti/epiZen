import { isTauri } from '@tauri-apps/api/core';
import type { TimerApi } from './useTimer';
import { timerNotify, type BreakResponse } from '../../lib/api';
import { isRecentDay, type TimerEvent, type TimerState } from '../../lib/timer';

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
  preview?: boolean;
  deliveryError?: string;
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
      title: isLong ? 'Cycle complete. Time for a long break.' : 'Pomodoro complete. Time to relax.',
      body: `${taskPart}${event.minutes}m logged · ${cyclePart}`,
      action: 'start-break',
      actionLabel: `Relax · ${dur}`,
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
    preview: true,
    body: 'Notifications and your selected break melody will appear here when a round finishes.',
    autoDismissMs: 8_000,
  };
}

export async function deliverSystemNotification(alert: BreakAlert, round?: number): Promise<void> {
  if (isTauri()) {
    await timerNotify(alert.kicker, alert.title, alert.body, round, alert.preview);
  } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(alert.kicker, { body: `${alert.title}\n${alert.body}` });
  }
}

/** The menu bar and Calendar can handle a prompt without clicking the in-app toast. */
export function isCurrentBreakAlert(alert: BreakAlert, state: TimerState) {
  if (alert.preview) return true;
  if (!state.prefs.breakNotifications) return false;
  switch (alert.action) {
    case 'start-break': return !!state.pendingBreak;
    case 'skip-break': return !!state.rest;
    case 'pause': return !!state.session && state.session.pausedAt === undefined;
    default: return !state.session && !state.rest && !state.pendingBreak;
  }
}

/** A banner can stay in Notification Center after its round is handled or its vault is closed. */
export function applyBreakResponse(response: BreakResponse, timer: Pick<TimerApi, 'state' | 'startRest' | 'skipBreakToFocus'>, vault: string | undefined, today: string) {
  const pending = timer.state.pendingBreak;
  if (!timer.state.prefs.breakNotifications || !pending || pending.completedAt !== response.round ||
    pending.task.vault !== vault || !isRecentDay(pending.task.day, today)) return false;
  if (response.action === 'start-break') timer.startRest(pending.seconds, pending.kind);
  else if (response.action === 'skip-break') timer.skipBreakToFocus();
  else return false;
  return true;
}
