import { describe, expect, it } from "vitest";
import { BridgeError, LEGACY_TO_TEL3, planBridge, type BridgeRequest, type BridgeState } from "../src/bridge/bridgeToTelcoin.js";
import { A } from "./helpers.js";

const E18 = 10n ** 18n;
const state = (o: Partial<BridgeState> = {}): BridgeState => ({
  legacyBalance: 0n,
  legacyAllowance: 0n,
  tel3Balance: 0n,
  tel3Allowance: 0n,
  ...o,
});
const req = (o: Partial<BridgeRequest> = {}): BridgeRequest => ({
  source: "base",
  amountWei: "max",
  recipient: A.recipient,
  upgradeLegacy: false,
  ...o,
});
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as BridgeError).code;
  }
};

describe("planBridge", () => {
  it("legacy needs approve + migrate + approveWrapper", () => {
    const plan = planBridge(state({ legacyBalance: 100n }), req({ upgradeLegacy: true }));
    expect(plan.steps).toEqual(["approveLegacy", "migrate", "approveWrapper", "quote", "send"]);
    expect(plan.sendAmount).toBe(100n * LEGACY_TO_TEL3);
  });

  it("legacy already approved only migrates", () => {
    const plan = planBridge(state({ legacyBalance: 100n, legacyAllowance: 100n }), req({ upgradeLegacy: true }));
    expect(plan.steps).toEqual(["migrate", "approveWrapper", "quote", "send"]);
  });

  it("no legacy and enough allowance is quote + send", () => {
    const plan = planBridge(state({ tel3Balance: 5n * E18, tel3Allowance: 5n * E18 }), req({ amountWei: E18 }));
    expect(plan.steps).toEqual(["quote", "send"]);
  });

  it("max uses full TEL3 balance plus migrated legacy and leaves dust", () => {
    const plan = planBridge(state({ tel3Balance: E18 + 7n, legacyBalance: 250n }), req({ upgradeLegacy: true }));
    expect(plan.sendAmount).toBe(E18 + 250n * LEGACY_TO_TEL3);
    expect(plan.dust).toBe(7n);
  });

  it("max ignores legacy when upgradeLegacy is false", () => {
    const plan = planBridge(state({ tel3Balance: E18, legacyBalance: 250n }), req());
    expect(plan.sendAmount).toBe(E18);
    expect(plan.steps).not.toContain("migrate");
  });

  it("errors on zero and insufficient balance", () => {
    expect(code(() => planBridge(state(), req()))).toBe("ZERO_BALANCE");
    expect(code(() => planBridge(state({ tel3Balance: E18 }), req({ amountWei: 2n * E18 })))).toBe("INSUFFICIENT_BALANCE");
  });

  it("errors when amount truncates to zero", () => {
    expect(code(() => planBridge(state({ tel3Balance: E18 }), req({ amountWei: 999_999_999_999n })))).toBe("AMOUNT_TOO_SMALL");
    expect(code(() => planBridge(state({ tel3Balance: 5n }), req()))).toBe("AMOUNT_TOO_SMALL");
  });
});
