import { describe, expect, it } from 'vitest';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer, type TimerState } from '../timer';
import { assertTimerTransition, parseAppIntent } from './intents';

const ctx = {
  plugins: { ...ALL_PLUGINS },
  now: new Date('2026-12-12T15:00:00Z'),
  exclusions: ['Private'],
};

describe('parseAppIntent', () => {
  it('validates open targets, enforces create:false default, and blocks excluded paths', () => {
    expect(parseAppIntent('open', { target: 'library', tab: 'album' }, ctx)).toEqual({
      kind: 'open',
      target: 'library',
      tab: 'album',
      create: false,
    });
    expect(parseAppIntent('open', { target: 'base', path: 'Demo.base', view: 'Projects' }, ctx)).toEqual({
      kind: 'open',
      target: 'base',
      path: 'Demo.base',
      view: 'Projects',
      create: false,
    });
    expect(parseAppIntent('open', { target: 'period', period: 'day', date: 'yesterday' }, ctx)).toEqual({
      kind: 'open',
      target: 'period',
      period: 'day',
      dateIso: '2026-12-11',
      create: false,
    });

    expect(() => parseAppIntent('open', { target: 'note', path: 'Plan.md', create: true }, ctx)).toThrow(/does not create/);
    expect(() => parseAppIntent('open', { target: 'note', path: 'Private/Secret.md' }, ctx)).toThrow(/excluded/);
    expect(() => parseAppIntent('open', { target: 'base', path: '../escape.base' }, ctx)).toThrow(/vault-relative/);
  });

  it('validates focus_search, show_capture URL safety, refresh, and explicit focus commands', () => {
    expect(parseAppIntent('focus_search', { query: 'tag:project' }, ctx)).toEqual({
      kind: 'focus_search',
      query: 'tag:project',
    });
    expect(parseAppIntent('show_capture', { title: 'Spec', url: 'https://example.org/spec' }, ctx)).toEqual({
      kind: 'show_capture',
      title: 'Spec',
      url: 'https://example.org/spec',
    });
    expect(() => parseAppIntent('show_capture', { url: 'javascript:alert(1)' }, ctx)).toThrow(/http or https/);
    expect(parseAppIntent('refresh', {}, ctx)).toEqual({ kind: 'refresh', scope: 'vault' });

    expect(parseAppIntent('focus', { command: 'start', mode: 'stopwatch', label: 'Write tests' }, ctx)).toEqual({
      kind: 'focus',
      command: 'start',
      mode: 'stopwatch',
      label: 'Write tests',
    });
    expect(() => parseAppIntent('focus', { command: 'reset-cycle' }, ctx)).toThrow(/confirm: true/);
    expect(parseAppIntent('focus', { command: 'reset-cycle', confirm: true }, ctx)).toEqual({
      kind: 'focus',
      command: 'reset-cycle',
      confirm: true,
    });
  });

  it('respects disabled plugins', () => {
    const disabled = { ...ctx, plugins: { ...ALL_PLUGINS, search: false, library: false, timer: false } };
    expect(() => parseAppIntent('focus_search', {}, disabled)).toThrow(/Search/);
    expect(() => parseAppIntent('open', { target: 'library' }, disabled)).toThrow(/Library/);
    expect(() => parseAppIntent('focus', { command: 'pause' }, disabled)).toThrow(/Focus timer/);
  });
});

describe('assertTimerTransition', () => {
  it('enforces explicit state transitions and vault ownership', () => {
    const idle = initialTimer();
    expect(() => assertTimerTransition({ kind: 'focus', command: 'pause' }, idle, '/vault')).toThrow(/No active/);
    expect(() => assertTimerTransition({ kind: 'focus', command: 'start', label: 'A' }, idle, '/vault')).not.toThrow();

    const running: TimerState = {
      ...idle,
      session: {
        id: 's1',
        mode: 'pomodoro',
        startedAt: 1000,
        stretchStartedAt: 1000,
        segmentStartedAt: 1000,
        accumulated: 0,
        planned: 1500,
        heartbeat: 1000,
        task: { vault: '/vault', day: '2026-12-12', timeZone: 'UTC', path: '2026-12-12.md', line: 3, label: 'A', focusId: 'f1' },
      },
    };
    expect(() => assertTimerTransition({ kind: 'focus', command: 'pause' }, running, '/vault')).not.toThrow();
    expect(() => assertTimerTransition({ kind: 'focus', command: 'resume' }, running, '/vault')).toThrow(/No paused/);
    expect(() => assertTimerTransition({ kind: 'focus', command: 'pause' }, running, '/other-vault')).toThrow(/another vault/);
  });
});
