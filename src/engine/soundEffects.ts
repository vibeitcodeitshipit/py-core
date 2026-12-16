// Gentle synth sound effects via the Web Audio API (no audio files).
// Everything is quiet, short, and soft-edged. The on/off choice is saved in localStorage.

const STORAGE_KEY = 'py-core-sound';
const MASTER_GAIN = 0.12;

type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = readEnabled();
const listeners = new Set<() => void>();

function readEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function isSoundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the setting just won't persist.
  }
  listeners.forEach((fn) => fn());
  if (on) playClick();
}

export function subscribeSound(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Creates the audio graph lazily, on the first sound (which always follows a user gesture). */
function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (!enabled) return null;
  if (!ctx) {
    const Ctor: AudioCtor | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      // A gentle low-pass keeps every tone soft.
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2400;
      master.connect(filter).connect(ctx.destination);
    } catch {
      ctx = null;
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return { ctx, out: master! };
}

/** One soft enveloped tone. `start` and `duration` are in seconds from now. */
function tone(freq: number, start: number, duration: number, opts: { type?: OscillatorType; level?: number } = {}) {
  const a = audio();
  if (!a) return;
  const t0 = a.ctx.currentTime + start;
  const osc = a.ctx.createOscillator();
  const env = a.ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  const peak = opts.level ?? 0.6;
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(env).connect(a.out);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/** Soft tick for pressing Run. */
export function playClick(): void {
  tone(1150, 0, 0.045, { type: 'triangle', level: 0.35 });
}

/** Clean ascending two-note chime (a fifth apart) for a pass or a purchase. */
export function playSuccess(): void {
  tone(659.25, 0, 0.18, { level: 0.55 }); // E5
  tone(987.77, 0.1, 0.32, { level: 0.5 }); // B5
}

/** Low, muted double pulse for an error. Never harsh. */
export function playError(): void {
  tone(196, 0, 0.11, { type: 'sine', level: 0.6 }); // G3
  tone(174.61, 0.15, 0.14, { type: 'sine', level: 0.5 }); // F3
}
