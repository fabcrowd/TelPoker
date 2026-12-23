import { describe, expect, it } from "vitest";
import { waitForTestWallet, planFunding } from "../../src/table/fund.js";
import type { Actor } from "../../src/table/chain.js";
import { decide, mulberry, type TurnCtx } from "../../src/table/browser/policy.js";
import { ACT_TIMEOUT_SECONDS } from "../../src/table/config.js";
import { parsePlayArgs, reminderLine, stopReason } from "../../src/table/browser/playOptions.js";

const OWNER = "0x00000000000000000000000000000000000000c1" as const;

describe("table-play arguments", () => {
  it("defaults to a 60 minute fork table with a 10 minute grace", () => {
    expect(parsePlayArgs([])).toEqual({ mode: "fork", headed: false, minutes: 60, graceMinutes: 10, guest: "none", film: false });
  });

  it("reads real, minutes, grace and headed", () => {
    expect(parsePlayArgs(["real", "--minutes", "30", "--grace", "2", "--headed"])).toEqual({ mode: "real", headed: true, minutes: 30, graceMinutes: 2, guest: "none", film: false });
  });

  it("--guest-stays has no grace; the guest flags are fork only and exclusive", () => {
    expect(parsePlayArgs(["--guest-stays"])).toMatchObject({ guest: "stays", graceMinutes: 0 });
    expect(() => parsePlayArgs(["real", "--guest"])).toThrow(/fork only/);
    expect(() => parsePlayArgs(["--guest", "--guest-stays"])).toThrow(/not both/);
    expect(() => parsePlayArgs(["--minutes", "-1"])).toThrow(/minutes/);
  });

  it("--earlier-seat is fork only and does not go with --earlier", () => {
    expect(parsePlayArgs(["--earlier-seat"])).toMatchObject({ earlierSeat: true });
    expect(() => parsePlayArgs(["real", "--earlier-seat"])).toThrow(/fork only/);
    expect(() => parsePlayArgs(["--earlier-seat", "--earlier", "x"], () => "0x00000000000000000000000000000000000000c1")).toThrow(/not both/);
  });

  it("gives a human at least 45 seconds to act on the real chain: the contract's act timeout is the clock", () => {
    expect(ACT_TIMEOUT_SECONDS.real).toBeGreaterThanOrEqual(45);
  });
});

describe("stop reasons", () => {
  const base = { stopFileExists: false, elapsedMs: 0, minutes: 60, signalled: false };
  it("is null while nothing asks to stop", () => expect(stopReason(base)).toBeNull());
  it("stops on the signal, the stop file and the clock", () => {
    expect(stopReason({ ...base, signalled: true })).toBe("signal");
    expect(stopReason({ ...base, stopFileExists: true })).toBe("stop-file");
    expect(stopReason({ ...base, elapsedMs: 60 * 60_000 })).toBe("time");
  });
});

describe("grace reminder", () => {
  it("names the owner, the stack and the lobby balance", () => {
    const line = reminderLine({ seat: 2, owner: OWNER, stack: 5n * 10n ** 15n, lobby: 0n, leaving: false }, 4, (w) => String(w));
    expect(line).toContain(OWNER);
    expect(line).toContain("seat 2");
    expect(line).toContain("5000000000000000");
    expect(line).toContain("4 min");
  });
});

describe("the calm plan", () => {
  const ctx = (over: Partial<TurnCtx>): TurnCtx => ({
    plan: "calm", boardCount: 0, legal: { fold: true, check: false, call: true, raise: true }, isShort: false, anyAllIn: false, raisedOver: false,
    timeoutDone: true, isLeaver: false, roll: 0.5, ...over,
  });

  it("never shoves all in over many rolls, and only ever folds, checks, calls or min-raises", () => {
    const rng = mulberry(7);
    const kinds = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const d = decide(ctx({ roll: rng(), legal: { fold: true, check: i % 2 === 0, call: i % 2 === 1, raise: true } }));
      kinds.add(d.kind === "raise" ? `raise-${d.size}` : d.kind);
    }
    expect([...kinds].sort()).toEqual(["call", "check", "fold", "raise-min"]);
  });

  it("checks before it folds, and mostly calls", () => {
    expect(decide(ctx({ roll: 0.01, legal: { fold: true, check: true, call: false, raise: false } }))).toEqual({ kind: "check" });
    expect(decide(ctx({ roll: 0.9 }))).toEqual({ kind: "call" });
  });
});

function actorWith(balances: bigint[]): Actor {
  let i = 0;
  const publicClient = { getBalance: async (): Promise<bigint> => balances[Math.min(i++, balances.length - 1)] as bigint };
  const signer = { address: OWNER, publicClient, guard: <T>(fn: () => Promise<T>): Promise<T> => fn() };
  return { name: "operator", signer, rig: {} } as unknown as Actor;
}

describe("waiting for the test wallet", () => {
  const plan = planFunding(2);

  it("returns at once when the wallet already holds enough, and prints nothing", async () => {
    const lines: string[] = [];
    await waitForTestWallet(actorWith([plan.totalWei]), plan, 1_000, (l) => lines.push(l), 1);
    expect(lines).toEqual([]);
  });

  it("prints the shortfall and the address, then polls until the balance arrives", async () => {
    const lines: string[] = [];
    await waitForTestWallet(actorWith([0n, 0n, plan.totalWei]), plan, 5_000, (l) => lines.push(l), 1);
    expect(lines[0]).toContain(OWNER);
    expect(lines[0]).toContain("needs");
    expect(lines.at(-1)).toContain("now holds");
  });

  it("gives up quietly after the time limit so the preflight can report the shortfall", async () => {
    const lines: string[] = [];
    await waitForTestWallet(actorWith([0n]), plan, 20, (l) => lines.push(l), 5);
    expect(lines).toHaveLength(1);
  });
});
