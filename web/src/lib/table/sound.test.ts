import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pans: number[] = [];
const tones: number[] = [];
let state: AudioContextState = "running";

const param = () => ({ value: 0, setValueAtTime(v: number): void { this.value = v; }, exponentialRampToValueAtTime(): void {} });
const node = () => ({ connect(): void {}, gain: param(), frequency: param(), Q: param(), type: "", buffer: null, start(): void {}, stop(): void {} });

class FakeAudioContext {
  currentTime = 0;
  sampleRate = 10;
  destination = {};
  get state(): AudioContextState { return state; }
  resume = (): Promise<void> => Promise.resolve();
  createGain = node;
  createBiquadFilter = node;
  createBufferSource = node;
  createBuffer = () => ({ getChannelData: () => new Float32Array(10) });
  createOscillator() {
    const osc = node();
    osc.frequency.setValueAtTime = (v: number) => void tones.push(v);
    return osc;
  }
  createStereoPanner() {
    return { connect(): void {}, pan: { set value(v: number) { pans.push(v); } } };
  }
}

const load = async () => (await import("./sound")).sound;

beforeEach(() => {
  vi.resetModules();
  pans.length = 0;
  tones.length = 0;
  state = "running";
});
afterEach(() => vi.unstubAllGlobals());

describe("table sounds", () => {
  it("ticks at 1 kHz in the centre and pans a seat's sound", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const sound = await load();
    sound.setEnabled(true);
    sound.init();
    sound.tick();
    expect(tones).toEqual([1000]);
    expect(pans).toEqual([0]);
    sound.fold(-0.6);
    expect(pans).toEqual([0, -0.6]);
  });
  it("plays nothing while off, or while the browser still blocks the context", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const sound = await load();
    sound.init();
    sound.tick();
    sound.setEnabled(true);
    state = "suspended";
    sound.tick();
    expect(tones).toEqual([]);
  });
  it("stays silent and never throws without a usable AudioContext", async () => {
    for (const Ctor of [undefined, class { constructor() { throw new Error("no audio device"); } }]) {
      vi.stubGlobal("AudioContext", Ctor);
      const sound = await load();
      sound.setEnabled(true);
      expect(() => { sound.init(); sound.tick(); sound.pot(true); }).not.toThrow();
      vi.resetModules();
    }
  });
});
