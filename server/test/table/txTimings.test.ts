import { afterEach, describe, expect, it } from "vitest";
import { TxTimings, type HandTimingLine, type TxTiming } from "../../src/table/txTimings";
import { FakeLedger } from "./fakeLedger";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const tx = (kind: TxTiming["kind"], handId: bigint | null, sentAtMs: number, seenAtMs: number): TxTiming => ({
  kind, handId, sentAtMs, seenAtMs, blockNumber: BigInt(sentAtMs), blockTimestamp: 1_800_000_000,
});

describe("TxTimings", () => {
  it("sums up a hand from openHand's send to settle's receipt, with the calls outside hands since the last line", () => {
    const t = new TxTimings();
    t.record(tx("buyIn", null, 0, 900));
    t.record(tx("openHand", 5n, 1_000, 3_000));
    t.record(tx("act", 5n, 4_000, 7_000));
    t.record(tx("settle", 5n, 8_000, 12_500));
    expect(t.finish(1, 5n)).toEqual({
      table: 1, handId: "5", openToSettleSeconds: 11.5, txCount: 3,
      tx: [
        { fn: "openHand", ms: 2_000, block: "1000", blockTime: 1_800_000_000 },
        { fn: "act", ms: 3_000, block: "4000", blockTime: 1_800_000_000 },
        { fn: "settle", ms: 4_500, block: "8000", blockTime: 1_800_000_000 },
      ],
      outside: [{ fn: "buyIn", ms: 900, block: "0", blockTime: 1_800_000_000 }],
      handsTimed: 1, medianHandSeconds: 11.5, medianTxMs: 3_000, p90TxMs: 4_500,
    });
    t.record(tx("openHand", 6n, 20_000, 21_000));
    expect(t.finish(1, 6n)).toMatchObject({ outside: [], handsTimed: 2, medianHandSeconds: 1, medianTxMs: 2_000 });
    // Another table's figures are its own.
    t.record(tx("openHand", 7n, 0, 100));
    expect(t.finish(2, 7n)).toMatchObject({ handsTimed: 1, medianTxMs: 100 });
    expect(t.finish(1, 5n)).toBeNull();
  });

  it("remembers the last 100 hands only", () => {
    const t = new TxTimings();
    let last: HandTimingLine | null = null;
    for (let i = 1n; i <= 150n; i++) {
      t.record(tx("openHand", i, 0, 100));
      last = t.finish(1, i);
    }
    expect(last?.handsTimed).toBe(100);
    for (let i = 1_000n; i <= 1_150n; i++) t.record(tx("openHand", i, 0, 100));
    expect(t.finish(1, 1_000n)).toBeNull();
    expect(t.finish(1, 1_150n)).not.toBeNull();
  });
});

describe("the per-hand log line", () => {
  it("is written once at settle, with every transaction of the hand and no seed or card material", async () => {
    const lines: { obj: object; msg: string }[] = [];
    const ledger = new FakeLedger();
    ledger.timings = new TxTimings();
    const quiet = (): void => undefined;
    const s = (current = setup(
      [{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }],
      { handGapMs: 5_000 },
      ledger,
      { info: (obj, msg) => lines.push({ obj, msg }), warn: quiet, error: quiet },
    ));
    await s.loop.start();
    await until(() => lines.length >= 1, "the line");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.msg).toBe("hand timing");
    const line = lines[0]?.obj as HandTimingLine;
    expect(line.tx.map((x) => x.fn)).toEqual(ledger.core.sent);
    expect(line.tx.slice(0, 5).map((x) => x.fn)).toEqual(["openHand", "startHand", "postBlind", "postBlind", "dealStreet"]);
    expect(line.tx.at(-1)?.fn).toBe("settle");
    expect(JSON.stringify(line)).not.toMatch(/0x|[0-9a-f]{40}/);
  });
});
