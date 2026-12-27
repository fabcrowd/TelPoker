import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const farDeadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const opened = (s: Scenario): number => s.ledger.core.sent.filter((k) => k === "openHand").length;
/** Milliseconds from the first settle call to the second openHand call, as the fake ledger saw them. */
function gapBetweenHands(s: Scenario): number {
  const { sent, sentAt } = s.ledger.core;
  const settle = sent.indexOf("settle");
  const second = sent.indexOf("openHand", sent.indexOf("openHand") + 1);
  expect(settle).toBeGreaterThan(-1);
  expect(second).toBeGreaterThan(settle);
  return (sentAt[second] as number) - (sentAt[settle] as number);
}
const three = [
  { seat: 0, stack: 500n },
  { seat: 1, stack: 500n },
  { seat: 2, stack: 500n },
];

describe("TableLoop hand gap", () => {
  it("does not send the next openHand before handGapMs has passed after a settled hand", async () => {
    const s = (current = setup(three, { handGapMs: 500 }));
    await s.loop.start();
    await until(() => opened(s) >= 2, "the second hand to open");
    expect(gapBetweenHands(s)).toBeGreaterThanOrEqual(500);
    // While waiting, the public state shows no hand and the last result.
    const between = s.sink.publicLog.filter((m) => m.type === "state" && m.state.hand === null && m.state.lastResult !== null);
    expect(between.length).toBeGreaterThan(0);
  });

  it("counts the gap from the settle: the reads, the sweep and the key checks run inside it, the key checks side by side", async () => {
    const s = setup(three, { handGapMs: 700, sweepEveryRakedHands: 1, config: { handFee: 1n } });
    current = s;
    const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    const { ledger } = s;
    const realLoad = ledger.loadTable.bind(ledger);
    ledger.loadTable = async () => {
      await pause(30);
      return realLoad();
    };
    const realKey = ledger.activeSessionKey.bind(ledger);
    let reading = 0;
    let most = 0;
    ledger.activeSessionKey = async (owner) => {
      most = Math.max(most, ++reading);
      await pause(100);
      reading -= 1;
      return realKey(owner);
    };
    // Nobody has this table on screen, so nobody is waited for to show or muck: the gap alone is measured.
    s.sink.isWatching = () => false;
    await s.loop.start();
    await until(() => opened(s) >= 2, "the second hand to open");
    const { sent } = ledger.core;
    expect(sent.slice(sent.indexOf("settle"), sent.lastIndexOf("openHand"))).toContain("claimHandFees");
    expect(most).toBe(3);
    // The work takes about 250 ms. Added to the gap it would open past 900 ms; inside it, right at the gap's end.
    expect(gapBetweenHands(s)).toBeGreaterThanOrEqual(700);
    expect(gapBetweenHands(s)).toBeLessThan(850);
  });

  it("does not open for a seat whose player went offline during the gap", async () => {
    // A gap far longer than a busy machine can stall, so that the player is always offline before it ends.
    const s = (current = setup(three.slice(0, 2), { handGapMs: 3_000 }));
    s.sink.isWatching = () => false;
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    (s.players[1] as { online: boolean }).online = false;
    await until(() => s.loop.status === "idle", "the loop to stop after the gap", 15_000);
    expect(opened(s)).toBe(1);
  }, 30_000);

  it("control: with handGapMs 0 the next openHand follows the settle closely", async () => {
    const s = (current = setup(three, { handGapMs: 0 }));
    await s.loop.start();
    await until(() => opened(s) >= 2, "the second hand to open");
    expect(gapBetweenHands(s)).toBeLessThan(300);
  });

  it("opens the next hand at once after a void", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n },
        { seat: 2, stack: 500n, silentSeed: true },
      ],
      { seedWaitMs: 80, handGapMs: 30_000, config: { seedTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.sink.results().some((r) => r.voided), "the void");
    await until(() => opened(s) >= 2, "the next hand after the void", 3_000);
    expect(s.sink.results().find((r) => r.voided)?.voided).toBe(true);
  });

  it("carries out a leave requested during the gap before the next hand opens", async () => {
    const s = (current = setup(three, { handGapMs: 600 }));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const carol = s.players[2];
    if (carol === undefined) throw new Error("players");
    expect(opened(s)).toBe(1);
    const reply = await s.loop.requestLeave(carol.address, { type: "leave", table: 1, nonce: "1", deadline: farDeadline(), signature: SIG });
    expect(reply).toEqual({ ok: true });
    await until(() => opened(s) >= 2, "the second hand to open");
    const sent = s.ledger.core.sent;
    expect(sent.indexOf("requestLeave")).toBeGreaterThan(-1);
    expect(sent.indexOf("requestLeave")).toBeLessThan(sent.lastIndexOf("openHand"));
    expect(s.ledger.core.seats.has(2)).toBe(false);
    expect(s.ledger.core.halted).toBeNull();
  });

  it("ends the gap at once on stop", async () => {
    const s = (current = setup(three, { handGapMs: 60_000 }));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const started = Date.now();
    await s.loop.stop();
    current = null;
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(opened(s)).toBe(1);
  });
});
