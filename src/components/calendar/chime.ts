import type { ChimeMelody } from '../../lib/timer';

// Warm, musical acoustic chimes synthesized with Web Audio: soft filtered overtones, gentle
// harmonic bloom and a subtle resonant echo tail. No sound files or network requests.

export type ChimeCue = 'focus' | 'long-break' | 'rest';

interface NoteStep {
  /** Frequency in Hz. */
  freq: number;
  /** Offset from start, in seconds. */
  at: number;
  /** Decay tail, in seconds. */
  decay: number;
  /** Peak gain (0..1). */
  gain: number;
  /** Oscillator waveform. */
  type?: OscillatorType;
  /** Overtone partials as [multiplier, relativeGain]. */
  partials?: readonly (readonly [number, number])[];
  /** Optional stereo pan (-1..1). */
  pan?: number;
}

let context: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (typeof AudioContext === 'undefined') return undefined;
  context ??= new AudioContext();
  void context.resume().catch(() => undefined);
  return context;
}

/** Wakes the audio up from a click, so the chime can sound later when nothing is clicked. */
export function primeChime() {
  try {
    audio();
  } catch {
    // No audio here: the dial and banner still show the end.
  }
}

function playSteps(ctx: AudioContext, steps: readonly NoteStep[], cutoffHz = 4200, echoGain = 0.22) {
  const master = ctx.createGain();
  master.gain.value = 0.85;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoffHz;
  filter.Q.value = 0.7;

  // Soft two-tap resonant tail so notes bloom like a quiet wooden studio room.
  filter.connect(master);
  if (echoGain > 0) {
    for (const [delaySec, level] of [
      [0.19, echoGain],
      [0.39, echoGain * 0.45],
    ] as const) {
      const delay = ctx.createDelay(1);
      delay.delayTime.value = delaySec;
      const wet = ctx.createGain();
      wet.gain.value = level;
      filter.connect(delay).connect(wet).connect(master);
    }
  }
  master.connect(ctx.destination);

  const origin = ctx.currentTime + 0.03;
  for (const step of steps) {
    const startAt = origin + step.at;
    const partials = step.partials ?? [
      [1, 1],
      [2, 0.22],
      [3, 0.06],
    ];
    let target: AudioNode = filter;
    if (step.pan !== undefined && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = step.pan;
      panner.connect(filter);
      target = panner;
    }
    for (const [mult, rel] of partials) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = step.type ?? 'sine';
      osc.frequency.value = step.freq * mult;
      const peak = Math.max(0.0002, step.gain * rel);
      env.gain.setValueAtTime(0.0001, startAt);
      env.gain.exponentialRampToValueAtTime(peak, startAt + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, startAt + step.decay);
      osc.connect(env).connect(target);
      osc.start(startAt);
      osc.stop(startAt + step.decay + 0.08);
    }
  }
}

// Musical phrases keyed to each melody and cue.
// Focus / short break: gentle uplifting release.
// Long break: richer resolving cadence signaling a full cycle complete.
// Rest ended: crisp, clear, grounded return-to-focus motif.

const AURORA: Record<ChimeCue, readonly NoteStep[]> = {
  // Dreamy Cmaj9 celesta arpeggio (C5 - E5 - G5 - B5 - D6) + warm chord bloom.
  focus: [
    { freq: 523.25, at: 0.0, decay: 1.7, gain: 0.075, pan: -0.25 },
    { freq: 659.25, at: 0.14, decay: 1.8, gain: 0.072, pan: -0.1 },
    { freq: 783.99, at: 0.28, decay: 1.9, gain: 0.07, pan: 0.05 },
    { freq: 987.77, at: 0.42, decay: 2.1, gain: 0.068, pan: 0.18 },
    { freq: 1174.66, at: 0.58, decay: 2.4, gain: 0.065, pan: 0.25 },
    { freq: 523.25, at: 0.58, decay: 2.5, gain: 0.045, pan: -0.15 },
  ],
  // Celebratory full-cycle cadence ascending into E6 + G6 shimmer.
  'long-break': [
    { freq: 523.25, at: 0.0, decay: 1.8, gain: 0.075, pan: -0.3 },
    { freq: 659.25, at: 0.13, decay: 1.9, gain: 0.072, pan: -0.15 },
    { freq: 783.99, at: 0.26, decay: 2.0, gain: 0.07, pan: 0.0 },
    { freq: 987.77, at: 0.39, decay: 2.1, gain: 0.068, pan: 0.15 },
    { freq: 1318.51, at: 0.54, decay: 2.5, gain: 0.062, pan: 0.28 },
    { freq: 1567.98, at: 0.72, decay: 2.8, gain: 0.055, pan: 0.1 },
    { freq: 523.25, at: 0.72, decay: 2.8, gain: 0.05, pan: -0.1 },
  ],
  // Grounded fifth return (G4 - D5 - G5).
  rest: [
    { freq: 392.0, at: 0.0, decay: 1.2, gain: 0.07, pan: -0.1 },
    { freq: 587.33, at: 0.16, decay: 1.4, gain: 0.075, pan: 0.0 },
    { freq: 783.99, at: 0.32, decay: 1.7, gain: 0.07, pan: 0.12 },
  ],
};

const MARIMBA_PARTIALS = [
  [1, 1],
  [3.98, 0.14],
] as const;

const MARIMBA: Record<ChimeCue, readonly NoteStep[]> = {
  // Warm Fmaj7 wood-bar phrase (F4 - A4 - C5 - E5 - G5).
  focus: [
    { freq: 349.23, at: 0.0, decay: 0.9, gain: 0.1, type: 'triangle', partials: MARIMBA_PARTIALS, pan: -0.22 },
    { freq: 440.0, at: 0.14, decay: 0.95, gain: 0.095, type: 'triangle', partials: MARIMBA_PARTIALS, pan: -0.08 },
    { freq: 523.25, at: 0.28, decay: 1.05, gain: 0.092, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.08 },
    { freq: 659.25, at: 0.44, decay: 1.45, gain: 0.088, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.22 },
  ],
  'long-break': [
    { freq: 349.23, at: 0.0, decay: 0.95, gain: 0.1, type: 'triangle', partials: MARIMBA_PARTIALS, pan: -0.25 },
    { freq: 440.0, at: 0.13, decay: 1.0, gain: 0.095, type: 'triangle', partials: MARIMBA_PARTIALS, pan: -0.1 },
    { freq: 523.25, at: 0.26, decay: 1.1, gain: 0.092, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.05 },
    { freq: 659.25, at: 0.39, decay: 1.25, gain: 0.09, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.18 },
    { freq: 783.99, at: 0.56, decay: 1.75, gain: 0.086, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.26 },
    { freq: 523.25, at: 0.56, decay: 1.75, gain: 0.055, type: 'sine', partials: [[1, 1]], pan: -0.12 },
  ],
  rest: [
    { freq: 523.25, at: 0.0, decay: 0.85, gain: 0.09, type: 'triangle', partials: MARIMBA_PARTIALS, pan: -0.1 },
    { freq: 440.0, at: 0.16, decay: 0.9, gain: 0.085, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.0 },
    { freq: 587.33, at: 0.34, decay: 1.2, gain: 0.09, type: 'triangle', partials: MARIMBA_PARTIALS, pan: 0.12 },
  ],
};

const CHIME_PARTIALS = [
  [1, 1],
  [2.004, 0.26],
  [2.756, 0.09],
] as const;

const WIND_CHIME: Record<ChimeCue, readonly NoteStep[]> = {
  // Airy pentatonic cascade (E5 - A5 - B5 - D6 - E6).
  focus: [
    { freq: 659.25, at: 0.0, decay: 2.1, gain: 0.062, partials: CHIME_PARTIALS, pan: -0.3 },
    { freq: 880.0, at: 0.12, decay: 2.2, gain: 0.06, partials: CHIME_PARTIALS, pan: -0.1 },
    { freq: 987.77, at: 0.26, decay: 2.3, gain: 0.056, partials: CHIME_PARTIALS, pan: 0.12 },
    { freq: 1174.66, at: 0.38, decay: 2.4, gain: 0.052, partials: CHIME_PARTIALS, pan: 0.28 },
    { freq: 1318.51, at: 0.54, decay: 2.7, gain: 0.05, partials: CHIME_PARTIALS, pan: 0.05 },
  ],
  'long-break': [
    { freq: 659.25, at: 0.0, decay: 2.2, gain: 0.062, partials: CHIME_PARTIALS, pan: -0.35 },
    { freq: 880.0, at: 0.11, decay: 2.3, gain: 0.06, partials: CHIME_PARTIALS, pan: -0.18 },
    { freq: 987.77, at: 0.22, decay: 2.4, gain: 0.056, partials: CHIME_PARTIALS, pan: 0.0 },
    { freq: 1318.51, at: 0.35, decay: 2.5, gain: 0.054, partials: CHIME_PARTIALS, pan: 0.18 },
    { freq: 1479.98, at: 0.49, decay: 2.6, gain: 0.05, partials: CHIME_PARTIALS, pan: 0.34 },
    { freq: 1760.0, at: 0.66, decay: 3.0, gain: 0.044, partials: CHIME_PARTIALS, pan: 0.1 },
  ],
  rest: [
    { freq: 987.77, at: 0.0, decay: 1.6, gain: 0.055, partials: CHIME_PARTIALS, pan: 0.15 },
    { freq: 880.0, at: 0.18, decay: 1.7, gain: 0.055, partials: CHIME_PARTIALS, pan: -0.15 },
  ],
};

const BOWL_PARTIALS = [
  [1, 1],
  [1.004, 0.45],
  [2.76, 0.14],
] as const;

const ZEN_BOWL: Record<ChimeCue, readonly NoteStep[]> = {
  // Deep resonant singing bowl (C4 + subtle harmonic shimmer G4 / E5).
  focus: [
    { freq: 261.63, at: 0.0, decay: 3.4, gain: 0.095, partials: BOWL_PARTIALS, pan: 0 },
    { freq: 392.0, at: 0.24, decay: 3.0, gain: 0.05, partials: [[1, 1], [2.002, 0.18]], pan: 0.12 },
    { freq: 659.25, at: 0.52, decay: 2.6, gain: 0.036, partials: [[1, 1]], pan: -0.12 },
  ],
  'long-break': [
    { freq: 261.63, at: 0.0, decay: 3.8, gain: 0.1, partials: BOWL_PARTIALS, pan: -0.08 },
    { freq: 392.0, at: 0.25, decay: 3.4, gain: 0.058, partials: BOWL_PARTIALS, pan: 0.08 },
    { freq: 523.25, at: 0.55, decay: 3.2, gain: 0.048, partials: [[1, 1], [2.003, 0.15]], pan: 0 },
  ],
  rest: [
    { freq: 329.63, at: 0.0, decay: 2.6, gain: 0.085, partials: BOWL_PARTIALS, pan: 0 },
    { freq: 392.0, at: 0.28, decay: 2.2, gain: 0.055, partials: [[1, 1]], pan: 0.08 },
  ],
};

const CLASSIC_PARTIALS = [
  [1, 1],
  [2.01, 0.22],
] as const;

const CLASSIC: Record<ChimeCue, readonly NoteStep[]> = {
  focus: [
    { freq: 659.25, at: 0.0, decay: 1.9, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 880.0, at: 0.17, decay: 1.9, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 1318.5, at: 0.34, decay: 1.9, gain: 0.08, partials: CLASSIC_PARTIALS },
  ],
  'long-break': [
    { freq: 659.25, at: 0.0, decay: 2.0, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 880.0, at: 0.16, decay: 2.0, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 1318.5, at: 0.32, decay: 2.2, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 1760.0, at: 0.5, decay: 2.4, gain: 0.068, partials: CLASSIC_PARTIALS },
  ],
  rest: [
    { freq: 880.0, at: 0.0, decay: 1.9, gain: 0.08, partials: CLASSIC_PARTIALS },
    { freq: 659.25, at: 0.17, decay: 1.9, gain: 0.08, partials: CLASSIC_PARTIALS },
  ],
};

const MELODIES: Record<Exclude<ChimeMelody, 'silent'>, { cues: Record<ChimeCue, readonly NoteStep[]>; cutoff: number; echo: number }> = {
  aurora: { cues: AURORA, cutoff: 4800, echo: 0.24 },
  marimba: { cues: MARIMBA, cutoff: 2600, echo: 0.16 },
  'wind-chime': { cues: WIND_CHIME, cutoff: 5600, echo: 0.28 },
  'zen-bowl': { cues: ZEN_BOWL, cutoff: 2200, echo: 0.2 },
  classic: { cues: CLASSIC, cutoff: 4200, echo: 0.12 },
};

export function chime(kind: ChimeCue, melody: ChimeMelody = 'aurora') {
  if (melody === 'silent') return;
  try {
    const ctx = audio();
    if (!ctx) return;
    const preset = MELODIES[melody] ?? MELODIES.aurora;
    playSteps(ctx, preset.cues[kind], preset.cutoff, preset.echo);
  } catch {
    // Silence rather than a crash.
  }
}

/** Auditions a melody immediately from a user click in Pomodoro settings. */
export function previewMelody(melody: ChimeMelody, cue: ChimeCue = 'focus') {
  primeChime();
  chime(cue, melody);
}
