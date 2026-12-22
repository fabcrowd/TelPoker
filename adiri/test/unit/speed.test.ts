import { describe, expect, it } from "vitest";
import type { ChainLog } from "../../src/table/auditTypes.js";
import { lineSplitter, parseTimingLine, speedEntries, speedLines, speedOf, type ServerHandTiming } from "../../src/table/browser/speed.js";

let block = 0n;
function log(name: string, handId: bigint, at: number, args: Record<string, unknown> = {}): ChainLog {
  block += 1n;
  return { name, blockNumber: block, logIndex: 0, transactionIndex: 0, txHash: `0x${block.toString(16).padStart(64, "0")}`, timestamp: BigInt(at), args: { handId, ...args } };
}

/** One hand: opened, started, the first player action, one more action, settled or voided. */
function hand(id: bigint, open: number, act: number, end: number, ends: "HandSettled" | "HandVoided" = "HandSettled"): ChainLog[] {
  return [log("HandOpened", id, open), log("HandStarted", id, open + 1), log("Acted", id, act, { timedOut: false }), log("Acted", id, act + 1, { timedOut: false }), log(ends, id, end)];
}

const server = (handId: string, seconds: number, txMs: number[]): ServerHandTiming => ({ handId, openToSettleSeconds: seconds, txMs });

describe("the server's timing lines", () => {
  const line = {
    level: "info", msg: "hand timing", table: 1, handId: "77", openToSettleSeconds: 12.5, txCount: 2,
    tx: [{ fn: "openHand", ms: 900, block: "10", blockTime: 1 }, { fn: "settle", ms: 1100, block: "11", blockTime: null }],
    outside: [{ fn: "buyIn", ms: 5000, block: "9", blockTime: 1 }], handsTimed: 1, medianHandSeconds: 12.5, medianTxMs: 900, p90TxMs: 1100,
  };

  it("reads the hand's own transactions, not the ones outside a hand", () => {
    expect(parseTimingLine(JSON.stringify(line))).toEqual({ handId: "77", openToSettleSeconds: 12.5, txMs: [900, 1100] });
  });

  it("ignores every other line", () => {
    expect(parseTimingLine("listening on 4200")).toBeNull();
    expect(parseTimingLine("{broken hand timing")).toBeNull();
    expect(parseTimingLine(JSON.stringify({ level: "info", msg: "other" }))).toBeNull();
    expect(parseTimingLine(JSON.stringify({ ...line, tx: "none" }))).toBeNull();
  });

  it("puts a line together that arrives in pieces", () => {
    const lines: string[] = [];
    const s = lineSplitter((l) => lines.push(l));
    s.push("one\ntw");
    s.push("o\r\nthr");
    expect(lines).toEqual(["one", "two"]);
    s.end();
    expect(lines).toEqual(["one", "two", "thr"]);
  });
});

describe("the speed of a session", () => {
  it("measures hands from block timestamps and transactions from the server's lines", () => {
    const logs = [...hand(1n, 100, 106, 112), ...hand(2n, 118, 124, 128), ...hand(3n, 140, 145, 150)];
    const report = speedOf({ mode: "fork", logs, server: [server("1", 12.4, [900, 1000, 1100]), server("2", 10.2, [800])] });
    expect(speedLines(report)).toEqual([
      "Speed:",
      "  [fork] hands timed: 3 (3 settled, 0 voided)",
      "  [fork] openHand to the next openHand: median 18 s, p90 22 s (2 samples, block timestamps)",
      "  [fork] openHand to settle: median 10 s (3 samples, block timestamps)",
      "  [fork] openHand to settle, as the server saw it: median 10.2 s (2 samples, server)",
      "  [fork] transaction sent to seen: median 900 ms, p90 1100 ms (4 samples, server)",
      "  [fork] transactions per hand: median 5, p90 5 (3 samples, hand events)",
      "  [fork] settle to the next hand's first player action: median 12 s (2 samples, block timestamps)",
    ]);
  });

  it("has no gap between hands in a session with one hand", () => {
    const text = speedLines(speedOf({ mode: "real", logs: hand(1n, 100, 106, 112), server: [server("1", 12, [900])] })).join("\n");
    expect(text).toContain("[real] hands timed: 1 (1 settled, 0 voided)");
    expect(text).toContain("[real] openHand to the next openHand: not available");
    expect(text).toContain("[real] settle to the next hand's first player action: not available");
    expect(text).toContain("[real] openHand to settle: median 12 s (1 sample, block timestamps)");
  });

  it("leaves a voided hand out of every duration: its wait is a timeout, not the table's speed", () => {
    const logs = [...hand(1n, 100, 106, 112), ...hand(2n, 118, 124, 300, "HandVoided"), ...hand(3n, 310, 315, 320)];
    const report = speedOf({ mode: "fork", logs, server: [] });
    expect(report).toMatchObject({ hands: 3, settled: 2, voided: 1 });
    expect(report.openToOpen).toEqual({ median: 18, p90: 18, samples: 1 });
    expect(report.openToSettle).toEqual({ median: 10, p90: 12, samples: 2 });
    expect(report.settleToAction).toEqual({ median: 12, p90: 12, samples: 1 });
    expect(report.txPerHand?.samples).toBe(2);
  });

  it("does not take a timeout for a player's action", () => {
    const first = hand(1n, 100, 106, 112);
    const next = [log("HandOpened", 2n, 120), log("Acted", 2n, 150, { timedOut: true }), log("Acted", 2n, 155, { timedOut: false })];
    expect(speedOf({ mode: "fork", logs: [...first, ...next], server: [] }).settleToAction?.median).toBe(43);
  });

  it("says not available for the server's fields when its lines are missing, and for everything without a chain", () => {
    const text = speedLines(speedOf({ mode: "fork", logs: hand(1n, 100, 106, 112), server: [] })).join("\n");
    expect(text).toContain("[fork] openHand to settle, as the server saw it: not available");
    expect(text).toContain("[fork] transaction sent to seen: not available");
    const nothing = speedLines(speedOf({ mode: "fork", logs: [], server: [] }));
    expect(nothing[1]).toBe("  [fork] hands timed: 0 (0 settled, 0 voided)");
    expect(nothing.slice(2).every((l) => l.endsWith("not available"))).toBe(true);
  });

  it("counts only the hands opened in this session of a resumed table", () => {
    const earlier = hand(1n, 100, 106, 112);
    const from = block + 1n;
    expect(speedOf({ mode: "real", logs: [...earlier, ...hand(2n, 900, 906, 912)], server: [], fromBlock: from })).toMatchObject({ hands: 1, openToOpen: null });
  });

  it("writes one results entry per number, each naming the mode", () => {
    const entries = speedEntries(speedOf({ mode: "fork", logs: hand(1n, 100, 106, 112), server: [] }), "2026-12-22T00:00:00.000Z");
    expect(entries.find((e) => e.id === "table.speed.openToSettle.median")).toMatchObject({ value: "12", unit: "s", sampleSize: 1 });
    expect(entries.find((e) => e.id === "table.speed.txSentToSeen.p90")).toMatchObject({ value: "not available" });
    expect(entries.every((e) => e.conditions.startsWith("fork"))).toBe(true);
  });
});
