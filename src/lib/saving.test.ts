import { describe, expect, it, vi } from 'vitest';
import { flushAll, flushBeforeClose, trackSave, whenPathSaved, whenSaved } from './saving';

describe('flushAll', () => {
  it('waits for every registered save and lists the notes that could not be saved', async () => {
    const order: string[] = [];
    const stopA = flushBeforeClose(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('a');
      return undefined;
    });
    const stopB = flushBeforeClose(() => {
      order.push('b');
      return Promise.resolve(undefined);
    });
    expect(await flushAll()).toEqual([]);
    expect(order.sort()).toEqual(['a', 'b']);

    const stopC = flushBeforeClose(() => Promise.resolve('Ideas/b.md'));
    const stopD = flushBeforeClose(() => Promise.resolve('Ideas/a.md'));
    expect(await flushAll()).toEqual(['Ideas/a.md', 'Ideas/b.md']);
    for (const stop of [stopA, stopB, stopC, stopD]) stop();
    expect(await flushAll()).toEqual([]);
  });

  it('also waits for a save already under way, and counts its failure', async () => {
    let finish: (path: string | undefined) => void = () => undefined;
    void trackSave(new Promise((resolve) => (finish = resolve)));
    const flushed = flushAll();
    finish('Inbox idea.md');
    expect(await flushed).toEqual(['Inbox idea.md']);
    expect(await flushAll()).toEqual([]);
  });
});

describe('whenSaved', () => {
  it('waits for the saves under way, landed or failed, and not for registered flushes', async () => {
    const stop = flushBeforeClose(() => new Promise(() => undefined));
    expect(await whenSaved()).toBeUndefined();
    let finish: (path: string | undefined) => void = () => undefined;
    let fail: (path: string | undefined) => void = () => undefined;
    void trackSave(new Promise((resolve) => (finish = resolve)));
    void trackSave(new Promise((resolve) => (fail = resolve)));
    let done = false;
    const waiting = whenSaved().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    finish(undefined);
    await Promise.resolve();
    expect(done).toBe(false);
    // A save that failed resolves to its note.
    fail('Inbox idea.md');
    await waiting;
    expect(done).toBe(true);
    stop();
  });
});

it('can drain note writes from inside a preferences save without waiting on itself', async () => {
  const note = vi.fn(() => Promise.resolve(undefined));
  const stopNote = flushBeforeClose(note);
  const stopSettings = flushBeforeClose(async () => (await flushAll('note'))[0], 'preferences');
  try {
    expect(await flushAll()).toEqual([]);
    expect(note).toHaveBeenCalled();
  } finally { stopNote(); stopSettings(); }
});

import { busyNotePaths, isNotePathBusy, noteDraftState, registerNoteDraft } from './saving';

describe('per-path draft and save tracking', () => {
  it('tracks open editors, dirty states, and in-flight path saves independently', async () => {
    expect(isNotePathBusy('Plan.md')).toBe(false);
    const editor = registerNoteDraft('Plan.md', 'editing');
    expect(isNotePathBusy('Plan.md')).toBe(true);
    expect(noteDraftState('Plan.md')).toBe('editing');
    expect(busyNotePaths().has('Plan.md')).toBe(true);

    editor.update('dirty');
    expect(noteDraftState('Plan.md')).toBe('dirty');

    let finish: (path: string | undefined) => void = () => undefined;
    const inflight = trackSave(new Promise((resolve) => (finish = resolve)), 'note', 'Daily/2026-12-12.md');
    expect(isNotePathBusy('Daily/2026-12-12.md')).toBe(true);
    expect(noteDraftState('Daily/2026-12-12.md')).toBe('saving');

    finish(undefined);
    await inflight;
    expect(isNotePathBusy('Daily/2026-12-12.md')).toBe(false);

    editor.release();
    expect(isNotePathBusy('Plan.md')).toBe(false);
    expect(noteDraftState('Plan.md')).toBeUndefined();
  });
});

import {
  isAlreadyExistsError,
  isVaultOperationActive,
  runBackgroundWrite,
  runExclusiveVaultOperation,
  serializeByPath,
} from './saving';

describe('root-scoped vault operation gate', () => {
  it('drains in-flight background writes and path queues before running exclusive work and blocks new writes until done', async () => {
    const events: string[] = [];
    let finishBg!: () => void;
    const bgPromise = runBackgroundWrite('/vault-a', async () => {
      events.push('bg:start');
      await new Promise<void>((resolve) => { finishBg = resolve; });
      await serializeByPath('/vault-a', 'Daily/today.md', () => {
        events.push('bg:path-write');
        return Promise.resolve();
      });
      events.push('bg:end');
      return 'ok';
    });

    await Promise.resolve();
    expect(events).toEqual(['bg:start']);

    const exclusivePromise = runExclusiveVaultOperation('/vault-a', async () => {
      events.push('exclusive:start');
      expect(isVaultOperationActive('/vault-a')).toBe(true);
      const skipped = await runBackgroundWrite('/vault-a', () => {
        events.push('bg:should-not-run');
        return Promise.resolve();
      });
      expect(skipped).toEqual({ status: 'skipped' });
      const otherRoot = await runBackgroundWrite('/vault-b', () => Promise.resolve('other'));
      expect(otherRoot).toEqual({ status: 'done', value: 'other' });
      events.push('exclusive:end');
      return 42;
    });

    expect(isVaultOperationActive('/vault-a')).toBe(true);
    const blockedDuringDrain = await runBackgroundWrite('/vault-a', () => Promise.resolve('nope'));
    expect(blockedDuringDrain).toEqual({ status: 'skipped' });

    await expect(runExclusiveVaultOperation('/vault-a', () => Promise.resolve('dup'))).rejects.toThrow(/vault operation/i);

    finishBg();
    expect(await bgPromise).toEqual({ status: 'done', value: 'ok' });
    expect(await exclusivePromise).toBe(42);
    expect(isVaultOperationActive('/vault-a')).toBe(false);
    expect(events).toEqual(['bg:start', 'bg:path-write', 'bg:end', 'exclusive:start', 'exclusive:end']);

    const resumed = await runBackgroundWrite('/vault-a', () => Promise.resolve('resumed'));
    expect(resumed).toEqual({ status: 'done', value: 'resumed' });
  });

  it('supports global exclusive operations (vault switch) blocking all roots and detects Exists errors', async () => {
    const res = await runExclusiveVaultOperation(undefined, async () => {
      expect(isVaultOperationActive('/any-vault')).toBe(true);
      const skipped = await runBackgroundWrite('/any-vault', () => Promise.resolve('no'));
      expect(skipped).toEqual({ status: 'skipped' });
      return 'switched';
    });
    expect(res).toBe('switched');
    expect(isVaultOperationActive('/any-vault')).toBe(false);
    expect(isAlreadyExistsError({ code: 'Exists' })).toBe(true);
    expect(isAlreadyExistsError(new Error('a file with this name already exists: Daily/2026.md'))).toBe(true);
    expect(isAlreadyExistsError(new Error('disk full'))).toBe(false);
  });
});

describe('whenPathSaved', () => {
  it('waits only for the target (root, path) queue and matching inflight path saves, ignoring unrelated paths', async () => {
    let releaseOtherQueue!: () => void;
    let releaseOtherInflight!: (path: string | undefined) => void;
    let releaseTargetQueue1!: () => void;
    let releaseTargetQueue2!: () => void;
    let releaseTargetInflight!: (path: string | undefined) => void;

    const otherQueueGate = new Promise<void>((resolve) => { releaseOtherQueue = resolve; });
    const targetQueue1Gate = new Promise<void>((resolve) => { releaseTargetQueue1 = resolve; });
    const targetQueue2Gate = new Promise<void>((resolve) => { releaseTargetQueue2 = resolve; });

    const otherQueue = serializeByPath('/vault-a', 'Other.md', () => otherQueueGate);
    const otherRootQueue = serializeByPath('/vault-b', 'Target.md', () => new Promise<void>(() => undefined));
    void trackSave(new Promise((resolve) => { releaseOtherInflight = resolve; }), 'note', 'Elsewhere.md');

    const targetQueue1 = serializeByPath('/vault-a', 'Target.md', () => targetQueue1Gate);
    const targetInflight = trackSave(
      new Promise((resolve) => { releaseTargetInflight = resolve; }),
      'note',
      'Target.md',
    );

    let done = false;
    const waiting = whenPathSaved('/vault-a', 'Target.md').then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);

    // Chain a second write on Target.md while the first is still running.
    const targetQueue2 = serializeByPath('/vault-a', 'Target.md', () => targetQueue2Gate);

    releaseTargetQueue1();
    await targetQueue1;
    await Promise.resolve();
    expect(done).toBe(false);

    releaseTargetInflight(undefined);
    await targetInflight;
    await Promise.resolve();
    expect(done).toBe(false);

    releaseTargetQueue2();
    await targetQueue2;
    await waiting;
    // Resolved without waiting on Other.md, Elsewhere.md, or /vault-b's Target.md!
    expect(done).toBe(true);

    releaseOtherQueue();
    releaseOtherInflight(undefined);
    await otherQueue;
    void otherRootQueue;
  });
});

it('runs all close handlers and blocks close on a thrown or rejected save', async () => {
  const closeFirst = flushBeforeClose(() => { throw new Error('writer unavailable'); }, 'preferences');
  const saveOther = vi.fn(() => Promise.resolve(undefined));
  const closeSecond = flushBeforeClose(saveOther);
  let reject!: (reason: Error) => void;
  const write = trackSave(new Promise<string | undefined>((_, fail) => { reject = fail; }), 'note', 'Journal.md');
  try {
    const closing = expect(flushAll()).rejects.toThrow('A save failed');
    expect(saveOther).toHaveBeenCalledOnce();
    reject(new Error('disk full'));
    await expect(write).rejects.toThrow('disk full');
    await closing;
    expect(isNotePathBusy('Journal.md')).toBe(false);
  } finally { closeFirst(); closeSecond(); }
  expect(await flushAll()).toEqual([]);
});

it('serializes case and Unicode aliases in one vault without blocking another vault', async () => {
  const file = 'Notes/Café.md';
  const alias = 'NOTES/Cafe\u0301.md';
  const draft = registerNoteDraft(file, 'dirty');
  try {
    expect(noteDraftState(alias)).toBe('dirty');
    expect(isNotePathBusy(alias)).toBe(true);
    expect(busyNotePaths()).toContain(file);
  } finally { draft.release(); }
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = serializeByPath('/one', file, () => gate);
  const same = serializeByPath('/one', alias, () => { events.push('same'); return Promise.resolve(); });
  const other = serializeByPath('/two', file, () => { events.push('other'); return Promise.resolve(); });
  try {
    await other;
    expect(events).toEqual(['other']);
    expect(isNotePathBusy('notes/café.md')).toBe(true);
  } finally { release(); await Promise.all([first, same]); }
  expect(events).toEqual(['other', 'same']);
  expect(isNotePathBusy(alias)).toBe(false);
});
