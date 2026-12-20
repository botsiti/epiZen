import { focusRecording } from '../lib/api';
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react';

const SOUNDS = { white: 'White noise', brown: 'Brown noise', rain: 'Rain', forest: 'Forest birds' } as const;
type Sound = keyof typeof SOUNDS;

function makeLoop(context: AudioContext, sound: Sound) {
  const rate = context.sampleRate;
  const length = rate * 8;
  const overlap = Math.round(rate * 0.05);
  const buffer = context.createBuffer(1, length, rate);
  const samples = buffer.getChannelData(0);
  let low = 0;
  for (let index = 0; index < length + overlap; index += 1) {
    const white = Math.random() * 2 - 1;
    low = (low + 0.025 * white) / 1.025;
    const sample = sound === 'white' ? white * 0.36 : low * 3;
    if (index < length) samples[index] = sample;
    else {
      // Blend the continuation back into the start to avoid a click at the loop point.
      const start = index - length;
      const mix = start / overlap;
      samples[start] = sample * (1 - mix) + samples[start]! * mix;
    }
  }
  return buffer;
}

interface Player {
  play: () => Promise<void>;
  pause: () => Promise<void>;
  volume: (value: number) => void;
  close: () => void;
}

function playerFor(sound: Sound): Player {
  const context = new AudioContext();
  let closed = false;
  const close = () => { closed = true; void context.close().catch(() => undefined); };
  try {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
    const source = context.createBufferSource();
    source.loop = true;
    source.connect(gain);
    let prepared: Promise<void> | undefined;
    const prepare = async () => {
      if (sound === 'rain' || sound === 'forest') {
        const bytes = await focusRecording(sound);
        if (closed) return;
        const buffer = await context.decodeAudioData(bytes);
        if (closed) return;
        source.buffer = buffer;
      } else source.buffer = makeLoop(context, sound);
      source.start();
    };
    return {
      play: async () => {
        // Request the audio context from the user gesture, before reading the recording.
        const resumed = context.resume();
        prepared ??= prepare();
        await Promise.all([resumed, prepared]);
      },
      pause: () => context.suspend(),
      volume: (value) => gain.gain.setTargetAtTime(value, context.currentTime, 0.03),
      close,
    };
  } catch (error) { close(); throw error; }
}

const PLAY_PATH = 'M5.1 3.7a.85.85 0 0 1 1.29-.73l6.15 4.31a.85.85 0 0 1 0 1.44l-6.15 4.31a.85.85 0 0 1-1.29-.73z';
const PAUSE_PATH = 'M4.25 3.85a.85.85 0 0 1 .85-.85h.9a.85.85 0 0 1 .85.85v8.3a.85.85 0 0 1-.85.85h-.9a.85.85 0 0 1-.85-.85z M9.15 3.85a.85.85 0 0 1 .85-.85h.9a.85.85 0 0 1 .85.85v8.3a.85.85 0 0 1-.85.85h-.9a.85.85 0 0 1-.85-.85z';

/** Hiding the sound controls leaves the player alive. Changing vault or disabling sound disposes it. */
export function FocusSound({ expanded, phase = 'idle', onPlaybackChange, onSelectedChange }: {
  expanded: boolean;
  phase?: 'idle' | 'pomodoro' | 'break';
  onPlaybackChange?: (playing: boolean) => void;
  onSelectedChange?: (label: string) => void;
}) {
  const player = useRef<Player>(undefined);
  const generation = useRef(0);
  const resumeOnFocus = useRef(false);
  const notifyPlayback = useRef(onPlaybackChange);
  const notifySelected = useRef(onSelectedChange);
  const wasPlaying = useRef(false);
  const [selected, setSelected] = useState<Sound>('brown');
  const [playback, setPlayback] = useState<'idle' | 'loading' | 'playing' | 'waiting'>('idle');
  const [problem, setProblem] = useState<string>();
  const [volume, setVolume] = useState(35);
  const playing = playback === 'playing';
  const active = playing || playback === 'loading';
  useEffect(() => { notifyPlayback.current = onPlaybackChange; }, [onPlaybackChange]);
  useEffect(() => { notifySelected.current = onSelectedChange; }, [onSelectedChange]);
  useEffect(() => { notifySelected.current?.(SOUNDS[selected]); }, [selected]);
  useEffect(() => {
    if (wasPlaying.current === playing) return;
    wasPlaying.current = playing;
    notifyPlayback.current?.(playing);
  }, [playing]);
  useEffect(() => () => {
    generation.current++;
    player.current?.close();
    player.current = undefined;
    if (wasPlaying.current) {
      wasPlaying.current = false;
      notifyPlayback.current?.(false);
    }
  }, []);

  function failed(request: number) {
    if (request !== generation.current) return;
    generation.current++;
    resumeOnFocus.current = false;
    player.current?.close();
    player.current = undefined;
    setPlayback('idle');
    setProblem('Sound couldn’t start. Try again.');
  }

  function start(sound: Sound) {
    const request = ++generation.current;
    resumeOnFocus.current = false;
    try {
      const next = player.current ??= playerFor(sound);
      next.volume((volume / 100) ** 2);
      setProblem(undefined);
      setPlayback('loading');
      void next.play().then(() => { if (request === generation.current) setPlayback('playing'); },
        () => failed(request));
    } catch { failed(request); }
  }

  function select(sound: Sound) {
    if (sound === selected) return;
    generation.current++;
    resumeOnFocus.current = false;
    player.current?.close();
    player.current = undefined;
    setSelected(sound);
    setProblem(undefined);
    if (active) start(sound);
    else setPlayback('idle');
  }

  // Suspend only the loop that was playing when a Pomodoro completed.
  // Keep its buffer and gain, including through the wait after a break.
  const previousPhase = useRef(phase);
  const followTimer = useEffectEvent(() => {
    const previous = previousPhase.current;
    previousPhase.current = phase;
    const loop = player.current;
    if (!loop) return;
    const suspend = previous === 'pomodoro' && phase === 'break' && active;
    const resume = phase === 'pomodoro' && resumeOnFocus.current;
    if (!suspend && !resume) return;
    resumeOnFocus.current = suspend;
    const request = ++generation.current;
    void (suspend ? loop.pause() : loop.play()).then(() => {
      if (request === generation.current) setPlayback(suspend ? 'waiting' : 'playing');
    }, () => failed(request));
  });
  useEffect(() => { followTimer(); }, [phase]);

  function transport() {
    if (!active) { start(selected); return; }
    const request = ++generation.current;
    resumeOnFocus.current = false;
    void player.current?.pause().catch(() => failed(request));
    setPlayback('idle');
  }

  const subtitle = playback === 'waiting' ? 'Resumes with focus'
    : playback === 'playing' ? 'Playing'
    : playback === 'loading' ? 'Starting…'
    : 'Focus sound';

  return (
    <section className="tray-sounds" id="tray-sounds" hidden={!expanded} data-playback={playback} aria-label="Focus sounds">
      <div className="tray-sound-player">
        <button className="tray-transport" type="button" aria-label={`${playback === 'playing' ? 'Pause' : playback === 'loading' ? 'Cancel loading' : 'Play'} ${SOUNDS[selected]}`} onClick={transport}>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="currentColor">
            <path d={active ? PAUSE_PATH : PLAY_PATH} />
          </svg>
        </button>
        <div className="tray-sound-title">
          <strong>{SOUNDS[selected]}</strong>
          <small>{subtitle}</small>
        </div>
        <div className="tray-volume-wrap">
          <div className="tray-volume-head" aria-hidden="true">
            <span>Volume</span>
            <span className="tray-volume-value">{volume}%</span>
          </div>
          <input
            className="tray-volume"
            type="range"
            aria-label="Sound volume"
            min={0}
            max={100}
            value={volume}
            style={{ '--volume': `${volume}%` } as CSSProperties}
            onChange={(event) => {
              const level = Number(event.target.value);
              setVolume(level);
              player.current?.volume((level / 100) ** 2);
            }}
          />
        </div>
      </div>
      <div className="tray-sound-controls" role="group" aria-label="Choose sound">
        {(Object.keys(SOUNDS) as Sound[]).map((sound) => (
          <button key={sound} type="button" className="tray-button tray-sound-chip" aria-pressed={selected === sound} onClick={() => select(sound)}>
            {SOUNDS[sound]}
          </button>
        ))}
      </div>
      {problem && <p className="tray-sound-error" role="status">{problem}</p>}
    </section>
  );
}
