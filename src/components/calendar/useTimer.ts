import { createContext, createElement, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  cancel,
  clearTask,
  dismissPendingBreak,
  endRest,
  initialTimer,
  pause,
  readTimer,
  reconcileCycleWithDayBlocks,
  resetCycle,
  restore,
  resume,
  retask,
  rolloverCycleDayForDay,
  moveTimerNote,
  setPrefs,
  setRest,
  settle,
  skipBreakToFocus,
  start,
  startRest,
  stop,
  stopTrimmed,
  tick,
  type BreakKind,
  type PendingBlock,
  type TimerEvent,
  type TimerMode,
  type TimerPrefs,
  type Session,
  type TimerState,
  type TimerTask,
} from '../../lib/timer';
import { reason } from './useNoteWriter';

export interface TimerDeps {
  /** Saves the timer to the app's settings. */
  save: (state: TimerState) => Promise<unknown>;
  /** Writes a finished stretch into its daily note. */
  write: (block: PendingBlock) => Promise<void>;
  chime: (kind: 'focus' | 'rest' | 'long-break', melody?: TimerPrefs['melody']) => void;
  /** Called whenever a Pomodoro round or break completes, for desktop & in-app notifications. */
  onEvent?: (event: TimerEvent, prefs: TimerPrefs, pendingRound?: number) => void;
}

export interface TimerView {
  state: TimerState;
  /** Why a pending block couldn't be written, by its id. */
  failures: ReadonlyMap<string, string>;
  /** Why the timer couldn't save itself, the last time it couldn't. */
  saveError?: string;
}

export interface TimerActions {
  start: (task: TimerTask, mode: TimerMode, minutes: number) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  stopTrimmed: (minutes: number) => void;
  cancel: () => void;
  startRest: (seconds?: number, kind?: BreakKind) => void;
  endRest: () => void;
  dismissPendingBreak: () => void;
  skipBreakToFocus: () => void;
  resetCycle: () => void;
  setRest: (seconds: number, kind?: BreakKind) => void;
  setPrefs: (prefs: Partial<TimerPrefs>) => void;
  /** Tries a block that couldn't be written again, or lets it go. */
  holdWrites: () => Promise<() => void>;
  moveNote: (vault: string, from: string, to: string) => Promise<void>;
  retry: (id: string) => void;
  /** Tries every block that couldn't be written again. */
  retryAll: () => void;
  discard: (id: string) => void;
  /** A task edited in its note: the session on it and the blocks owed to it follow it. */
  retask: (path: string, before: { label: string; category?: string }, after: { label: string; category?: string }) => void;
  /** A task deleted from its note: cancels any active session and drops pending blocks for it. */
  clearTask: (path: string, target: { label: string; category?: string; focusId?: string }) => void;
  /** Applies what time alone changes now, without waiting for the next second's tick. */
  tick: () => void;
}

export interface TimerApi extends TimerView, TimerActions {}

export interface TimerController extends TimerActions {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => TimerView;
  getApi: () => TimerApi;
  /** Reconciles today's Pomodoro cycle counter against today's Markdown logged block count. */
  reconcileDay: (dayIso: string, loggedBlockCount: number) => void;
}

/** True when only `session.heartbeat` changed (30s persistence beat that no UI renders). */
function isHeartbeatOnly(prev: TimerState, next: TimerState): boolean {
  if (
    prev.rest !== next.rest ||
    prev.pendingBreak !== next.pendingBreak ||
    prev.pending !== next.pending ||
    prev.prefs !== next.prefs ||
    prev.lastTask !== next.lastTask ||
    prev.cycleCount !== next.cycleCount ||
    prev.cycleDay !== next.cycleDay
  ) return false;
  const a = prev.session;
  const b = next.session;
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
    a.mode === b.mode &&
    a.task === b.task &&
    a.startedAt === b.startedAt &&
    a.segmentStartedAt === b.segmentStartedAt &&
    a.stretchStartedAt === b.stretchStartedAt &&
    a.pausedAt === b.pausedAt &&
    a.accumulated === b.accumulated &&
    a.planned === b.planned &&
    a.sleepGap === b.sleepGap
  );
}

/**
 * Runs the timer: applies its pure steps (src/lib/timer.ts), saves every new state to the
 * app's settings, and only once a state is saved writes the blocks it owes, so a block is on
 * record before it reaches a note. A block that can't be written stays owed, with the reason,
 * until it is tried again or let go.
 */
class TimerRuntime {
  private state = initialTimer();
  private view: TimerView = { state: this.state, failures: new Map() };
  private listeners = new Set<() => void>();
  private saving: Promise<void> = Promise.resolve();
  private writing = new Map<string, Promise<void>>();
  private holds = 0;
  private persisted?: TimerState;
  private failures = new Map<string, string>();
  private saveError: string | undefined;
  private loaded = false;
  private enabled = true;
  private interval: ReturnType<typeof setInterval> | undefined;
  private deps: TimerDeps;

  constructor(deps: TimerDeps) {
    this.deps = deps;
  }

  setDeps(deps: TimerDeps) {
    this.deps = deps;
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    // Switching to a vault without this plugin pauses the old session, retaining its time.
    if (!enabled && this.loaded && this.state.session && !this.state.session.pausedAt) this.set(pause(this.state, Date.now()));
    this.syncClock();
    if (enabled && this.loaded) this.flush(this.state);
  }

  dispose() {
    if (this.interval !== undefined) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  private syncClock() {
    const running = this.enabled && Boolean(this.state.session ?? this.state.rest);
    if (running && this.interval === undefined) {
      this.interval = setInterval(() => this.tick(), 1000);
    } else if (!running && this.interval !== undefined) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): TimerView => this.view;

  liveView = (): TimerView => ({ state: this.state, failures: new Map(this.failures), saveError: this.saveError });

  private emit() {
    this.view = { state: this.state, failures: new Map(this.failures), saveError: this.saveError };
    for (const listener of this.listeners) listener();
  }

  /** Takes the timer from the settings once: a session that was running is paused at its last heartbeat. */
  load(stored: unknown, timeZone?: string) {
    if (this.loaded) return;
    this.loaded = true;
    this.state = restore(readTimer(stored), Date.now(), timeZone);
    this.syncClock();
    this.emit();
    // Saved even when nothing changed: the save writes the blocks owed from before the app closed.
    this.save(this.state);
  }

  /** Resets carried-over previous-day cycle state when the civil day advances while the app stays open. */
  syncDay(dayIso: string) {
    if (!this.loaded || !this.enabled) return;
    this.set(rolloverCycleDayForDay(this.state, dayIso, Date.now()));
  }

  /** Caps today's cycle count against today's Markdown blocks + pending blocks so deleted sessions never linger. */
  reconcileDay(dayIso: string, loggedBlockCount: number) {
    if (!this.loaded || !this.enabled) return;
    this.set(reconcileCycleWithDayBlocks(this.state, dayIso, loggedBlockCount));
  }

  apply(change: (state: TimerState, now: number) => TimerState) {
    if (this.loaded && this.enabled) this.set(change(this.state, Date.now()));
  }

  tick() {
    if (!this.loaded || !this.enabled) return;
    const { state, chime, event } = tick(this.state, Date.now(), () => crypto.randomUUID());
    if (chime) {
      const cue = chime === 'focus' && event?.kind === 'focus' && event.breakKind === 'long' ? 'long-break' : chime;
      this.deps.chime(cue, state.prefs.melody);
    }
    this.set(state);
    if (event) this.deps.onEvent?.(event, state.prefs, state.pendingBreak?.completedAt);
  }

  private set(next: TimerState) {
    if (next === this.state) return;
    const heartbeatOnly = isHeartbeatOnly(this.state, next);
    this.state = next;
    this.syncClock();
    // 30-second heartbeats persist crash/sleep-gap recovery state without re-rendering any React tree.
    if (!heartbeatOnly) this.emit();
    this.save(next);
  }

  private save(state: TimerState) {
    this.saving = this.saving
      .then(() => this.deps.save(state))
      .then(
        () => {
          if (this.saveError) {
            this.saveError = undefined;
            this.emit();
          }
          this.persisted = state;
          this.flush(state);
        },
        (err: unknown) => {
          this.saveError = reason(err);
          this.emit();
        },
      );
  }

  /** Let an in-flight time entry finish before moving files, while the clock keeps running. */
  async holdWrites() {
    this.holds++;
    await Promise.all(this.writing.values());
    return () => {
      this.holds--;
      if (this.persisted) this.flush(this.persisted);
    };
  }

  async moveNote(vault: string, from: string, to: string) {
    const next = moveTimerNote(this.state, vault, from, to);
    if (next === this.state) return;
    for (const block of this.state.pending) if (block.task.vault === vault && block.task.path === from) this.failures.delete(block.id);
    this.set(next);
    await this.saving;
    if (this.saveError) throw new Error(this.saveError);
  }

  private flush(saved: TimerState) {
    if (!this.enabled || this.holds || this.saveError) return;
    for (const block of saved.pending) {
      if (this.writing.has(block.id) || this.failures.has(block.id)) continue;
      if (!this.state.pending.some((pending) => pending.id === block.id && pending.task.path === block.task.path)) continue;
      const work = this.deps.write(block).then(
        () => {
          this.writing.delete(block.id);
          this.apply((state) => settle(state, block.id));
        },
        (err: unknown) => {
          this.writing.delete(block.id);
          this.failures.set(block.id, reason(err));
          this.emit();
        },
      );
      this.writing.set(block.id, work);
    }
  }

  retry(id: string) {
    if (!this.failures.delete(id)) return;
    this.emit();
    this.flush(this.state);
  }

  retryAll() {
    if (!this.failures.size) return;
    this.failures.clear();
    this.emit();
    this.flush(this.state);
  }

  discard(id: string) {
    this.failures.delete(id);
    this.emit();
    this.apply((state) => settle(state, id));
  }

  clearTask(path: string, target: { label: string; category?: string; focusId?: string }) {
    const next = clearTask(this.state, path, target);
    if (next === this.state) return;
    const kept = new Set(next.pending.map((block) => block.id));
    for (const id of [...this.failures.keys()]) {
      if (!kept.has(id)) this.failures.delete(id);
    }
    this.set(next);
  }
}

/**
 * Creates a stable TimerController without subscribing the caller to timer state updates.
 * Pass it to `<TimerProvider>` so only leaf timer UIs re-render on timer transitions.
 */
export function useTimerController(
  deps: TimerDeps,
  stored: unknown,
  ready: boolean,
  enabled = true,
  todayIso?: string,
  timeZone?: string,
): TimerController {
  const [runtime] = useState(() => new TimerRuntime(deps));
  useLayoutEffect(() => runtime.setDeps(deps), [runtime, deps]);
  useEffect(() => runtime.setEnabled(enabled), [runtime, enabled]);
  useEffect(() => {
    if (ready && enabled) runtime.load(stored, timeZone);
  }, [runtime, ready, stored, enabled, timeZone]);
  useEffect(() => {
    if (ready && enabled && todayIso) runtime.syncDay(todayIso);
  }, [runtime, ready, enabled, todayIso]);
  useEffect(() => () => runtime.dispose(), [runtime]);

  return useMemo((): TimerController => {
    const actions: TimerActions = {
      holdWrites: () => runtime.holdWrites(),
      moveNote: (vault, from, to) => runtime.moveNote(vault, from, to),
      start: (task, mode, minutes) => runtime.apply((state, now) => start(state, now, { id: crypto.randomUUID(), task, mode, minutes })),
      pause: () => runtime.apply(pause),
      resume: () => runtime.apply(resume),
      stop: () => runtime.apply(stop),
      stopTrimmed: (minutes) => runtime.apply((state, now) => stopTrimmed(state, now, minutes)),
      cancel: () => runtime.apply((state) => cancel(state)),
      startRest: (seconds, kind) => runtime.apply((state, now) => startRest(state, now, seconds, kind)),
      endRest: () => runtime.apply(endRest),
      dismissPendingBreak: () => runtime.apply(dismissPendingBreak),
      skipBreakToFocus: () => runtime.apply((state, now) => skipBreakToFocus(state, now, crypto.randomUUID())),
      resetCycle: () => runtime.apply(resetCycle),
      setRest: (seconds, kind) => runtime.apply((state) => setRest(state, seconds, kind)),
      setPrefs: (prefs) => runtime.apply((state) => setPrefs(state, prefs)),
      retry: (id) => runtime.retry(id),
      retryAll: () => runtime.retryAll(),
      discard: (id) => runtime.discard(id),
      retask: (path, before, after) => runtime.apply((state) => retask(state, path, before, after)),
      clearTask: (path, target) => runtime.clearTask(path, target),
      tick: () => runtime.tick(),
    };
    return {
      ...actions,
      subscribe: runtime.subscribe,
      snapshot: runtime.snapshot,
      getApi: (): TimerApi => ({ ...runtime.liveView(), ...actions }),
      reconcileDay: (dayIso, loggedBlockCount) => runtime.reconcileDay(dayIso, loggedBlockCount),
    };
  }, [runtime]);
}

const TimerContext = createContext<TimerController | undefined>(undefined);

export function TimerProvider({ controller, children }: { controller: TimerController; children: ReactNode }) {
  return createElement(TimerContext.Provider, { value: controller }, children);
}

/** Subscribes a leaf component to timer UI state updates (never fires on 30-second heartbeats). */
export function useTimerStore(explicit?: TimerController): TimerApi {
  const fromContext = useContext(TimerContext);
  const controller = explicit ?? fromContext;
  if (!controller) throw new Error('useTimerStore must be used inside TimerProvider');
  const view = useSyncExternalStore(controller.subscribe, controller.snapshot);
  return useMemo((): TimerApi => ({ ...controller, ...view }), [controller, view]);
}

/** Subscribes strictly to the active focus session for a vault (ignores rest, pending writes, prefs, and 30s heartbeats). */
export function useTimerFocusSession(controller: TimerController, vault: string | undefined, enabled: boolean): Session | undefined {
  return useSyncExternalStore(
    controller.subscribe,
    () => {
      if (!enabled || !vault) return undefined;
      const session = controller.snapshot().state.session;
      return session?.task.vault === vault ? session : undefined;
    },
  );
}

/**
 * The focus timer for the whole app. `stored` is the timer as the settings held it at startup,
 * read once `ready`.
 */
export function useTimer(deps: TimerDeps, stored: unknown, ready: boolean, enabled = true): TimerApi {
  const controller = useTimerController(deps, stored, ready, enabled);
  return useTimerStore(controller);
}
