import { describe, expect, it } from "vitest";
import { lobbyTable, TEL } from "../lobby/fixtures";
import { allDone, GAS_MARGIN_WEI, neededWei, progress, stepStates, stepsShown, type OnboardingFacts, type StepState } from "./steps";

const NEEDED = TEL / 25n + GAS_MARGIN_WEI;

const facts = (over: Partial<OnboardingFacts> = {}): OnboardingFacts => ({
  wallet: { kind: "found", name: "MetaMask" },
  network: "on",
  signedIn: true,
  walletWei: 0n,
  lobbyWei: 0n,
  neededWei: NEEDED,
  claimed: false,
  claimable: true,
  seated: false,
  ...over,
});

const states = (over: Partial<OnboardingFacts> = {}): StepState[] => {
  const s = stepStates(facts(over));
  return [s.wallet, s.network, s.signIn, s.tel, s.play];
};

describe("stepStates", () => {
  it("needs attention for a missing wallet and leaves the rest to do", () => {
    expect(states({ wallet: { kind: "none" }, network: "unknown", signedIn: false, walletWei: null, lobbyWei: null })).toEqual(["attention", "todo", "todo", "todo", "todo"]);
  });

  it("is still to do while the wallet is being looked for", () => {
    expect(stepStates(facts({ wallet: { kind: "checking" } })).wallet).toBe("todo");
  });

  it("does not count the network as done on another chain, and flags a refusal", () => {
    expect(stepStates(facts({ network: "off" })).network).toBe("todo");
    expect(stepStates(facts({ network: "refused" })).network).toBe("attention");
  });

  it("on Adiri and signed out: wallet and network are done", () => {
    expect(states({ signedIn: false, walletWei: null, lobbyWei: null })).toEqual(["done", "done", "todo", "todo", "todo"]);
  });

  it("signed in with no TEL and the claim available: TEL is to do", () => {
    expect(states()).toEqual(["done", "done", "done", "todo", "todo"]);
  });

  it("claimed but still short, or no claim to be had, needs attention", () => {
    expect(stepStates(facts({ claimed: true })).tel).toBe("attention");
    expect(stepStates(facts({ claimable: false })).tel).toBe("attention");
  });

  it("is to do while the balance or the claim is unknown", () => {
    expect(stepStates(facts({ walletWei: null, claimable: false })).tel).toBe("todo");
    expect(stepStates(facts({ claimable: null })).tel).toBe("todo");
  });

  it("counts enough wallet TEL, a lobby balance or a seat", () => {
    expect(stepStates(facts({ walletWei: NEEDED })).tel).toBe("done");
    expect(stepStates(facts({ walletWei: NEEDED - 1n })).tel).toBe("todo");
    expect(stepStates(facts({ walletWei: null, lobbyWei: NEEDED - GAS_MARGIN_WEI })).tel).toBe("done");
    expect(stepStates(facts({ walletWei: NEEDED - 5n, lobbyWei: 5n })).tel).toBe("done");
    // Dust left in the lobby buys no seat.
    expect(stepStates(facts({ lobbyWei: 1n })).tel).toBe("todo");
    expect(stepStates(facts({ walletWei: null, seated: true })).tel).toBe("done");
  });

  it("is all done only once seated on the right chain", () => {
    expect(allDone(stepStates(facts({ seated: true })))).toBe(true);
    expect(allDone(stepStates(facts({ walletWei: NEEDED })))).toBe(false);
    expect(allDone(stepStates(facts({ seated: true, network: "off" })))).toBe(false);
  });
});

describe("progress", () => {
  const all = ["wallet", "network", "signIn", "tel", "play"] as const;

  it("counts every step of the path, a hidden one as done", () => {
    const visitor = stepStates(facts({ wallet: { kind: "none" }, network: "unknown", signedIn: false, walletWei: null, lobbyWei: null }));
    expect(progress(visitor, all).map((s) => s.done)).toEqual([false, false, false, false, false]);
    expect(progress(stepStates(facts()), ["signIn", "tel", "play"]).map((s) => s.done)).toEqual([true, true, true, false, false]);
  });

  it("marks the first step that is not done as the current one", () => {
    expect(progress(stepStates(facts()), all).map((s) => s.current)).toEqual([false, false, false, true, false]);
  });
});

describe("stepsShown", () => {
  const read = (over: Partial<OnboardingFacts>, seatedAt: number | null, settled: boolean) => stepsShown({ states: stepStates(facts(over)), seatedAt, settled });

  it("hides the steps once all are done, and while a seated player's facts come in", () => {
    expect(read({}, null, false)).toBe(true);
    expect(read({ seated: true }, 1, true)).toBe(false);
    expect(read({ seated: true, network: "off" }, 1, false)).toBe(false);
    expect(read({ seated: true, network: "off" }, 1, true)).toBe(true);
  });
});

describe("neededWei", () => {
  it("is the smallest buy-in of any listed table plus gas", () => {
    const tables = [lobbyTable(1, 0, { minBuyIn: (5n * TEL).toString() }), lobbyTable(2, 0, { minBuyIn: TEL.toString() })];
    expect(neededWei(tables)).toBe(TEL + GAS_MARGIN_WEI);
  });

  it("is the gas margin alone when no table is listed", () => {
    expect(neededWei([])).toBe(GAS_MARGIN_WEI);
  });
});
