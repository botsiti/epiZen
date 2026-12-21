import { describe, expect, it } from 'vitest';
import {
  blockBetween,
  cancel,
  clearTask,
  cycleCountAt,
  cycleCountForDay,
  dayKey,
  dayOfKey,
  dismissPendingBreak,
  formatSeconds,
  heartbeat,
  initialTimer,
  pause,
  readTimer,
  reconcileCycleWithDayBlocks,
  resetCycle,
  restLeft,
  restore,
  resume,
  retask,
  rolloverCycleDayForDay,
  setPrefs,
  setRest,
  settle,
  shownSeconds,
  skipBreakToFocus,
  start,
  startRest,
  stop,
  stopTrimmed,
  tick,
  type TimerState,
  type TimerTask,
} from './timer';

// Local times on 27 October 2026, so the tests read the same in any time zone.
const at = (h: number, m: number, s = 0, day = 27) => new Date(2026, 9, day, h, m, s).getTime();
const TASK: TimerTask = { path: 'Calendar/27.10.2026.md', day: '2026-10-27', line: 7, label: 'project skills', category: 'code' };
const begin = (mode: 'pomodoro' | 'stopwatch', when = at(10, 0), minutes?: number) => start(initialTimer(), when, { id: 's1', task: TASK, mode, minutes });
const blocks = (state: TimerState) => state.pending.map((p) => [p.day, p.start, p.end]);
const min = (h: number, m: number) => h * 60 + m;

describe('the timer', () => {
  it('starts a pomodoro of the chosen length on a task, and counts down', () => {
    const state = begin('pomodoro', at(10, 0), 42);
    expect(state.session).toMatchObject({ mode: 'pomodoro', planned: 42 * 60, task: TASK });
    expect(state.prefs).toMatchObject({ mode: 'pomodoro', minutes: 42 });
    expect(shownSeconds(state.session!, at(10, 1, 30))).toBe(42 * 60 - 90);
    expect(formatSeconds(shownSeconds(state.session!, at(10, 1, 30)))).toBe('40:30');
  });

  it('keeps a custom round between 1 and 240 minutes', () => {
    expect(begin('pomodoro', at(10, 0), 500).session?.planned).toBe(240 * 60);
    expect(begin('pomodoro', at(10, 0), 0).session?.planned).toBe(60);
  });

  it('runs the stopwatch up from zero, and stop writes the stretch as one block', () => {
    const running = begin('stopwatch');
    expect(shownSeconds(running.session!, at(10, 25, 10))).toBe(25 * 60 + 10);
    const stopped = stop(running, at(10, 25, 10));
    expect(stopped.session).toBeUndefined();
    expect(stopped.pending).toEqual([{ id: 's1@2026-10-27T600-625', task: TASK, day: '2026-10-27', start: min(10, 0), end: min(10, 25) }]);
  });

  it('pauses: the time stops counting', () => {
    const paused = pause(begin('stopwatch'), at(10, 10));
    expect(shownSeconds(paused.session!, at(10, 50))).toBe(600);
    expect(paused.pending).toEqual([]);
  });

  it('resuming within a minute continues the same block without counting paused seconds', () => {
    const resumed = resume(pause(begin('stopwatch'), at(10, 10)), at(10, 10, 45));
    expect(resumed.pending).toEqual([]);
    expect(resumed.session?.stretchStartedAt).toBe(at(10, 0));
    // Active time: 10m + 19m15s = 29m15s -> 29 active minutes (excludes 45s micro-pause).
    expect(blocks(stop(resumed, at(10, 30)))).toEqual([['2026-10-27', min(10, 0), min(10, 29)]]);
  });

  it('resuming after a longer pause writes the stretch up to the pause, and starts a new one', () => {
    const resumed = resume(pause(begin('stopwatch'), at(10, 10)), at(10, 20));
    expect(blocks(resumed)).toEqual([['2026-10-27', min(10, 0), min(10, 10)]]);
    expect(resumed.session?.stretchStartedAt).toBe(at(10, 20));
    expect(shownSeconds(resumed.session!, at(10, 25))).toBe(15 * 60);
    expect(blocks(stop(resumed, at(10, 40)))).toEqual([
      ['2026-10-27', min(10, 0), min(10, 10)],
      ['2026-10-27', min(10, 20), min(10, 40)],
    ]);
  });

  it('completes a pomodoro: writes the block without shadow history, waits for break confirmation by default, and supports auto-start break when enabled', () => {
    const running = heartbeat(begin('pomodoro', at(10, 0), 25), at(10, 24, 30));
    const almost = tick(running, at(10, 24, 59));
    expect(almost.chime).toBeUndefined();
    expect(almost.state.session?.id).toBe('s1');
    expect(almost.state.pending).toEqual([]);
    // By default autoStartBreak is off: presents pendingBreak instead of auto-starting rest.
    const done = tick(almost.state, at(10, 25));
    expect(done.chime).toBe('focus');
    expect(done.event).toMatchObject({ kind: 'focus', breakKind: 'short', breakSeconds: 300, autoStarted: false, cycleCompleted: 1, cycleTarget: 4 });
    expect(done.state.session).toBeUndefined();
    expect(done.state.rest).toBeUndefined();
    expect(done.state.pendingBreak).toMatchObject({ kind: 'short', seconds: 300, minutes: 25, cycleCompleted: 1, cycleTarget: 4 });
    expect(done.state.cycleCount).toBe(1);
    expect('history' in done.state).toBe(false);
    expect(blocks(done.state)).toEqual([['2026-10-27', min(10, 0), min(10, 25)]]);

    // Clicking Relax starts the earned rest; clicking Skip starts the next round immediately.
    const relaxed = startRest(done.state, at(10, 25));
    expect(relaxed.rest).toEqual({ startedAt: at(10, 25), seconds: 300, kind: 'short' });
    expect(restLeft(relaxed.rest!, at(10, 26))).toBe(240);
    const rested = tick(relaxed, at(10, 30));
    expect(rested.chime).toBe('rest');
    expect(rested.event).toMatchObject({ kind: 'rest', breakKind: 'short', autoStartedFocus: false });
    expect(rested.state.rest).toBeUndefined();
    expect(rested.state.session).toBeUndefined();

    const skipped = skipBreakToFocus(done.state, at(10, 25, 10), 's-next');
    expect(skipped.pendingBreak).toBeUndefined();
    expect(skipped.session).toMatchObject({ id: 's-next', mode: 'pomodoro', planned: 25 * 60, task: TASK });
  });

  it('triggers a long break after the configured number of Pomodoros and resets the cycle', () => {
    let state = setPrefs(initialTimer(), { minutes: 20, rest: 5 * 60, longBreak: 20 * 60, longBreakInterval: 3, autoStartBreak: true });
    for (let round = 1; round <= 3; round += 1) {
      const startAt = at(9 + round, 0);
      state = start(state, startAt, { id: `r${round}`, task: TASK, mode: 'pomodoro', minutes: 20 });
      state = heartbeat(state, startAt + 19 * 60_000 + 30_000);
      const finished = tick(state, startAt + 20 * 60_000);
      state = finished.state;
      if (round < 3) {
        expect(finished.event).toMatchObject({ kind: 'focus', breakKind: 'short', breakSeconds: 300, cycleCompleted: round, cycleTarget: 3 });
        expect(state.rest).toEqual({ startedAt: startAt + 20 * 60_000, seconds: 300, kind: 'short' });
        expect(state.cycleCount).toBe(round);
      } else {
        expect(finished.event).toMatchObject({ kind: 'focus', breakKind: 'long', breakSeconds: 1200, cycleCompleted: 3, cycleTarget: 3 });
        expect(state.rest).toEqual({ startedAt: startAt + 20 * 60_000, seconds: 1200, kind: 'long' });
        expect(state.cycleCount).toBe(0);
      }
    }
    expect(state.pending).toHaveLength(3);
    // Legacy settings.json timer.history entries are safely ignored on reload.
    const reloaded = readTimer({ ...state, history: [{ id: 'ghost', day: '2026-10-27', start: 840, end: 1140, minutes: 300, completedAt: 1, taskLabel: 'Forgotten 5h' }] });
    expect('history' in reloaded).toBe(false);
  });

  it('offers a pending break when autoStartBreak is off, and auto-starts next Pomodoro when autoStartPomodoro is on', () => {
    let state = setPrefs(initialTimer(), { minutes: 20, rest: 300, longBreak: 1200, longBreakInterval: 2, autoStartBreak: false, autoStartPomodoro: true });
    state = start(state, at(10, 0), { id: 'p1', task: TASK, mode: 'pomodoro', minutes: 20 });
    state = heartbeat(state, at(10, 19, 30));
    const done = tick(state, at(10, 20));
    expect(done.state.rest).toBeUndefined();
    expect(done.state.pendingBreak).toMatchObject({ kind: 'short', seconds: 300, minutes: 20, cycleCompleted: 1, cycleTarget: 2 });
    expect(done.event).toMatchObject({ kind: 'focus', autoStarted: false, breakKind: 'short' });
    // Dismissing clears it; starting rest launches it with the pending break duration.
    expect(dismissPendingBreak(done.state).pendingBreak).toBeUndefined();
    const resting = startRest(done.state, at(10, 21));
    expect(resting.pendingBreak).toBeUndefined();
    expect(resting.rest).toEqual({ startedAt: at(10, 21), seconds: 300, kind: 'short' });
    // When rest expires on the same day with autoStartPomodoro enabled, next round begins automatically.
    const nextRound = tick(resting, at(10, 26), () => 'p2');
    expect(nextRound.chime).toBe('rest');
    expect(nextRound.event).toMatchObject({ kind: 'rest', autoStartedFocus: true });
    expect(nextRound.state.session).toMatchObject({ id: 'p2', mode: 'pomodoro', planned: 20 * 60, task: TASK });
    expect(resetCycle(done.state).cycleCount).toBe(0);
  });

  it('continues an active Pomodoro cycle across midnight onto the starting task, but ignores tasks from earlier days', () => {
    let state = setPrefs(initialTimer(), { minutes: 20, rest: 300, autoStartBreak: true, autoStartPomodoro: true });
    state = start(state, at(23, 38), { id: 'late', task: TASK, mode: 'pomodoro', minutes: 20 });
    state = heartbeat(state, at(23, 57, 30));
    const rested = tick(state, at(23, 58)).state;
    const afterMidnight = tick(rested, at(0, 5, 0, 28), () => 'next-round');
    expect(afterMidnight.chime).toBe('rest');
    expect(afterMidnight.event).toMatchObject({ kind: 'rest', autoStartedFocus: true });
    expect(afterMidnight.state.session).toMatchObject({ id: 'next-round', task: TASK });
    // Two days later is stale and does not auto-start.
    const stale = tick(rested, at(0, 5, 0, 29), () => 'stale-round');
    expect(stale.event).toMatchObject({ kind: 'rest', autoStartedFocus: false });
    expect(stale.state.session).toBeUndefined();
    // Skipping a waiting break past midnight continues the active task cleanly.
    let waiting = setPrefs(initialTimer(), { minutes: 60, rest: 300, autoStartBreak: false });
    waiting = start(waiting, at(23, 39), { id: 'cross', task: TASK, mode: 'pomodoro', minutes: 60 });
    waiting = heartbeat(waiting, at(0, 38, 30, 28));
    const finished = tick(waiting, at(0, 39, 0, 28)).state;
    expect(finished.pendingBreak?.task).toEqual(TASK);
    const skipped = skipBreakToFocus(finished, at(0, 40, 0, 28), 'round-2');
    expect(skipped.session).toMatchObject({ id: 'round-2', task: TASK, mode: 'pomodoro' });
    // Stale skip two days later clears instead of starting.
    const staleSkip = skipBreakToFocus(finished, at(0, 40, 0, 29), 'round-stale');
    expect(staleSkip.session).toBeUndefined();
    expect(staleSkip.pendingBreak).toBeUndefined();
  });

  it('counts a pomodoro’s pauses out of its round, and seals it where the round was reached', () => {
    const paused = heartbeat(resume(pause(begin('pomodoro', at(10, 0), 25), at(10, 10)), at(10, 10, 30)), at(10, 25, 0));
    expect(tick(paused, at(10, 25, 15)).chime).toBeUndefined();
    // Noticed slightly late (< SLEEP_GAP_MS): the block still ends when the 25 active minutes were reached.
    const done = tick(paused, at(10, 26, 15));
    expect(blocks(done.state)).toEqual([['2026-10-27', min(10, 0), min(10, 25)]]);
  });

  it('excludes repeated micro-pauses from logged Pomodoro and Stopwatch durations', () => {
    // 25-min Pomodoro with three 50-second micro-pauses logs exactly 25 active minutes (not 27m).
    let pomo = begin('pomodoro', at(10, 0), 25);
    pomo = resume(pause(pomo, at(10, 5)), at(10, 5, 50));
    pomo = resume(pause(pomo, at(10, 12, 50)), at(10, 13, 40));
    pomo = resume(pause(pomo, at(10, 20, 40)), at(10, 21, 30));
    pomo = heartbeat(pomo, at(10, 27, 0));
    const finished = tick(pomo, at(10, 27, 30));
    expect(finished.chime).toBe('focus');
    expect(blocks(finished.state)).toEqual([['2026-10-27', min(10, 0), min(10, 25)]]);

    // Stopwatch with five 55-second pauses logs only active focus minutes.
    let sw = begin('stopwatch', at(11, 0));
    let t = at(11, 0);
    for (let i = 0; i < 5; i += 1) {
      t += 2 * 60_000; // 2m active
      sw = pause(sw, t);
      t += 55_000; // 55s micro-pause
      sw = resume(sw, t);
    }
    // Total active = 10m; wall-clock = 14m35s. Must log 10m (11:00–11:10).
    expect(blocks(stop(sw, t))).toEqual([['2026-10-27', min(11, 0), min(11, 10)]]);
  });

  it('auto-pauses a running Pomodoro at its pre-sleep heartbeat on a SLEEP_GAP_MS jump instead of completing', () => {
    let pomo = begin('pomodoro', at(10, 0), 25);
    pomo = heartbeat(pomo, at(10, 10));
    // Mac sleeps for 30 minutes (past planned 25m): must pause at 10:10 with sleepGap, not complete 25m.
    const woke = tick(pomo, at(10, 40));
    expect(woke.chime).toBeUndefined();
    expect(woke.state.pending).toEqual([]);
    expect(woke.state.session?.pausedAt).toBe(at(10, 10));
    expect(woke.state.session?.sleepGap).toEqual({ from: at(10, 10), to: at(10, 40) });
  });

  it('rests for the length chosen, and a rest can be skipped or started by hand', () => {
    const state = setRest(initialTimer(), 600);
    expect(state.prefs.rest).toBe(600);
    const resting = startRest(state, at(12, 0));
    expect(resting.rest).toEqual({ startedAt: at(12, 0), seconds: 600, kind: 'short' });
    expect(setRest(resting, 180).rest).toEqual({ startedAt: at(12, 0), seconds: 180, kind: 'short' });
    expect(start(resting, at(12, 1), { id: 's2', task: TASK, mode: 'stopwatch' }).rest).toBeUndefined();
  });

  it('runs one session at a time: starting another stops the first and writes it', () => {
    const second = start(begin('stopwatch'), at(10, 30), { id: 's2', task: { ...TASK, label: 'planning', category: 'kaizen' }, mode: 'stopwatch' });
    expect(blocks(second)).toEqual([['2026-10-27', min(10, 0), min(10, 30)]]);
    expect(second.session?.id).toBe('s2');
  });

  it('stopping a paused session writes up to the pause; under a minute writes nothing', () => {
    expect(blocks(stop(pause(begin('stopwatch'), at(10, 12)), at(11, 0)))).toEqual([['2026-10-27', min(10, 0), min(10, 12)]]);
    expect(stop(begin('stopwatch'), at(10, 0, 50)).pending).toEqual([]);
  });

  it('after a restart, resumes paused at the last heartbeat', () => {
    let state = begin('stopwatch');
    state = heartbeat(state, at(10, 30));
    // The app went away at about 10:30:20 and came back at 14:00.
    const restored = restore(state, at(14, 0));
    expect(restored.session?.pausedAt).toBe(at(10, 30));
    expect(shownSeconds(restored.session!, at(14, 0))).toBe(30 * 60);
    // Going on after the break writes 10:00–10:30 and counts from now.
    const resumed = resume(restored, at(14, 0));
    expect(blocks(resumed)).toEqual([['2026-10-27', min(10, 0), min(10, 30)]]);
    expect(restore(restored, at(15, 0))).toEqual(restored);
  });

  it('takes a heartbeat every 30 seconds while running, and none while paused', () => {
    const running = begin('stopwatch');
    expect(tick(running, at(10, 0, 29)).state).toBe(running);
    const beat = tick(running, at(10, 0, 30)).state;
    expect(beat.session?.heartbeat).toBe(at(10, 0, 30));
    expect(tick(beat, at(10, 0, 45)).state).toBe(beat);
    const paused = pause(running, at(10, 0, 10));
    expect(tick(paused, at(10, 5)).state).toBe(paused);
  });

  it('keeps pending blocks across a restart until they are settled, and reads back what it saved', () => {
    const stopped = stop(begin('stopwatch'), at(10, 20));
    const saved = readTimer(JSON.parse(JSON.stringify(restore(stopped, at(11, 0)))));
    expect(saved).toEqual(stopped);
    expect(settle(saved, saved.pending[0]!.id).pending).toEqual([]);
    expect(readTimer({ session: { id: 1 }, pending: [{ id: 'x' }], prefs: { minutes: 9999, rest: -1, longBreak: 99999, longBreakInterval: 99, melody: 'unknown' } })).toEqual({
      ...initialTimer(),
      prefs: { ...initialTimer().prefs, mode: 'pomodoro', minutes: 240, rest: 10, longBreak: 7200, longBreakInterval: 12, melody: 'aurora' },
    });
    // Preserves legacy saved rest durations (e.g. 367s) cleanly.
    expect(readTimer({ pending: [], prefs: { mode: 'pomodoro', minutes: 25, rest: 367 } }).prefs.rest).toBe(367);
    expect(readTimer('nonsense')).toEqual(initialTimer());
  });

  it('records a restored focus session on its Moscow day and wall-clock time', () => {
    const when = Date.parse('2026-12-02T21:15:00Z');
    const task = { ...TASK, day: '2026-12-03', timeZone: 'Europe/Moscow' };
    const running = start(initialTimer(), when, { id: 'moscow', task, mode: 'stopwatch' });
    const saved = readTimer(JSON.parse(JSON.stringify(running)));
    const [block] = stop(saved, when + 25 * 60_000).pending;
    expect(block).toMatchObject({ task, day: task.day, start: 15, end: 40 });
  });

  it('credits uninterrupted cross-midnight focus sessions (23:39→00:39, 23:59→00:59) and post-midnight resumes to the starting day', () => {
    // Uninterrupted Stopwatch 23:39 → 00:39 (60m) stays on 2026-10-27.
    const lateSw = start(initialTimer(), at(23, 39), { id: 's3', task: TASK, mode: 'stopwatch' });
    expect(blocks(stop(lateSw, at(0, 39, 0, 28)))).toEqual([['2026-10-27', min(23, 39), min(24, 39)]]);
    // Uninterrupted 60m Pomodoro 23:39 → 00:39 credits full 60m to 2026-10-27.
    const latePomo = heartbeat(start(initialTimer(), at(23, 39), { id: 'p-cross', task: TASK, mode: 'pomodoro', minutes: 60 }), at(0, 38, 30, 28));
    expect(blocks(tick(latePomo, at(0, 39, 0, 28)).state)).toEqual([['2026-10-27', min(23, 39), min(24, 39)]]);
    // Starting at 23:59 → 00:59 logs full 60m instead of being dropped.
    const at2359 = start(initialTimer(), at(23, 59), { id: 's4', task: TASK, mode: 'stopwatch' });
    expect(blocks(stop(at2359, at(0, 59, 0, 28)))).toEqual([['2026-10-27', min(23, 59), min(24, 59)]]);
    // Sub-minute vs 1-minute cross-midnight boundary.
    expect(blockBetween(at(23, 59, 30), at(0, 0, 40, 28))).toEqual({ day: '2026-10-27', start: min(23, 59), end: 24 * 60 });
    expect(blockBetween(at(23, 59, 30), at(0, 0, 10, 28))).toBeUndefined();
    // Pausing >= 60s after midnight and resuming attributes the post-midnight stretch to its own civil day
    // so 00:07–00:39 never wraps backward into yesterday's morning.
    const resumed = resume(pause(lateSw, at(0, 5, 0, 28)), at(0, 7, 0, 28));
    expect(blocks(stop(resumed, at(0, 39, 0, 28)))).toEqual([
      ['2026-10-27', min(23, 39), min(24, 5)],
      ['2026-10-28', min(0, 7), min(0, 39)],
    ]);
  });

  it('preserves exact elapsed minutes across DST Fall-Back and Spring-Forward transitions', () => {
    // America/New_York Fall-Back on 2026-11-01: 01:30 EDT (05:30Z) → 01:30 EST (06:30Z) = 60 real minutes.
    const fallStart = Date.parse('2026-11-01T05:30:00Z');
    const fallEnd60 = Date.parse('2026-11-01T06:30:00Z');
    const fallEnd45 = Date.parse('2026-11-01T06:15:00Z');
    expect(blockBetween(fallStart, fallEnd60, 'America/New_York')).toEqual({ day: '2026-11-01', start: min(1, 30), end: min(2, 30) });
    expect(blockBetween(fallStart, fallEnd45, 'America/New_York')).toEqual({ day: '2026-11-01', start: min(1, 30), end: min(2, 15) });
    // America/New_York Spring-Forward on 2026-03-08: 01:30 EST (06:30Z) → 03:30 EDT (07:30Z) = 60 real minutes (not 120m).
    const springStart = Date.parse('2026-03-08T06:30:00Z');
    const springEnd60 = Date.parse('2026-03-08T07:30:00Z');
    expect(blockBetween(springStart, springEnd60, 'America/New_York')).toEqual({ day: '2026-03-08', start: min(1, 30), end: min(2, 30) });
  });

  it('reads a day key back into its day', () => {
    expect(dayOfKey('2026-10-27')).toEqual(new Date(2026, 9, 27));
    expect(dayKey(dayOfKey('2026-01-05'))).toBe('2026-01-05');
  });

  it('follows a task edited in its note: the session and the blocks owed to it take its new words', () => {
    const owed = pause(begin('stopwatch'), at(10, 30));
    const running = resume(owed, at(10, 40));
    expect(running.pending).toHaveLength(1);
    const renamed = retask(running, TASK.path, { label: 'project skills', category: 'CODE' }, { label: 'project skills v2', category: 'business' });
    expect(renamed.session?.task).toEqual({ ...TASK, label: 'project skills v2', category: 'business' });
    expect(renamed.pending.map((block) => block.task.label)).toEqual(['project skills v2']);
    // Another task, or the same words in another note, stay as they were.
    expect(retask(running, TASK.path, { label: 'gym', category: 'code' }, { label: 'swim' })).toBe(running);
    expect(retask(running, 'Calendar/28.10.2026.md', { label: 'project skills', category: 'code' }, { label: 'x' })).toBe(running);
  });

  it('clears active session, waiting break, lastTask, and pending blocks when the target task is deleted', () => {
    const running = start(initialTimer(), at(10, 0), { id: 's-del', task: TASK, mode: 'stopwatch' });
    const paused = pause(running, at(10, 30));
    const resumed = resume(paused, at(10, 35));
    expect(resumed.pending).toHaveLength(1);
    const cleared = clearTask(resumed, TASK.path, { label: TASK.label, category: TASK.category, focusId: TASK.focusId });
    expect(cleared.session).toBeUndefined();
    expect(cleared.lastTask).toBeUndefined();
    expect(cleared.pending).toEqual([]);
    // Unrelated tasks are not touched.
    const untouched = clearTask(resumed, TASK.path, { label: 'different task', category: 'sport' });
    expect(untouched).toBe(resumed);
  });

  it('auto-pauses a running Stopwatch at its pre-sleep heartbeat on a +5h Mac sleep gap, and supports keep/resume/discard', () => {
    let state = start(initialTimer(), at(10, 0), { id: 'sw-sleep', task: TASK, mode: 'stopwatch' });
    // Advance 45m with periodic heartbeat right before Mac sleeps at 10:45.
    state = heartbeat(state, at(10, 45));
    // Clock jumps +5h (simulating Mac sleep until 15:45).
    const woke = tick(state, at(15, 45)).state;
    expect(woke.session?.pausedAt).toBe(at(10, 45));
    expect(woke.session?.sleepGap).toEqual({ from: at(10, 45), to: at(15, 45) });
    expect(woke.pending).toEqual([]);
    // Reloading settings preserves the sleep-gap recovery state.
    const reloaded = readTimer(JSON.parse(JSON.stringify(woke)));
    expect(reloaded.session?.sleepGap).toEqual({ from: at(10, 45), to: at(15, 45) });
    // Keeping pre-sleep time logs ONLY 45m (10:00–10:45), NOT 5h 45m.
    expect(blocks(stop(woke, at(15, 46)))).toEqual([['2026-10-27', min(10, 0), min(10, 45)]]);
    // Resuming clears sleepGap and seals the pre-sleep stretch cleanly.
    const resumed = resume(woke, at(15, 46));
    expect(resumed.session?.sleepGap).toBeUndefined();
    expect(blocks(resumed)).toEqual([['2026-10-27', min(10, 0), min(10, 45)]]);
    // Discarding logs zero blocks.
    const discarded = cancel(woke);
    expect(discarded.session).toBeUndefined();
    expect(discarded.pending).toEqual([]);
  });

  it('discards a session without sealing via cancel() and trims runaway Stopwatch sessions via stopTrimmed()', () => {
    const runaway = start(initialTimer(), at(10, 0), { id: 'sw-run', task: TASK, mode: 'stopwatch' });
    expect(cancel(runaway)).toMatchObject({ session: undefined, pending: [] });
    const trimmed = stopTrimmed(runaway, at(15, 0), 45);
    expect(trimmed.session).toBeUndefined();
    expect(blocks(trimmed)).toEqual([['2026-10-27', min(10, 0), min(10, 45)]]);
  });

  it('scopes the Pomodoro long-break counter strictly to the current day (3 on Day 1 + 1 on Day 2 = 1/4 short break)', () => {
    const taskDay2: TimerTask = { path: 'Calendar/28.10.2026.md', day: '2026-10-28', line: 3, label: 'next day', category: 'code' };
    let state = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });

    const runPomo = (s: TimerState, id: string, task: TimerTask, startMs: number) => {
      let next = start(s, startMs, { id, task, mode: 'pomodoro', minutes: 25 });
      next = heartbeat(next, startMs + 24 * 60_000 + 30_000);
      return tick(next, startMs + 25 * 60_000);
    };

    // Complete 3 Pomodoros on Day 1 (2026-10-27)
    for (let i = 1; i <= 3; i += 1) {
      const done = runPomo(state, `d1-${i}`, TASK, at(9 + i, 0, 0, 27));
      state = done.state;
      expect(done.event).toMatchObject({ kind: 'focus', breakKind: 'short', cycleCompleted: i, cycleTarget: 4 });
      expect(state.cycleCount).toBe(i);
      expect(state.cycleDay).toBe('2026-10-27');
    }

    // Even before rollover, Day 2's cycle count is 0/4.
    expect(cycleCountForDay(state, '2026-10-27')).toBe(3);
    expect(cycleCountForDay(state, '2026-10-28')).toBe(0);
    expect(cycleCountAt(state, at(9, 0, 0, 28))).toBe(0);

    // 1st Pomodoro on Day 2 must NOT inherit Day 1's 3/4 count -> must be 1/4 short break.
    const day2First = runPomo(state, 'd2-1', taskDay2, at(9, 0, 0, 28));
    expect(day2First.event).toMatchObject({ kind: 'focus', breakKind: 'short', breakSeconds: 300, cycleCompleted: 1, cycleTarget: 4 });
    expect(day2First.state.pendingBreak).toMatchObject({ kind: 'short', cycleCompleted: 1, cycleTarget: 4 });
    expect(day2First.state.cycleCount).toBe(1);
    expect(day2First.state.cycleDay).toBe('2026-10-28');
  });

  it('grants a long break on the 4th same-day Pomodoro and cycles cleanly across rounds 5 to 8', () => {
    let state = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });
    for (let round = 1; round <= 8; round += 1) {
      const startMs = at(8 + round, 0, 0, 27);
      state = start(state, startMs, { id: `r${round}`, task: TASK, mode: 'pomodoro', minutes: 25 });
      state = heartbeat(state, startMs + 24 * 60_000 + 30_000);
      const done = tick(state, startMs + 25 * 60_000);
      state = done.state;
      const expectedInCycle = ((round - 1) % 4) + 1;
      const expectedKind = expectedInCycle === 4 ? 'long' : 'short';
      expect(done.event).toMatchObject({ kind: 'focus', breakKind: expectedKind, cycleCompleted: expectedInCycle, cycleTarget: 4 });
      expect(state.cycleCount).toBe(expectedInCycle === 4 ? 0 : expectedInCycle);
      expect(state.cycleDay).toBe(expectedInCycle === 4 ? undefined : '2026-10-27');
    }
  });

  it('resets carried-over cycle count to 0/4 on midnight rollover while open, across restart, and on legacy undated settings', () => {
    let state = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });
    for (let i = 1; i <= 3; i += 1) {
      const startMs = at(10 + i, 0, 0, 27);
      state = start(state, startMs, { id: `roll-${i}`, task: TASK, mode: 'pomodoro', minutes: 25 });
      state = heartbeat(state, startMs + 24 * 60_000 + 30_000);
      state = tick(state, startMs + 25 * 60_000).state;
    }
    expect(state.cycleCount).toBe(3);
    expect(state.cycleDay).toBe('2026-10-27');

    // (1) App stays open across midnight (explicit day sync & idle tick)
    const rolledOpen = rolloverCycleDayForDay(state, '2026-10-28', at(0, 0, 5, 28));
    expect(rolledOpen.cycleCount).toBe(0);
    expect(rolledOpen.cycleDay).toBeUndefined();
    expect(rolledOpen.pendingBreak).toBeUndefined();

    const tickedMidnight = tick(state, at(0, 0, 5, 28)).state;
    expect(tickedMidnight.cycleCount).toBe(0);
    expect(tickedMidnight.cycleDay).toBeUndefined();

    // (2) App restarts on Day 2 with Day 1's serialized settings
    const reloadedSameDay = restore(readTimer(JSON.parse(JSON.stringify(state))), at(18, 0, 0, 27));
    expect(reloadedSameDay.cycleCount).toBe(3);
    expect(reloadedSameDay.cycleDay).toBe('2026-10-27');

    const reloadedNextDay = restore(readTimer(JSON.parse(JSON.stringify(state))), at(8, 30, 0, 28));
    expect(reloadedNextDay.cycleCount).toBe(0);
    expect(reloadedNextDay.cycleDay).toBeUndefined();
    expect(reloadedNextDay.pendingBreak).toBeUndefined();

    // (3) Legacy settings without cycleDay never carry over a stale cycleCount
    const legacy = readTimer({ cycleCount: 3, prefs: state.prefs });
    expect(legacy.cycleCount).toBe(0);
    expect(legacy.cycleDay).toBeUndefined();
  });

  it('attributes uninterrupted cross-midnight Pomodoros (23:50→00:15) to Day 1 without polluting Day 2', () => {
    const taskDay2: TimerTask = { path: 'Calendar/28.10.2026.md', day: '2026-10-28', line: 3, label: 'morning work', category: 'code' };

    // Case A: 3 Pomodoros on Day 1 + uninterrupted 4th started at 23:50 Day 1 finishing at 00:15 Day 2 -> long break, Day 2 starts at 0/4.
    let stateA = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });
    for (let i = 1; i <= 3; i += 1) {
      const startMs = at(19 + i, 0, 0, 27);
      stateA = start(stateA, startMs, { id: `xm-a-${i}`, task: TASK, mode: 'pomodoro', minutes: 25 });
      stateA = heartbeat(stateA, startMs + 24 * 60_000 + 30_000);
      stateA = tick(stateA, startMs + 25 * 60_000).state;
    }
    stateA = start(stateA, at(23, 50, 0, 27), { id: 'xm-a-4', task: TASK, mode: 'pomodoro', minutes: 25 });
    // Crossing midnight while running keeps Day 1's 3/4 cycle intact until the session finishes.
    stateA = rolloverCycleDayForDay(stateA, '2026-10-28', at(0, 1, 0, 28));
    expect(stateA.cycleCount).toBe(3);
    expect(stateA.cycleDay).toBe('2026-10-27');
    stateA = heartbeat(stateA, at(0, 14, 30, 28));
    const finishedA = tick(stateA, at(0, 15, 0, 28));
    expect(finishedA.event).toMatchObject({ kind: 'focus', breakKind: 'long', breakSeconds: 900, cycleCompleted: 4, cycleTarget: 4 });
    expect(finishedA.state.pendingBreak).toMatchObject({ kind: 'long', cycleCompleted: 4, cycleTarget: 4 });
    expect(cycleCountForDay(finishedA.state, '2026-10-28')).toBe(0);
    // Block attributes to Day 1 (23:50–24:15).
    expect(blocks(finishedA.state).at(-1)).toEqual(['2026-10-27', min(23, 50), min(23, 50) + 25]);

    // Case B: 2 Pomodoros on Day 1 + uninterrupted 3rd started at 23:50 Day 1 finishing at 00:15 Day 2 -> Day 1 is 3/4, Day 2 starts at 0/4.
    let stateB = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });
    for (let i = 1; i <= 2; i += 1) {
      const startMs = at(20 + i, 0, 0, 27);
      stateB = start(stateB, startMs, { id: `xm-b-${i}`, task: TASK, mode: 'pomodoro', minutes: 25 });
      stateB = heartbeat(stateB, startMs + 24 * 60_000 + 30_000);
      stateB = tick(stateB, startMs + 25 * 60_000).state;
    }
    stateB = start(stateB, at(23, 50, 0, 27), { id: 'xm-b-3', task: TASK, mode: 'pomodoro', minutes: 25 });
    stateB = heartbeat(stateB, at(0, 14, 30, 28));
    const finishedB = tick(stateB, at(0, 15, 0, 28));
    expect(finishedB.event).toMatchObject({ kind: 'focus', breakKind: 'short', cycleCompleted: 3, cycleTarget: 4 });
    expect(finishedB.state.cycleDay).toBe('2026-10-27');
    expect(cycleCountForDay(finishedB.state, '2026-10-28')).toBe(0);

    // Day 2 morning Pomodoro must start fresh at 0 -> finish as 1/4 short break, NOT 4/4 long break.
    let day2B = start(finishedB.state, at(9, 0, 0, 28), { id: 'd2-fresh', task: taskDay2, mode: 'pomodoro', minutes: 25 });
    expect(day2B.cycleCount).toBe(0);
    day2B = heartbeat(day2B, at(9, 24, 30, 28));
    const doneDay2B = tick(day2B, at(9, 25, 0, 28));
    expect(doneDay2B.event).toMatchObject({ kind: 'focus', breakKind: 'short', cycleCompleted: 1, cycleTarget: 4 });
    expect(doneDay2B.state.cycleCount).toBe(1);
    expect(doneDay2B.state.cycleDay).toBe('2026-10-28');
  });

  it('reconciles today’s cycle count down when today’s Markdown sessions are deleted', () => {
    let state = setPrefs(initialTimer(), { minutes: 25, rest: 300, longBreak: 900, longBreakInterval: 4, autoStartBreak: false });
    for (let i = 1; i <= 3; i += 1) {
      const startMs = at(10 + i, 0, 0, 27);
      state = start(state, startMs, { id: `rec-${i}`, task: TASK, mode: 'pomodoro', minutes: 25 });
      state = heartbeat(state, startMs + 24 * 60_000 + 30_000);
      state = tick(state, startMs + 25 * 60_000).state;
    }
    // Simulate all pending blocks settled to disk.
    for (const block of state.pending) state = settle(state, block.id);
    expect(state.cycleCount).toBe(3);

    // Deleting 2 blocks from today's Markdown caps cycleCount to 1; deleting all resets to 0.
    const capped = reconcileCycleWithDayBlocks(state, '2026-10-27', 1);
    expect(capped.cycleCount).toBe(1);
    expect(capped.cycleDay).toBe('2026-10-27');

    const cleared = reconcileCycleWithDayBlocks(state, '2026-10-27', 0);
    expect(cleared.cycleCount).toBe(0);
    expect(cleared.cycleDay).toBeUndefined();

    // Another day's count is untouched by reconciliation for a different day.
    expect(reconcileCycleWithDayBlocks(state, '2026-10-28', 0)).toBe(state);
  });
});
