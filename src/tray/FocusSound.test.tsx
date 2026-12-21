import { focusRecording } from '../lib/api';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heartbeat, initialTimer, skipBreakToFocus, start, startRest, tick, type TimerState } from '../lib/timer';
import { panelView } from '../lib/tray';
import { TrayPanel } from './TrayPanel';
import { FocusSound } from './FocusSound';

vi.mock('../lib/api', () => ({ focusRecording: vi.fn() }));

function mockAudio() {
  const contexts: Context[] = [];
  const resume = vi.fn(() => Promise.resolve());
  class Context {
    sampleRate = 1000;
    currentTime = 1;
    destination = {};
    gain = { gain: { value: 1, setTargetAtTime: vi.fn() }, connect: vi.fn() };
    source = { buffer: undefined, loop: false, connect: vi.fn(), start: vi.fn() };
    createGain = () => this.gain;
    createBufferSource = () => this.source;
    decodeAudioData = vi.fn().mockResolvedValue({ duration: 82 });
    createBuffer = vi.fn((_channels: number, length: number) => {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    });
    resume = resume;
    suspend = vi.fn(() => Promise.resolve());
    close = vi.fn(() => Promise.resolve());

    constructor() {
      contexts.push(this);
    }
  }
  vi.stubGlobal('AudioContext', Context);
  return { contexts, resume };
}

afterEach(() => { vi.mocked(focusRecording).mockReset(); vi.unstubAllGlobals(); });

describe('focus sounds', () => {
  it('loops a user-selected sound, keeps it playing when collapsed, and stops it on request', async () => {
    const { contexts } = mockAudio();
    const user = userEvent.setup();
    const { rerender } = render(<FocusSound expanded />);
    const white = screen.getByRole('button', { name: 'White noise' });
    expect(contexts).toHaveLength(0);

    await user.click(white);
    expect(contexts).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Play White noise' }));
    const active = contexts[0]!;
    expect(white).toHaveAttribute('aria-pressed', 'true');
    expect(active.createBuffer).toHaveBeenCalledWith(1, 8000, 1000);
    expect(active.source.loop).toBe(true);
    expect(active.source.start).toHaveBeenCalledOnce();

    rerender(<FocusSound expanded={false} />);
    expect(screen.queryByRole('button', { name: 'White noise' })).toBeNull();
    expect(active.close).not.toHaveBeenCalled();

    rerender(<FocusSound expanded />);
    fireEvent.change(screen.getByRole('slider', { name: 'Sound volume' }), { target: { value: '50' } });
    expect(active.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.25, 1, 0.03);
    await user.click(screen.getByRole('button', { name: 'Pause White noise' }));
    expect(active.suspend).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Play White noise' }));
    expect(contexts).toHaveLength(1);
    expect(active.resume).toHaveBeenCalledTimes(2);
  });

  it.each(['skip', 'manual', 'automatic'])('resumes the same loop and volume after a %s break', async (flow) => {
    const user = userEvent.setup(), { contexts } = mockAudio();
    const task = { path: 'today.md', day: '2026-09-01', line: 1, label: 'Review' };
    const now = new Date(2026, 8, 1, 13).getTime(), finished = now + 25 * 60_000;
    const base = initialTimer();
    base.prefs.autoStartBreak = base.prefs.autoStartPomodoro = flow === 'automatic';
    const running = start(base, now, { id: 'round', task, mode: 'pomodoro', minutes: 25 });
    const show = (timer: TimerState) => <TrayPanel now={now} send={vi.fn()} onOpen={vi.fn()} onQuit={vi.fn()}
      view={panelView({ vault: 'demo', today: new Date(now), timer, unwritten: 0 })} />;
    const { rerender } = render(show(running));
    await user.click(screen.getByRole('button', { name: 'Focus sound' }));
    await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
    await screen.findByRole('button', { name: 'Pause Brown noise' });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '62' } });
    const audio = contexts[0]!;
    const done = tick(heartbeat(running, finished - 1000), finished).state;
    rerender(show(done));
    expect(audio.suspend).toHaveBeenCalledOnce();
    expect(audio.close).not.toHaveBeenCalled();
    expect(audio.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.62 ** 2, 1, 0.03);
    if (flow === 'skip') {
      rerender(show(skipBreakToFocus(done, finished, 'next')));
    } else {
      const rest = done.rest ? done : startRest(done, finished);
      rerender(show(rest));
      expect(screen.getByRole('slider')).toHaveValue('62');
      const end = finished + rest.rest!.seconds * 1000;
      const ready = tick(rest, end, () => 'next').state;
      rerender(show(ready));
      if (flow === 'manual') {
        expect(audio.resume).toHaveBeenCalledOnce();
        rerender(show(start(ready, end, { id: 'next', task, mode: 'pomodoro', minutes: 25 })));
      }
    }
    await screen.findByRole('button', { name: 'Pause Brown noise' });
    expect(contexts).toHaveLength(1);
    expect(audio.source.start).toHaveBeenCalledOnce();
    expect(audio.resume).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('slider')).toHaveValue('62');
    expect(audio.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.62 ** 2, 1, 0.03);
  });

  it('keeps manual pauses and independent playback separate from automatic restarts', async () => {
    const user = userEvent.setup(), { contexts } = mockAudio();
    const { rerender } = render(<FocusSound expanded />);
    await user.click(screen.getByRole('button', { name: 'Rain' }));
    vi.mocked(focusRecording).mockResolvedValue(new ArrayBuffer(32));
    await user.click(screen.getByRole('button', { name: 'Play Rain' }));
    await screen.findByRole('button', { name: 'Pause Rain' });
    rerender(<FocusSound expanded phase="break" />);
    expect(contexts[0]?.suspend).not.toHaveBeenCalled();
    rerender(<FocusSound expanded phase="pomodoro" />);
    await user.click(screen.getByRole('button', { name: 'Pause Rain' }));
    rerender(<FocusSound expanded phase="break" />);
    rerender(<FocusSound expanded phase="pomodoro" />);
    expect(screen.getByRole('button', { name: 'Play Rain' })).toBeVisible();
    expect(contexts[0]?.resume).toHaveBeenCalledOnce();
  });

  it('recovers from a failed start and keeps one sound active when switching', async () => {
    const { contexts, resume } = mockAudio();
    resume.mockRejectedValueOnce(new Error('Audio is unavailable'));
    const user = userEvent.setup();
    const { unmount } = render(<FocusSound expanded />);
    const brown = screen.getByRole('button', { name: 'Brown noise' });
    const white = screen.getByRole('button', { name: 'White noise' });

    await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
    expect(screen.getByRole('status')).toHaveTextContent('Sound couldn’t start');
    expect(contexts[0]?.close).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
    expect(brown).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('status')).toBeNull();
    await user.click(white);
    expect(contexts[1]?.close).toHaveBeenCalledOnce();
    expect(brown).toHaveAttribute('aria-pressed', 'false');
    expect(white).toHaveAttribute('aria-pressed', 'true');
    unmount();
    expect(contexts[2]?.close).toHaveBeenCalledOnce();
  });

  it('notifies optional onPlaybackChange across play, collapse, pause and unmount', async () => {
    mockAudio();
    const user = userEvent.setup();
    const onPlaybackChange = vi.fn();
    const { rerender, unmount } = render(<FocusSound expanded onPlaybackChange={onPlaybackChange} />);
    expect(onPlaybackChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
    await screen.findByRole('button', { name: 'Pause Brown noise' });
    rerender(<FocusSound expanded={false} onPlaybackChange={onPlaybackChange} />);
    rerender(<FocusSound expanded onPlaybackChange={onPlaybackChange} />);
    await user.click(screen.getByRole('button', { name: 'Pause Brown noise' }));
    await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
    await screen.findByRole('button', { name: 'Pause Brown noise' });
    unmount();
    expect(onPlaybackChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});

it('decodes a bundled recording once, resumes the same loop, and disposes it on switch', async () => {
  const user = userEvent.setup(), { contexts } = mockAudio();
  const bytes = new ArrayBuffer(8);
  const read = vi.mocked(focusRecording).mockResolvedValue(bytes);
  const { unmount } = render(<FocusSound expanded />);
  await user.click(screen.getByRole('button', { name: 'Rain' }));
  await user.click(screen.getByRole('button', { name: 'Play Rain' }));
  expect(read.mock.calls[0]?.[0]).toBe('rain');
  expect(contexts[0]?.decodeAudioData).toHaveBeenCalledWith(bytes);
  await user.click(await screen.findByRole('button', { name: 'Pause Rain' }));
  expect(contexts[0]?.suspend).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Play Rain' }));
  expect(contexts[0]?.source.start).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Forest birds' }));
  expect(contexts[0]?.close).toHaveBeenCalledOnce();
  expect(read.mock.calls[1]?.[0]).toBe('forest');
  expect(contexts[1]?.source.loop).toBe(true);
  unmount();
  expect(contexts[1]?.close).toHaveBeenCalledOnce();
});

it('cancels an in-flight recording without starting it after another sound is selected', async () => {
  const user = userEvent.setup(), { contexts } = mockAudio();
  let finish!: () => void;
  vi.mocked(focusRecording).mockImplementation(() => new Promise(resolve => { finish = () => resolve(new ArrayBuffer(8)); }));
  render(<FocusSound expanded />);
  await user.click(screen.getByRole('button', { name: 'Rain' }));
  await user.click(screen.getByRole('button', { name: 'Play Rain' }));
  expect(screen.getByRole('button', { name: 'Cancel loading Rain' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Brown noise' }));
  finish();
  expect(await screen.findByRole('button', { name: 'Pause Brown noise' })).toBeVisible();
  expect(contexts[0]?.close).toHaveBeenCalledOnce();
  expect(contexts[0]?.source.start).not.toHaveBeenCalled();
});
