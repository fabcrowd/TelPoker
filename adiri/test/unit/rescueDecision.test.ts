import { describe, expect, it } from "vitest";
import { deploymentFromResultsText } from "../../src/table/deployFile.js";
import { CLOCK_MARGIN_SECONDS } from "../../src/table/chainTime.js";
import { secondsToWait, leftOver, nextStep, type RescueKey, type RescueState } from "../../src/table/rescue.js";

const key = (label: string, over: Partial<RescueKey> = {}): RescueKey => ({ label, address: "0x00000000000000000000000000000000000000a1", seated: false, leaving: false, lobby: 0n, ...over });
const NOW = 1_700_000_000;
const state = (over: Partial<RescueState> = {}): RescueState => ({
  nowSeconds: NOW, hand: null, timeouts: { act: 30, seed: 40, settle: 45 }, keys: [key("player0")], unswept: 0n, unclaimedFees: 0n, ...over,
});
const hand = (phase: number, lastProgress = NOW, actorLeaving = false) => ({ id: 7n, phase, lastProgress, actorLeaving });

describe("rescue: which call for which state", () => {
  it("a seated key asks to leave first, with or without an open hand", () => {
    expect(nextStep(state({ keys: [key("player0", { seated: true })] }))).toEqual({ kind: "leave", label: "player0" });
    expect(nextStep(state({ hand: hand(4), keys: [key("player0", { seated: true })] }))).toEqual({ kind: "leave", label: "player0" });
  });

  it("in Betting it waits the act timeout in seconds, then calls timeout", () => {
    const keys = [key("player0", { seated: true, leaving: true })];
    expect(nextStep(state({ hand: hand(4), keys }))).toMatchObject({ kind: "wait", seconds: 30 + CLOCK_MARGIN_SECONDS });
    expect(nextStep(state({ hand: hand(4), nowSeconds: NOW + 20, keys }))).toMatchObject({ kind: "wait", seconds: 10 + CLOCK_MARGIN_SECONDS });
    expect(nextStep(state({ hand: hand(4), nowSeconds: NOW + 30 + CLOCK_MARGIN_SECONDS, keys }))).toEqual({ kind: "timeout" });
  });

  it("in Betting a leaving actor can be timed out at once (after the clock margin)", () => {
    const keys = [key("player0", { seated: true, leaving: true })];
    expect(nextStep(state({ hand: hand(4, NOW, true), nowSeconds: NOW + CLOCK_MARGIN_SECONDS, keys }))).toEqual({ kind: "timeout" });
  });

  it("in Opened it waits the seed timeout, then voids", () => {
    const keys = [key("player0", { seated: true, leaving: true })];
    expect(nextStep(state({ hand: hand(1), nowSeconds: NOW + 39, keys }))).toMatchObject({ kind: "wait", seconds: 1 + CLOCK_MARGIN_SECONDS });
    expect(nextStep(state({ hand: hand(1), nowSeconds: NOW + 40 + CLOCK_MARGIN_SECONDS, keys }))).toEqual({ kind: "void" });
  });

  it("in Blinds, AwaitDeal and AwaitSettle it waits the settle timeout, then voids", () => {
    const keys = [key("player0", { seated: true, leaving: true })];
    for (const phase of [2, 3, 5]) {
      expect(nextStep(state({ hand: hand(phase), nowSeconds: NOW + 10, keys }))).toMatchObject({ kind: "wait", seconds: 35 + CLOCK_MARGIN_SECONDS });
      expect(nextStep(state({ hand: hand(phase), nowSeconds: NOW + 45 + CLOCK_MARGIN_SECONDS, keys }))).toEqual({ kind: "void" });
    }
  });

  it("never withdraws while a hand is open, then withdraws each lobby balance", () => {
    expect(nextStep(state({ hand: hand(4), keys: [key("player0", { lobby: 5n, seated: true, leaving: true })] })).kind).toBe("wait");
    expect(nextStep(state({ keys: [key("player0", { lobby: 5n })] }))).toEqual({ kind: "withdraw", label: "player0", amount: 5n });
  });

  it("sweeps unswept rake, then claims unclaimed hand fees, then is done", () => {
    expect(nextStep(state({ unswept: 9n }))).toEqual({ kind: "sweepRake" });
    expect(nextStep(state({ keys: [key("player0", { lobby: 5n })], unswept: 9n })).kind).toBe("withdraw");
    expect(nextStep(state({ unclaimedFees: 7n }))).toEqual({ kind: "claimFees" });
    expect(nextStep(state({ unswept: 9n, unclaimedFees: 7n }))).toEqual({ kind: "sweepRake" });
    expect(nextStep(state({ hand: hand(4), keys: [key("player0", { seated: true, leaving: true })], unclaimedFees: 7n })).kind).toBe("wait");
    expect(nextStep(state())).toEqual({ kind: "done" });
  });

  it("makes no call for an open hand in a phase it does not move", () => {
    expect(nextStep(state({ hand: hand(6) })).kind).toBe("wait");
  });
});

describe("rescue: waiting and leftovers", () => {
  it("secondsToWait is zero with no hand", () => expect(secondsToWait(state())).toBe(0));

  it("names what stays in the contracts", () => {
    expect(leftOver(state({ keys: [key("player0", { lobby: 3n })] }), "player0")).toBe("3 wei in its lobby balance");
    expect(leftOver(state({ keys: [key("player0", { seated: true })] }), "player0")).toBe("it is still seated");
    expect(leftOver(state(), "player0")).toBeNull();
  });
});

describe("deployment from a failed run's results file", () => {
  it("takes the first three contract creations in order", () => {
    const text = JSON.stringify({ confirmedTransactions: [
      { contractAddress: null },
      { contractAddress: "0x247bc9e37c50362a98918234961262ad990fe215" },
      { contractAddress: "0x9cb9277f1360fe0f08ab749a47ec4551a068d62c" },
      { contractAddress: "0x31d5371ea9d60eed9d00858eedc6d38c66d18792" },
    ] });
    const d = deploymentFromResultsText(text);
    expect(d?.registry.toLowerCase()).toBe("0x247bc9e37c50362a98918234961262ad990fe215");
    expect(d?.vault.toLowerCase()).toBe("0x9cb9277f1360fe0f08ab749a47ec4551a068d62c");
    expect(d?.ledger.toLowerCase()).toBe("0x31d5371ea9d60eed9d00858eedc6d38c66d18792");
    expect(d?.table).toBe(1);
  });

  it("is null when the file has no deployment", () => {
    expect(deploymentFromResultsText(JSON.stringify({ confirmedTransactions: [] }))).toBeNull();
  });
});
