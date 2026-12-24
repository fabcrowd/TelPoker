import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { RECEIPT_TIMEOUT_MS } from "../../src/signer.js";
import { closeStopPath, stopLine, stopOutcome, stopServer, SERVER_STOPPED_LINE, type Child } from "../../src/table/browser/children.js";
import type { ChainReader } from "../../src/table/browser/chainView.js";
import { relayerIdle } from "../../src/table/browser/finish.js";
import { pageChecksSkipped } from "../../src/table/browser/handEnd.js";
import { closeSeatsAfterFailure, seatsOutOfHand } from "../../src/table/browser/playClose.js";
import { chainWaitMs } from "../../src/table/browser/waits.js";
import { RunLog, type Actor } from "../../src/table/chain.js";
import { claimDecision, claimHandFees, type MoneyEnv } from "../../src/table/driverMoney.js";
import { Phase } from "@telcoinpoker/shared";

describe("a wait for a transaction depends on the chain", () => {
  it("keeps the fork value on the fork and outlasts the worst block gap on the real chain", () => {
    expect(chainWaitMs("fork", 90_000)).toBe(90_000);
    expect(chainWaitMs("real", 90_000)).toBe(600_000);
    expect(chainWaitMs("real", 90_000)).toBe(RECEIPT_TIMEOUT_MS);
  });
});

describe("how a run stops its server", () => {
  it("asks for a graceful stop, except after the scripted fork run, whose server was killed on purpose", () => {
    expect(closeStopPath("open", "fork")).toBe("graceful");
    expect(closeStopPath("open", "real")).toBe("graceful");
    expect(closeStopPath("scripted", "real")).toBe("graceful");
    expect(closeStopPath("scripted", "fork")).toBe("forced");
  });

  it("calls a stop graceful only for exit code 0 with the server's own line", () => {
    expect(stopOutcome(0, ["x", `12:00 ${SERVER_STOPPED_LINE}`])).toBe("graceful");
    expect(stopOutcome(0, [])).toBe("unclean");
    expect(stopOutcome(1, [SERVER_STOPPED_LINE])).toBe("unclean");
    expect(stopOutcome(null, [])).toBe("forced");
    expect(stopOutcome(null, [SERVER_STOPPED_LINE])).toBe("forced");
  });

  it("tells the three outcomes apart in the printed line, and names a hand the server left open", () => {
    expect(stopLine("graceful", 0, [])).toMatch(/clean stop/);
    expect(stopLine("graceful", 0, ['{"level":"warn","msg":"stopped with the hand still open"}'])).toMatch(/clean stop.*a hand was left open/);
    expect(stopLine("unclean", 1, [])).toMatch(/unclean stop with exit code 1/);
    expect(stopLine("forced", null, [])).toMatch(/forced kill/);
  });

  function child(script: string): Child {
    const proc = spawn(process.execPath, ["-e", script], { stdio: ["pipe", "pipe", "pipe"] });
    const tail: string[] = [];
    proc.stdout.on("data", (d: Buffer) => tail.push(d.toString("utf8")));
    return { name: "server", proc, tail };
  }

  it("writes stop to the server's stdin and waits for its own exit", async () => {
    const lines: string[] = [];
    const c = child(`process.stdin.on("data", (d) => { if (d.toString() === "stop\\n") { console.log("${SERVER_STOPPED_LINE}"); process.exit(0); } })`);
    expect(await stopServer(c, (l) => lines.push(l), 10_000)).toBe("graceful");
    expect(lines.join("\n")).toMatch(/clean stop/);
  });

  it("reports a server that ends with code 1 as an unclean stop", async () => {
    const lines: string[] = [];
    const c = child('process.stdin.on("data", () => process.exit(1))');
    expect(await stopServer(c, (l) => lines.push(l), 10_000)).toBe("unclean");
    expect(lines.join("\n")).toMatch(/unclean stop with exit code 1/);
  });

  it("falls back to the forced kill when the server does not exit in time", async () => {
    const lines: string[] = [];
    const c = child("setInterval(() => undefined, 1000)");
    const gone = new Promise((resolve) => c.proc.once("exit", resolve));
    expect(await stopServer(c, (l) => lines.push(l), 300)).toBe("forced");
    await gone;
    expect(lines.join("\n")).toMatch(/forced kill/);
  });
});

describe("claiming what the server left", () => {
  const env = (unclaimed: bigint): MoneyEnv =>
    ({
      client: { readContract: async () => unclaimed }, deployment: { ledger: "0x01", table: 1 },
      relayer: { rig: { refreshFees: async () => { throw new Error("a transaction was sent"); } } },
    }) as unknown as MoneyEnv;

  it("claims only when something is left", async () => {
    expect(claimDecision(0n)).toBe("skip");
    expect(claimDecision(1n)).toBe("claim");
    expect(await claimHandFees(env(0n))).toBe(0n);
    await expect(claimHandFees(env(1n))).rejects.toThrow("a transaction was sent");
  });

  it("waits until no transaction of the stopped server is pending", () => {
    expect(relayerIdle({ mined: 7, pending: 7 })).toBe(true);
    expect(relayerIdle({ mined: 7, pending: 8 })).toBe(false);
  });
});

describe("closing the seats after a failure", () => {
  const OWNERS = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}`);
  /** Seats 0, 1 and 2 are held; `open` is the open hand, with seats 0 and 1 dealt in. Every removal attempt fails and is printed. */
  const attempts = async (open: bigint): Promise<string> => {
    const lines: string[] = [];
    const answers: Record<string, (args: readonly unknown[]) => unknown> = {
      openHandOf: () => open, seatOf: (a) => [OWNERS[a[1] as number], 5n, false], lobbyBalance: () => 0n, handMeta: () => [0, 0, 0, 0, 0, 0, 0, [0, 1], [], []],
    };
    const reader = {
      client: { readContract: async (c: { functionName: string; args: readonly unknown[] }) => answers[c.functionName]?.(c.args) }, deployment: { ledger: "0x01", vault: "0x02", table: 1, config: { maxSeats: 3 } },
    } as unknown as ChainReader;
    const relayer = { rig: { resync: async () => { throw new Error("tried"); } } } as unknown as Actor;
    expect(await closeSeatsAfterFailure(relayer, new RunLog(), reader, (l) => lines.push(l), (t) => t, 0)).toBe(3);
    return lines.join("\n");
  };

  it("removes every seat with no hand open", async () => {
    expect((await attempts(0n)).match(/removeSeat of seat \d failed: tried/g)).toHaveLength(3);
  });

  it("leaves the seats dealt into an open hand to the rescue: removing one would take the player's time to act", async () => {
    const printed = await attempts(7n);
    expect(printed.match(/removeSeat of seat \d failed/g)).toEqual(["removeSeat of seat 2 failed"]);
    expect(printed).toContain("seats 0, 1 are in open hand 7 and are not removed; the rescue frees them when the hand is over");
  });
});

describe("the seats removed at a normal close", () => {
  const seats = [0, 1, 2].map((seat) => ({ seat, owner: `0x${String(seat + 1).repeat(40)}` as const, stack: 5n, leaving: false, lobby: 0n }));
  const free = async (open: bigint): Promise<{ kept: number[]; lines: string[] }> => {
    const lines: string[] = [];
    const answers: Record<string, unknown> = { openHandOf: open, handMeta: [0, 0, 0, 0, 0, 0, 0, [0, 2], [], []] };
    const reader = { client: { readContract: async (c: { functionName: string }) => answers[c.functionName] }, deployment: { ledger: "0x01", table: 1 } } as unknown as ChainReader;
    const kept = await seatsOutOfHand(reader, seats, "run7", (l) => lines.push(l));
    return { kept: kept.map((s) => s.seat), lines };
  };

  it("are all of them with no hand open", async () => {
    expect(await free(0n)).toEqual({ kept: [0, 1, 2], lines: [] });
  });

  it("leave out each seat dealt into a hand that is still open, with one line naming the rescue tool", async () => {
    const { kept, lines } = await free(7n);
    expect(kept).toEqual([1]);
    expect(lines).toEqual([0, 2].map((n) => `seat ${n} of ${seats[n]?.owner} is in a hand and is left for the rescue tool, npm run adiri:table:rescue -- run7`));
  });
});

describe("page checks of a voided hand", () => {
  it("are skipped only where the audit judges outside owners' voids", () => {
    expect(pageChecksSkipped(Phase.Voided, true)).toBe(true);
    expect(pageChecksSkipped(Phase.Voided, false)).toBe(false);
    expect(pageChecksSkipped(Phase.Settled, true)).toBe(false);
  });
});
