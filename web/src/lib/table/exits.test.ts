import { Phase } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { toFunctionSelector } from "viem";
import { CLOCK_MARGIN_S, EXIT_POLL_S, isBadPhaseRevert, TURN_TIMEOUT_GRACE_S, turnTimeoutStatus, type TurnTimeoutFacts } from "./exits";

const NOW = 1_800_000_000;
const ACT = 30;
const facts = (over: Partial<TurnTimeoutFacts> = {}): TurnTimeoutFacts => ({
  phase: Phase.Betting, lastProgress: NOW, actTimeout: ACT, actorLeaving: false, nowSec: NOW, ...over,
});

describe("when the page offers to time out a turn", () => {
  it("outlasts the longest a working server lets itself wait, plus one page reading", () => {
    // server/src/table/timeGate.ts: TIMEOUT_SAFETY_MARGIN_MS 3 s, SKEW_CAP_MS 30 s; handPlay.ts: ACTION_HOLD_MS 5 s.
    const slowestServer = 3 + 30 + 5;
    expect(TURN_TIMEOUT_GRACE_S).toBe(CLOCK_MARGIN_S + slowestServer + EXIT_POLL_S);
    expect(TURN_TIMEOUT_GRACE_S).toBe(45);
  });

  it("waits for the act timeout plus the grace, to the second", () => {
    const due = NOW + ACT + TURN_TIMEOUT_GRACE_S;
    expect(turnTimeoutStatus(facts())).toEqual({ state: "wait", seconds: ACT + TURN_TIMEOUT_GRACE_S });
    // The contract would accept it here, but the server is about to send it.
    expect(turnTimeoutStatus(facts({ nowSec: NOW + ACT }))).toEqual({ state: "wait", seconds: TURN_TIMEOUT_GRACE_S });
    expect(turnTimeoutStatus(facts({ nowSec: due - 1 }))).toEqual({ state: "wait", seconds: 1 });
    expect(turnTimeoutStatus(facts({ nowSec: due }))).toEqual({ state: "due" });
  });

  it("waits only for the grace when the seat to act is leaving, whatever the act timeout", () => {
    for (const actTimeout of [ACT, null]) {
      expect(turnTimeoutStatus(facts({ actorLeaving: true, actTimeout }))).toEqual({ state: "wait", seconds: TURN_TIMEOUT_GRACE_S });
      expect(turnTimeoutStatus(facts({ actorLeaving: true, actTimeout, nowSec: NOW + TURN_TIMEOUT_GRACE_S }))).toEqual({ state: "due" });
    }
  });

  it("is unknown while a fact it needs is missing, so the chain decides", () => {
    expect(turnTimeoutStatus(facts({ phase: null })).state).toBe("unknown");
    expect(turnTimeoutStatus(facts({ lastProgress: null })).state).toBe("unknown");
    expect(turnTimeoutStatus(facts({ actTimeout: null })).state).toBe("unknown");
  });

  it("treats an unknown leave as no leave: the longer wait", () => {
    expect(turnTimeoutStatus(facts({ actorLeaving: null }))).toEqual({ state: "wait", seconds: ACT + TURN_TIMEOUT_GRACE_S });
  });

  it("knows the contract's BadPhase by name and by selector, and nothing else", () => {
    expect(isBadPhaseRevert(new Error("execution reverted: BadPhase()"))).toBe(true);
    expect(isBadPhaseRevert({ code: -32603, message: "execution reverted", data: toFunctionSelector("BadPhase()") })).toBe(true);
    expect(isBadPhaseRevert({ message: "execution reverted", data: toFunctionSelector("TooEarly()") })).toBe(false);
    expect(isBadPhaseRevert(undefined)).toBe(false);
  });

  it("does not exist outside Betting", () => {
    for (const phase of [0, Phase.Opened, Phase.Blinds, Phase.AwaitDeal, Phase.AwaitSettle, Phase.Settled, Phase.Voided]) {
      expect(turnTimeoutStatus(facts({ phase, nowSec: NOW + 9999 }))).toEqual({ state: "none" });
    }
  });
});
