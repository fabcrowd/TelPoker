import { describe, expect, it } from "vitest";
import { cleanStops, isServing, stackSettings, type Readiness } from "../../src/launch/dockerStack.js";
import { handSteps, timedOutLine, timedOutTurns } from "../../src/launch/handStory.js";
import type { ChainLog } from "../../src/table/auditTypes.js";

let index = 0;
const log = (name: string, seconds: number, args: Record<string, unknown> = {}): ChainLog => ({
  name, blockNumber: BigInt(seconds), logIndex: index++, transactionIndex: 0, txHash: "0x00", timestamp: BigInt(seconds), args: { handId: 7n, ...args },
});
const timeout = (seconds: number, seat: number): ChainLog => log("Acted", seconds, { seat, timedOut: true });
const leave = (seconds: number, seat: number): ChainLog => log("LeaveRequested", seconds, { handId: undefined, seat });

describe("a turn that a timeout ended", () => {
  it("is explained by a leave during the hand, however short the wait", () => {
    const [turn] = timedOutTurns([log("HandOpened", 100), leave(103, 1), timeout(104, 1)], 45);
    expect(turn).toEqual({ handId: "7", seat: 1, waited: 4, why: "leaving" });
    expect(timedOutLine(turn as NonNullable<typeof turn>)).toMatch(/had asked to leave/);
  });

  it("is explained by the act clock from the hand's last step", () => {
    const logs = [log("HandOpened", 100), log("Acted", 110, { seat: 0, timedOut: false }), timeout(155, 1)];
    expect(timedOutTurns(logs, 45)).toEqual([{ handId: "7", seat: 1, waited: 45, why: "clock" }]);
    expect(timedOutTurns(logs, 46)[0]?.why).toBe("unexplained");
  });

  it("is not explained by another seat's leave, a later one, or one before the hand", () => {
    expect(timedOutTurns([leave(90, 1), log("HandOpened", 100), leave(101, 0), timeout(104, 1), leave(105, 1)], 45)[0]?.why).toBe("unexplained");
  });

  it("sorts the events by their place on the chain and leaves played turns out", () => {
    expect(timedOutTurns([timeout(104, 1), leave(103, 1), log("HandOpened", 100)], 45)[0]?.why).toBe("leaving");
    expect(timedOutTurns([log("HandOpened", 100), log("Acted", 101, { seat: 0, timedOut: false })], 45)).toEqual([]);
  });
});

describe("the steps of a hand", () => {
  it("are the hand's own events from the given second on", () => {
    const logs = [log("HandOpened", 100), timeout(150, 1), log("HandOpened", 160, { handId: 8n }), log("HandVoided", 215, { reason: 1 })];
    expect(handSteps(logs, "7", 120)).toEqual(["+30 s turn of seat 1 timed out", "+95 s voided, reason 1"]);
  });
});

describe("the container stack", () => {
  const body: Readiness = { ok: true, database: true, tables: [{ table: 1, state: "running" }], relayerAddress: null, relayerBalanceWei: null, relayerLow: false };

  it("serves only with a 200 and the table running", () => {
    expect(isServing(200, body)).toBe(true);
    expect(isServing(503, body)).toBe(false);
    expect(isServing(200, { ...body, tables: [] })).toBe(false);
    expect(isServing(200, { ...body, tables: [{ table: 1, state: "stopping" }] })).toBe(false);
  });

  it("counts the server's own clean-stop lines", () => {
    expect(cleanStops("a\ntable server stopped cleanly\r\nb\ntable server stopped cleanly\n")).toBe(2);
    expect(cleanStops("not table server stopped cleanly yet")).toBe(0);
  });

  it("takes the table values from launch:env and points the browser at Caddy", () => {
    const settings = stackSettings({ TABLE_IDS: "1", RELAYER_MIN_BALANCE_WEI: "5" }, "pg", "ssr");
    expect(settings).toMatchObject({
      TABLE_IDS: "1", RELAYER_MIN_BALANCE_WEI: "5", POSTGRES_PASSWORD: "pg", SSR_SHARED_SECRET: "ssr", WEB_ORIGIN: "http://localhost:3200", PUBLIC_WS_URL: "ws://localhost:4200/ws",
    });
  });
});
