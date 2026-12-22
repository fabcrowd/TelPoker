// Web Audio synthesis for the table (UI-DESIGN section 7). No audio files.
// The context is created by init(), which app.mjs calls from the first pointerdown or keydown only.

let ctx = null;
let master = null;
let noiseBuf = null;
const level = { volume: 0.6, muted: false };

function apply() {
  if (master) master.gain.value = level.muted ? 0 : level.volume;
}

function out(pan) {
  if (!ctx.createStereoPanner) return master;
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan || 0));
  p.connect(master);
  return p;
}

function envelope(dest, at, attack, hold, gain) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold);
  g.connect(dest);
  return g;
}

function noise({ ms, type = 'bandpass', f0, f1, q = 1, gain = 0.3, pan = 0, delay = 0 }) {
  const at = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(f0, at);
  if (f1) filter.frequency.exponentialRampToValueAtTime(f1, at + ms / 1000);
  src.connect(filter);
  filter.connect(envelope(out(pan), at, 0.006, ms / 1000, gain));
  src.start(at, Math.random() * 0.5, ms / 1000 + 0.05);
}

function tone({ freq, ms, gain = 0.2, pan = 0, delay = 0, type = 'sine', attack = 0.01 }) {
  const at = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  osc.connect(envelope(out(pan), at, attack, ms / 1000, gain));
  osc.start(at);
  osc.stop(at + attack + ms / 1000 + 0.05);
}

function click(freq, delay, pan, gain = 0.28) {
  noise({ ms: 25, f0: freq, q: 6, gain, pan, delay });
  tone({ freq: freq * 0.5, ms: 18, gain: gain * 0.5, pan, delay, type: 'triangle', attack: 0.002 });
}

const ready = () => Boolean(ctx) && ctx.state !== 'closed';

// Room tone: a very quiet bed of low, filtered noise plus sparse, soft, distant chip clicks.
// Both go through the master gain, so they follow the volume and the mute.
const ROOM_BED_GAIN = 0.035;
const ROOM_BED_SECONDS = 6;
const ROOM_CLICK_GAIN = 0.05;
const ROOM_CLICK_MIN_S = 2.5;
const ROOM_CLICK_SPREAD_S = 5.5;
const room = { wanted: true, bed: null, timer: 0 };

function roomBedBuffer() {
  const buf = ctx.createBuffer(1, ctx.sampleRate * ROOM_BED_SECONDS, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    last = (last + 0.03 * (Math.random() * 2 - 1)) / 1.03;
    data[i] = last * 6;
  }
  return buf;
}

function roomClick() {
  const clicks = Math.random() < 0.4 ? 2 : 1;
  const pan = Math.random() * 1.6 - 0.8;
  for (let i = 0; i < clicks; i++) noise({ ms: 26, f0: 1400 + Math.random() * 900, q: 4, gain: ROOM_CLICK_GAIN, pan, delay: i * 0.05 });
}

function scheduleRoomClick() {
  room.timer = setTimeout(() => {
    if (!room.bed) return;
    roomClick();
    scheduleRoomClick();
  }, (ROOM_CLICK_MIN_S + Math.random() * ROOM_CLICK_SPREAD_S) * 1000);
}

function startRoom() {
  if (!ready() || room.bed) return;
  const src = ctx.createBufferSource();
  src.buffer = roomBedBuffer();
  src.loop = true;
  const high = ctx.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.value = 90;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 650;
  const gain = ctx.createGain();
  gain.gain.value = ROOM_BED_GAIN;
  src.connect(high);
  high.connect(low);
  low.connect(gain);
  gain.connect(master);
  src.start();
  room.bed = src;
  scheduleRoomClick();
}

function stopRoom() {
  clearTimeout(room.timer);
  if (room.bed) {
    try { room.bed.stop(); } catch { /* already stopped */ }
    room.bed = null;
  }
}

export const sound = {
  init() {
    if (ctx) {
      ctx.resume?.();
      return;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
    master = ctx.createGain();
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    apply();
    if (room.wanted) startRoom();
  },
  room(on) {
    room.wanted = on;
    if (on) startRoom(); else stopRoom();
  },
  set(volume, muted) {
    level.volume = volume;
    level.muted = muted;
    apply();
  },
  isMuted: () => level.muted,
  card(pan) {
    if (ready()) noise({ ms: 60, f0: 3000, f1: 900, q: 1.2, gain: 0.34, pan });
  },
  // bb: bet size in big blinds. Bigger bets sound lower and use more clicks (capped at four).
  chips(bb, pan) {
    if (!ready()) return;
    const n = Math.max(2, Math.min(4, 2 + Math.floor(Math.log2(1 + bb / 6))));
    const base = 3400 - Math.min(1, bb / 60) * 1200;
    for (let i = 0; i < n; i++) click(base * (0.94 + Math.random() * 0.12), i * 0.03, pan);
  },
  check(pan) {
    if (!ready()) return;
    tone({ freq: 90, ms: 70, gain: 0.5, pan, attack: 0.004 });
    tone({ freq: 90, ms: 70, gain: 0.4, pan, delay: 0.11, attack: 0.004 });
  },
  fold(pan) {
    if (ready()) noise({ ms: 120, type: 'lowpass', f0: 1400, f1: 400, gain: 0.22, pan });
  },
  turn() {
    if (!ready()) return;
    tone({ freq: 659.25, ms: 90, gain: 0.16 });
    tone({ freq: 880, ms: 90, gain: 0.16, delay: 0.09 });
  },
  tick() {
    if (ready()) tone({ freq: 1000, ms: 30, gain: 0.1, attack: 0.002 });
  },
  pot(big, pan) {
    if (!ready()) return;
    for (let i = 0; i < 8; i++) click(2200 + i * 190, i * 0.05, pan, 0.22);
    if (big) tone({ freq: 70, ms: 300, gain: 0.55, delay: 0.05, attack: 0.01 });
  },
  win() {
    if (!ready()) return;
    tone({ freq: 523.25, ms: 220, gain: 0.1, delay: 0.35 });
    tone({ freq: 783.99, ms: 380, gain: 0.1, delay: 0.5 });
  },
};
