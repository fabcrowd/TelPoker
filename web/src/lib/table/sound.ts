// Web Audio synthesis for the table (port of docs/design/prototype/sound.mjs; UI-DESIGN section 7). No audio files.
// The context is created by init(), called from a pointer or key press only. Sound is off by default.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let enabled = false;
const level = { volume: 0.6 };

const apply = (): void => {
  if (master) master.gain.value = enabled ? level.volume : 0;
};

function out(pan = 0): AudioNode {
  if (!ctx || !master) throw new Error("sound not ready");
  if (!ctx.createStereoPanner) return master;
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  p.connect(master);
  return p;
}

function envelope(dest: AudioNode, at: number, attack: number, hold: number, gain: number): GainNode {
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold);
  g.connect(dest);
  return g;
}

interface NoiseOpts { ms: number; type?: BiquadFilterType; f0: number; f1?: number; q?: number; gain?: number; pan?: number; delay?: number }

function noise({ ms, type = "bandpass", f0, f1, q = 1, gain = 0.3, pan = 0, delay = 0 }: NoiseOpts): void {
  const c = ctx!;
  const at = c.currentTime + delay;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const filter = c.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(f0, at);
  if (f1) filter.frequency.exponentialRampToValueAtTime(f1, at + ms / 1000);
  src.connect(filter);
  filter.connect(envelope(out(pan), at, 0.006, ms / 1000, gain));
  src.start(at, Math.random() * 0.5, ms / 1000 + 0.05);
}

interface ToneOpts { freq: number; ms: number; gain?: number; pan?: number; delay?: number; type?: OscillatorType; attack?: number }

function tone({ freq, ms, gain = 0.2, pan = 0, delay = 0, type = "sine", attack = 0.01 }: ToneOpts): void {
  const c = ctx!;
  const at = c.currentTime + delay;
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  osc.connect(envelope(out(pan), at, attack, ms / 1000, gain));
  osc.start(at);
  osc.stop(at + attack + ms / 1000 + 0.05);
}

function click(freq: number, delay: number, pan: number, gain = 0.28): void {
  noise({ ms: 25, f0: freq, q: 6, gain, pan, delay });
  tone({ freq: freq * 0.5, ms: 18, gain: gain * 0.5, pan, delay, type: "triangle", attack: 0.002 });
}

// Only a running context plays: sounds queued on a blocked one would all start together at the first click.
const ready = (): boolean => enabled && ctx !== null && ctx.state === "running" && noiseBuf !== null;

export const sound = {
  /** Creates the audio context. Call from a user gesture. */
  init(): void {
    if (ctx) {
      // A browser that still blocks sound rejects this; the next press asks again.
      ctx.resume?.()?.catch(() => undefined);
      return;
    }
    const Ctor = typeof window === "undefined" ? undefined : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      ctx = new Ctor();
    } catch {
      // No audio device, or too many open contexts: the table plays on without sound.
      return;
    }
    master = ctx.createGain();
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    apply();
  },
  setEnabled(on: boolean): void {
    enabled = on;
    apply();
  },
  isEnabled: (): boolean => enabled,
  card(pan = 0): void {
    if (ready()) noise({ ms: 60, f0: 3000, f1: 900, q: 1.2, gain: 0.34, pan });
  },
  /** bb: bet size in big blinds. Bigger bets sound lower and use more clicks (capped at four). */
  chips(bb: number, pan = 0): void {
    if (!ready()) return;
    const n = Math.max(2, Math.min(4, 2 + Math.floor(Math.log2(1 + bb / 6))));
    const base = 3400 - Math.min(1, bb / 60) * 1200;
    for (let i = 0; i < n; i++) click(base * (0.94 + Math.random() * 0.12), i * 0.03, pan);
  },
  check(pan = 0): void {
    if (!ready()) return;
    tone({ freq: 90, ms: 70, gain: 0.5, pan, attack: 0.004 });
    tone({ freq: 90, ms: 70, gain: 0.4, pan, delay: 0.11, attack: 0.004 });
  },
  fold(pan = 0): void {
    if (ready()) noise({ ms: 120, type: "lowpass", f0: 1400, f1: 400, gain: 0.22, pan });
  },
  turn(): void {
    if (!ready()) return;
    tone({ freq: 659.25, ms: 90, gain: 0.16 });
    tone({ freq: 880, ms: 90, gain: 0.16, delay: 0.09 });
  },
  /** One second of the player's last five. */
  tick(): void {
    if (ready()) tone({ freq: 1000, ms: 30, gain: 0.1, attack: 0.002 });
  },
  pot(big: boolean, pan = 0): void {
    if (!ready()) return;
    for (let i = 0; i < 8; i++) click(2200 + i * 190, i * 0.05, pan, 0.22);
    if (big) tone({ freq: 70, ms: 300, gain: 0.55, delay: 0.05, attack: 0.01 });
  },
  win(): void {
    if (!ready()) return;
    tone({ freq: 523.25, ms: 220, gain: 0.1, delay: 0.35 });
    tone({ freq: 783.99, ms: 380, gain: 0.1, delay: 0.5 });
  },
};
