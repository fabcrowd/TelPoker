import { Phase } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { TURN_TIMEOUT_GRACE_S } from "../../../web/src/lib/table/exits.js";
import type { TimeoutState } from "../../src/table/browser/chainView.js";
import { noTimeoutViolation, PAGE_TIMEOUT_GRACE_SECONDS, stallReport } from "../../src/table/browser/scenarios.js";

const state: TimeoutState = {
  phase: Phase.Betting, lastProgress: 1_800_000_000, actTimeout: 30, seedTimeout: 40, settleTimeout: 45, actorSeat: 2, actorLeaving: true,
};

describe("the scenario that kills the server", () => {
  it("moves the clock past the grace the page really uses", () => {
    expect(PAGE_TIMEOUT_GRACE_SECONDS).toBe(TURN_TIMEOUT_GRACE_S);
  });

  it("names the phase, the seat to act and the page's exit texts when a wait runs out", () => {
    const text = stallReport(7n, state, "Force exit\nThe contract refuses");
    expect(text).toContain("hand 7 is in phase Betting (4)");
    expect(text).toContain("seat 2 to act (leaving)");
    expect(text).toContain("last progress at 1800000000");
    expect(text).toContain("Force exit | The contract refuses");
  });

  it("is a violation when no turn was timed out from the page, and names the phase the hand was found in", () => {
    const text = noTimeoutViolation(7n, 0, Phase.AwaitDeal);
    expect(text).toContain("hand 7");
    expect(text).toContain("no turn was timed out from the page");
    expect(text).toContain(`phase AwaitDeal (${Phase.AwaitDeal})`);
    expect(noTimeoutViolation(7n, 1, Phase.AwaitDeal)).toBeNull();
  });

  it("says so when no hand is open, nobody is to act or the page shows no exits", () => {
    expect(stallReport(0n, null, null)).toBe("no hand is open; the page shows no exits");
    expect(stallReport(7n, { ...state, phase: Phase.AwaitSettle, actorSeat: null, actorLeaving: false }, null)).toContain("nobody to act");
  });
});
