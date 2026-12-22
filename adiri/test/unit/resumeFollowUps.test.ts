import { join } from "node:path";
import { parseEther } from "viem";
import { describe, expect, it } from "vitest";
import { runDatabaseDir } from "../../src/table/keys.js";
import { needsClaim } from "../../src/table/browser/onboard.js";
import { playDatabaseUrl } from "../../src/table/browser/playOptions.js";
import { depositShortfall, withdrawPlan } from "../../src/table/resume.js";

describe("resume: the server database of the open table", () => {
  it("lives in one directory per run, next to the run's key file", () => {
    expect(runDatabaseDir("run-1", join("keys", "table-runs"))).toBe(join("keys", "table-runs", "run-1.db"));
  });

  it("is a pglite directory URL, so a restart and --resume see the same profiles", () => {
    const url = playDatabaseUrl("run-1", join("keys", "table-runs"));
    expect(url).toBe(`pglite:${join("keys", "table-runs", "run-1.db")}`);
    expect(url).not.toBe("pglite:memory");
  });

  it("keeps the same URL for the same run id", () => {
    expect(playDatabaseUrl("run-1")).toBe(playDatabaseUrl("run-1"));
    expect(playDatabaseUrl("run-1")).not.toBe(playDatabaseUrl("run-2"));
  });
});

describe("resume: sign-in skips the claim when the profile exists", () => {
  it("claims a name only for a wallet without a profile", () => {
    expect(needsClaim("needs-profile")).toBe(true);
    expect(needsClaim("needs-session-key")).toBe(false);
    expect(needsClaim("ready")).toBe(false);
  });
});

describe("resume: an existing lobby balance counts toward the deposit", () => {
  const target = parseEther("0.1");
  it("deposits the whole target when the lobby is empty", () => {
    expect(depositShortfall(0n, target)).toBe(target);
  });
  it("deposits only what is missing for a partial balance", () => {
    expect(depositShortfall(parseEther("0.04"), target)).toBe(parseEther("0.06"));
  });
  it("deposits nothing when the lobby already holds the target or more", () => {
    expect(depositShortfall(target, target)).toBe(0n);
    expect(depositShortfall(target + 1n, target)).toBe(0n);
  });
});

describe("failure path: which lobby balances are withdrawn", () => {
  it("withdraws every wallet with a balance and skips empty ones, in order", () => {
    const plan = withdrawPlan([
      { label: "player0", lobbyWei: parseEther("0.1") },
      { label: "player1", lobbyWei: 0n },
      { label: "player2", lobbyWei: 5n },
    ]);
    expect(plan.map((l) => l.label)).toEqual(["player0", "player2"]);
  });
  it("has nothing to do when all lobbies are empty", () => {
    expect(withdrawPlan([{ label: "player0", lobbyWei: 0n }])).toEqual([]);
  });
});
