import { Phase } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { perform, type ActEnv } from "../../src/table/browser/act.js";
import type { ChainReader } from "../../src/table/browser/chainView.js";
import type { Player } from "../../src/table/browser/player.js";
import type { PageSnap } from "../../src/table/browser/snapshot.js";

const HAND = 7n;
/** Far below the 90 s (fork) and 10 min (real) limits of the waits in `perform`. */
const QUICK_MS = 3_000;

interface Chain {
  phase: number;
  nextSeq: number;
  open: bigint;
  /** The Acted events of the hand, by sequence number. */
  acted: { seq: number; timedOut: boolean }[];
}

/** A page whose Check button changes the chain when it is clicked, and a reader that answers from the same state. The bar stays up unless the click takes it away. */
function table(start: Partial<Chain>, onClick: (chain: Chain) => void, { barStays = false, button = true }: { barStays?: boolean; button?: boolean } = {}) {
  const chain: Chain = { phase: Phase.Betting, nextSeq: 3, open: HAND, acted: [], ...start };
  const missed: string[] = [];
  const latenciesMs: number[] = [];
  let clicks = 0;
  const check = {
    count: async () => (button ? 1 : 0),
    isEnabled: async () => true,
    click: async () => {
      clicks += 1;
      onClick(chain);
    },
  };
  const page = {
    getByTestId: () => check,
    locator: () => ({ count: async () => 0 }),
    evaluate: async () => ({ bar: { fold: false, check: clicks === 0 || barStays, call: false } }),
  };
  const readContract = async ({ functionName }: { functionName: string }): Promise<unknown> =>
    functionName === "openHandOf" ? chain.open : [chain.phase, 1, 0, 0n, chain.nextSeq];
  let eventReads = 0;
  const getBlockNumber = async (): Promise<bigint> => {
    eventReads += 1;
    return 5_000n;
  };
  const getContractEvents = async (): Promise<unknown[]> => {
    eventReads += 1;
    return chain.acted.map((args) => ({ args }));
  };
  const reader = { client: { readContract, getBlockNumber, getContractEvents }, deployment: { ledger: "0x", table: 1, deploymentBlock: 1n } } as unknown as ChainReader;
  const env: ActEnv = { reader, bigBlind: 1n, handId: HAND, seat: 0, latenciesMs, rng: () => 0, onMissed: (why) => missed.push(why) };
  const snap = { bar: { fold: false, check: true, call: false, raise: false, raiseHint: null } } as unknown as PageSnap;
  const player = { mode: "real", label: "player0", page } as unknown as Player;
  return { run: () => perform(player, { kind: "check" }, snap, env), clicks: () => clicks, eventReads: () => eventReads, missed, latenciesMs, chain };
}

describe("a click that may come too late for its hand", () => {
  it.each([["Settled", Phase.Settled], ["Voided", Phase.Voided]])("gives up at once when the hand is %s after the click", async (_name, phase) => {
    const t = table({}, (c) => void Object.assign(c, { phase, open: 0n }), { barStays: true });
    expect(await t.run()).toBe(false);
    expect(t.clicks()).toBe(1);
    expect(t.missed).toEqual(["the hand had already ended"]);
    expect(t.latenciesMs).toEqual([]);
  }, QUICK_MS);

  it("gives up at once when the chain shows another hand open", async () => {
    const t = table({}, (c) => void (c.open = HAND + 1n), { barStays: true });
    expect(await t.run()).toBe(false);
    expect(t.missed).toEqual(["the hand had already ended"]);
  }, QUICK_MS);

  it("does not click when the hand has already ended", async () => {
    const t = table({ phase: Phase.Settled, open: 0n }, () => undefined);
    expect(await t.run()).toBe(false);
    expect(t.clicks()).toBe(0);
    expect(t.missed).toEqual(["the hand had already ended"]);
  }, QUICK_MS);

  it("stops waiting for a button that left the page when the hand ends", async () => {
    const t = table({}, () => undefined, { button: false });
    setTimeout(() => void Object.assign(t.chain, { phase: Phase.Settled, open: 0n }), 300);
    expect(await t.run()).toBe(false);
    expect(t.clicks()).toBe(0);
    expect(t.missed).toEqual(["the hand had already ended"]);
  }, QUICK_MS);

  it("returns true when the chain takes the action", async () => {
    const t = table({}, (c) => void (c.nextSeq += 1));
    expect(await t.run()).toBe(true);
    expect(t.missed).toEqual([]);
    expect(t.latenciesMs).toHaveLength(1);
  }, QUICK_MS);

  it("is not applied when the turn was timed out first, at a cost of two reads", async () => {
    const t = table({ acted: [{ seq: 2, timedOut: false }] }, (c) => void Object.assign(c, { nextSeq: 4, acted: [...c.acted, { seq: 3, timedOut: true }] }));
    expect(await t.run()).toBe(false);
    expect(t.missed).toEqual(["the turn was timed out first"]);
    expect(t.latenciesMs).toEqual([]);
    expect(t.eventReads()).toBeLessThanOrEqual(2);
  }, QUICK_MS);

  it("is applied when the timeout in the logs is of another turn", async () => {
    const t = table({ acted: [{ seq: 2, timedOut: true }] }, (c) => void Object.assign(c, { nextSeq: 5, acted: [...c.acted, { seq: 3, timedOut: false }, { seq: 4, timedOut: true }] }));
    expect(await t.run()).toBe(true);
    expect(t.missed).toEqual([]);
    expect(t.latenciesMs).toHaveLength(1);
  }, QUICK_MS);

  it("returns true for an action that ended the hand, without waiting for a bar that stays up", async () => {
    const t = table({}, (c) => void Object.assign(c, { nextSeq: c.nextSeq + 1, phase: Phase.Settled, open: 0n }), { barStays: true });
    expect(await t.run()).toBe(true);
    expect(t.missed).toEqual([]);
  }, QUICK_MS);
});
