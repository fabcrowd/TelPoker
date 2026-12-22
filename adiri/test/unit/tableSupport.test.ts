import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, toHex, type Hex } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { MAX_BUY_IN_WEI, PLAYER_FUNDING_WEI, RELAYER_FUNDING_WEI, OPERATOR_RESERVE_WEI, INITIAL_BUY_INS_WEI, BIG_BLIND_WEI, SMALL_BLIND_WEI, RAKE_BPS, RAKE_CAP_WEI } from "../../src/table/config.js";
import { describePlan, planFunding } from "../../src/table/fund.js";
import { scriptHand, type StrategyName } from "../../src/table/handScript.js";
import { allSecrets, generateRunKeys, loadRunKeys, redactAll } from "../../src/table/keys.js";
import { buildResults, writeResults } from "../../src/table/tableResults.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-table-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("run keys", () => {
  it("are stored in an owner-only file and reload identically", () => {
    const keys = generateRunKeys(3, dir, new Date("2026-12-21T10:00:00Z"));
    const path = join(dir, `${keys.runId}.json`);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o077).toBe(0);
    expect(loadRunKeys(keys.runId, dir)).toEqual(keys);
    expect(allSecrets(keys)).toHaveLength(2 + 3 * 2);
  });

  it("refuses to overwrite a run's file and refuses nonsense player counts", () => {
    const at = new Date("2026-12-21T11:00:00Z");
    generateRunKeys(2, dir, at);
    expect(() => generateRunKeys(2, dir, at)).toThrow();
    expect(() => generateRunKeys(1, dir)).toThrow();
  });

  it("are removed from text by redactAll, with or without the 0x prefix", () => {
    const keys = generateRunKeys(2, dir, new Date("2026-12-21T12:00:00Z"));
    const secret = keys.relayer;
    const text = redactAll(`failed with ${secret} and ${secret.slice(2)}`, allSecrets(keys));
    expect(text).not.toContain(secret.slice(2));
  });
});

describe("the results writer", () => {
  const plan = planFunding(3);
  const base = { mode: "fork" as const, chainId: 1, rpcUrl: "http://127.0.0.1:1", clientVersion: "test", startedAt: "2026-12-21T00:00:00Z", testAddress: "0x0000000000000000000000000000000000000001", plan, report: undefined, txs: [], sweeps: [], rngSeed: 1, failure: undefined };

  it("refuses to write text that holds a run key", () => {
    const keys = generateRunKeys(2, dir, new Date("2026-12-21T13:00:00Z"));
    const file = buildResults({ ...base, rngSeed: 1, clientVersion: keys.treasury });
    expect(() => writeResults(file, allSecrets(keys), keys.runId, dir)).toThrow(/test key/);
  });

  it("writes a fork file under fork and a failure under its own .failed.json name", () => {
    const keys = generateRunKeys(2, dir, new Date("2026-12-21T14:00:00Z"));
    const ok = writeResults(buildResults(base), allSecrets(keys), keys.runId, dir);
    expect(ok.replace(/\\/g, "/")).toMatch(/\/fork\/table-chain\.json$/);
    const failed = writeResults(buildResults({ ...base, failure: "boom" }), allSecrets(keys), keys.runId, dir);
    expect(failed).toMatch(/table-chain\..*\.failed\.json$/);
    expect(JSON.parse(readFileSync(failed, "utf8")).failure).toBe("boom");
  });
});

describe("the funding plan", () => {
  it("adds players, relayer and the test wallet's gas reserve, and stays well under 1 TEL", () => {
    const plan = planFunding(3);
    expect(plan.totalWei).toBe(3n * PLAYER_FUNDING_WEI + RELAYER_FUNDING_WEI + OPERATOR_RESERVE_WEI);
    expect(plan.totalWei).toBeLessThan(10n ** 18n / 2n);
    expect(describePlan(plan, 0n)).toContain("0.37");
  });

  it("covers every buy-in the run makes from the deposits", () => {
    expect(INITIAL_BUY_INS_WEI.every((b) => b <= MAX_BUY_IN_WEI)).toBe(true);
    expect(new Set(INITIAL_BUY_INS_WEI).size).toBe(INITIAL_BUY_INS_WEI.length);
    expect(RAKE_BPS).toBeGreaterThan(0);
    expect(RAKE_CAP_WEI).toBeLessThan(INITIAL_BUY_INS_WEI[0] as bigint);
  });
});

describe("scriptHand", () => {
  const config = { smallBlind: SMALL_BLIND_WEI, bigBlind: BIG_BLIND_WEI, rakeBps: RAKE_BPS, rakeCap: RAKE_CAP_WEI };
  const seats = [0, 1, 2].map((seat, i) => ({ seat, stack: (INITIAL_BUY_INS_WEI[i] as bigint) }));
  const play = (strategy: StrategyName, n = 1) =>
    scriptHand({
      config, handId: BigInt(n), seats, prevButtonSeat: null, serverSeed: keccak256(toHex(`s${n}`)),
      playerSeeds: seats.map((_, i) => keccak256(toHex(`p${n}${i}`)) as Hex), strategy, rng: () => 0.5,
    });

  it("a preflop fold ends the hand before the flop, with no rake", () => {
    const script = play("foldPreflop");
    expect(script.boardCount).toBe(0);
    expect(script.rake).toBe(0n);
    expect(script.steps.filter((s) => s.t === "deal")).toHaveLength(0);
  });

  it("a check-down reaches a five-card showdown", () => {
    expect(play("showdown").boardCount).toBe(5);
  });

  it("a timeout fold folds, and a leave request ends in a timeout with no wait", () => {
    expect(play("timeoutFold").timeoutFolded).toBe(true);
    const leave = play("leave");
    expect(leave.leaverSeat).not.toBeNull();
    expect(leave.steps.some((s) => s.t === "timeout" && s.wait === "now")).toBe(true);
  });

  it("every hand pays out exactly what was committed", () => {
    for (const strategy of ["sidepot", "showdown", "foldPreflop", "timeoutFold", "leave"] as const) {
      const script = play(strategy);
      const blinds = script.steps.flatMap((s) => (s.t === "blind" ? [s.amount] : []));
      const moved = script.steps.flatMap((s) => (s.t === "act" || s.t === "timeout" ? [s.moved] : []));
      const committed = [...blinds, ...moved].reduce((a, b) => a + b, 0n);
      expect(script.payouts.reduce((a, b) => a + b, 0n) + script.rake).toBe(committed);
    }
  });
});
