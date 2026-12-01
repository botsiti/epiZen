import { focusRecording } from '../lib/api';
import { useEffect, useRef, useState } from 'react';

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
  pause: () => void;
  volume: (value: number) => void;
  close: () => void;
}

function playerFor(sound: Sound, failed: () => void): Player {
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
      pause: () => { void context.suspend().catch(failed); },
      volume: (value) => gain.gain.setTargetAtTime(value, context.currentTime, 0.03),
      close,
    };
  } catch (error) { close(); throw error; }
}

/** Hiding the sound controls leaves the player alive. Changing vault or disabling sound disposes it. */
export function FocusSound({ expanded }: { expanded: boolean }) {
  const player = useRef<Player>(undefined);
  const generation = useRef(0);
  const [selected, setSelected] = useState<Sound>('brown');
  const [playback, setPlayback] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [problem, setProblem] = useState<string>();
  const [volume, setVolume] = useState(35);
  useEffect(() => () => { generation.current++; player.current?.close(); player.current = undefined; }, []);

  function start(sound: Sound) {
    const request = ++generation.current;
    let next = player.current;
    const failed = () => {
      if (request !== generation.current && (!next || player.current !== next)) return;
      generation.current++;
      player.current?.close();
      player.current = undefined;
      setPlayback('idle');
      setProblem('Sound couldn’t start. Try again.');
    };
    try {
      next ??= playerFor(sound, failed);
      player.current = next;
      next.volume((volume / 100) ** 2);
      setProblem(undefined);
      setPlayback('loading');
      void next.play().then(() => { if (request === generation.current) setPlayback('playing'); },
        () => { if (request === generation.current) failed(); });
    } catch { failed(); }
  }

  function select(sound: Sound) {
    if (sound === selected) return;
    generation.current++;
    player.current?.close();
    player.current = undefined;
    setSelected(sound);
    setProblem(undefined);
    if (playback !== 'idle') start(sound);
  }

  function transport() {
    if (playback === 'idle') { start(selected); return; }
    generation.current++;
    player.current?.pause();
    setPlayback('idle');
  }

  return (
    <section className="tray-sounds" id="tray-sounds" hidden={!expanded} aria-label="Focus sounds">
      <div className="tray-sound-player">
        <button className="tray-transport" type="button" aria-label={`${playback === 'playing' ? 'Pause' : playback === 'loading' ? 'Cancel loading' : 'Play'} ${SOUNDS[selected]}`} onClick={transport}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="currentColor">
            <path d={playback !== 'idle' ? 'M5 3h4v14H5z M12 3h4v14h-4z' : 'M5 3l12 7-12 7z'} />
          </svg>
        </button>
        <div><small>Focus sound</small><strong>{SOUNDS[selected]}</strong></div>
        <label className="tray-volume-label">Volume
          <input className="tray-volume" type="range" aria-label="Sound volume" min={0} max={100} value={volume}
            onChange={(event) => { const level = Number(event.target.value); setVolume(level); player.current?.volume((level / 100) ** 2); }} />
        </label>
      </div>
      <div className="tray-sound-controls" role="group" aria-label="Choose sound">
        {(Object.keys(SOUNDS) as Sound[]).map((sound) => <button key={sound} type="button" className="tray-button"
          aria-pressed={selected === sound} onClick={() => select(sound)}>{SOUNDS[sound]}</button>)}
      </div>
      {problem && <p className="tray-sound-error" role="status">{problem}</p>}
    </section>
  );
}
