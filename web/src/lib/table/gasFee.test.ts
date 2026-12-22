import type { TurnView } from "@telcoinpoker/shared";
import { toFunctionSelector } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { CLOCK_MARGIN_S, exitLabel, exitStatus, isTooEarlyRevert, TOO_EARLY_MESSAGE } from "./exits";
import { cannotCoverFee, feeText, STACK_UNDER_FEE_TEXT, turnDeadlineMs } from "./fee";
import { EARLIER_VAULTS_ENV_HELP, parseEarlierVaults } from "./earlierVaults";
import { sendAndTrack } from "./tx";

const BASE = { seedTimeout: 60, settleTimeout: 120, nowSec: 1_800_000_000 };

describe("exit availability by time", () => {
  it("is due once the local clock passes lastProgress + timeout + 3 seconds", () => {
    const lastProgress = BASE.nowSec - 120 - CLOCK_MARGIN_S;
    expect(exitStatus({ ...BASE, phase: 5, lastProgress })).toEqual({ state: "due" });
    expect(exitStatus({ ...BASE, phase: 5, lastProgress: lastProgress + 1 })).toEqual({ state: "wait", seconds: 1 });
  });

  it("uses the seed timeout while the seed window is open and the settle timeout after it", () => {
    const lastProgress = BASE.nowSec - 70;
    expect(exitStatus({ ...BASE, phase: 1, lastProgress }).state).toBe("due");
    expect(exitStatus({ ...BASE, phase: 2, lastProgress })).toEqual({ state: "wait", seconds: 120 + CLOCK_MARGIN_S - 70 });
    expect(exitStatus({ ...BASE, phase: 3, lastProgress }).state).toBe("wait");
  });

  it("counts down in seconds and never in blocks", () => {
    expect(exitLabel({ state: "wait", seconds: 23 })).toBe("Available in 23s");
    expect(exitLabel({ state: "due" })).toBeNull();
  });

  it("is not available while players are betting, and unknown when the facts are missing", () => {
    expect(exitStatus({ ...BASE, phase: 4, lastProgress: 1 }).state).toBe("none");
    expect(exitStatus({ ...BASE, phase: null, lastProgress: null }).state).toBe("unknown");
    expect(exitStatus({ ...BASE, phase: 2, lastProgress: 1, settleTimeout: null }).state).toBe("unknown");
  });

  it("recognises a revert as too early and words it plainly", () => {
    expect(isTooEarlyRevert(new Error("execution reverted: TooEarly()"))).toBe(true);
    expect(isTooEarlyRevert({ message: "execution reverted", data: toFunctionSelector("TooEarly()") })).toBe(true);
    expect(isTooEarlyRevert({ message: "execution reverted", data: toFunctionSelector("BadPhase()") })).toBe(false);
    expect(isTooEarlyRevert(new Error("user rejected"))).toBe(false);
    expect(TOO_EARLY_MESSAGE).toBe("The chain says it is a few seconds too early. Try again.");
  });

  it("sendAndTrack reports the too-early wording when the wallet's estimate reverts as too early", async () => {
    const provider = { request: vi.fn(async () => { throw new Error("execution reverted: TooEarly()"); }) } as unknown as Eip1193Provider;
    const report = vi.fn();
    await sendAndTrack(provider, "0xa", { to: "0x1111111111111111111111111111111111111111", data: "0x" }, report, async () => undefined);
    expect(report).toHaveBeenCalledWith({ hash: null, status: "failed", message: TOO_EARLY_MESSAGE });
  });
});

describe("hand fee text", () => {
  const rules = { handFee: "10000000000000" };
  it("shows the fee beside the blinds and hides it when it is 0 or absent", () => {
    expect(feeText(rules)).toBe("Hand fee 0.00001 TEL per hand");
    expect(feeText({ handFee: "0" })).toBeNull();
    expect(feeText({})).toBeNull();
  });
  it("renders a tiny fee exactly and never as 0", () => {
    expect(feeText({ handFee: "1" })).toBe("Hand fee 0.000000000000000001 TEL per hand");
    expect(feeText({ handFee: "1500000000000000000" })).toBe("Hand fee 1.50 TEL per hand");
  });
  it("says when a seated stack cannot cover the fee", () => {
    expect(cannotCoverFee("10000000000000", { handFee: "10000000000000" })).toBe(true);
    expect(cannotCoverFee("9999999999999", { handFee: "10000000000000" })).toBe(true);
    expect(cannotCoverFee("10000000000001", { handFee: "10000000000000" })).toBe(false);
    expect(cannotCoverFee("0", {})).toBe(false);
    expect(STACK_UNDER_FEE_TEXT).toBe("Your stack cannot cover the hand fee. Leave the table, then buy in again to be dealt in.");
  });
});

describe("turn clock", () => {
  it("counts down to deadlineMs and falls back to deadlineAt only without it", () => {
    const legal = { fold: true, check: true, call: null, raiseMin: null, raiseMax: null };
    expect(turnDeadlineMs({ seat: 0, seq: 1, legal, deadlineMs: 5_000, deadlineAt: 9 })).toBe(5_000);
    expect(turnDeadlineMs({ seat: 0, seq: 1, legal, deadlineMs: 5_000 })).toBe(5_000);
    expect(turnDeadlineMs({ seat: 0, seq: 1, legal, deadlineAt: 9 } as unknown as TurnView)).toBe(9_000);
  });
});

describe("earlier vaults from the environment", () => {
  const a = privateKeyToAccount(generatePrivateKey()).address;
  const b = privateKeyToAccount(generatePrivateKey()).address;
  it("keeps valid addresses, drops bad entries and duplicates, and tolerates nothing set", () => {
    expect(parseEarlierVaults(`${a}, not-an-address ,${b},${a.toLowerCase()},0x12`)).toEqual([a, b]);
    expect(parseEarlierVaults(undefined)).toEqual([]);
    expect(parseEarlierVaults("")).toEqual([]);
    expect(EARLIER_VAULTS_ENV_HELP).toContain("NEXT_PUBLIC_EARLIER_VAULTS");
  });
});
