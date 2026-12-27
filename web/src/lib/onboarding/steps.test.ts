import { describe, expect, it } from "vitest";
import { lobbyTable, TEL } from "../lobby/fixtures";
import { allDone, GAS_MARGIN_WEI, neededWei, networkApplies, progress,stepStates, stepsShown, type OnboardingFacts, type StepState } from "./steps";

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
    expect(stepStates(facts({ signedIn: false, wallet: { kind: "checking" } })).wallet).toBe("todo");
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

describe("the wallet and network steps, signed in or out, with a wallet in the page or the MetaMask app", () => {
  const off = { network: "unknown" } as const;
  const none = { kind: "none" } as const;
  const app = { kind: "none", app: true } as const;

  it.each<[string, Partial<OnboardingFacts>, StepState, StepState, boolean]>([
    ["signed in on a phone, the connection not seen", { wallet: app }, "done", "done", false],
    ["signed in on a desktop, no wallet seen", { wallet: none, ...off }, "done", "done", false],
    ["signed in, still looking for the wallet", { wallet: { kind: "checking" }, ...off }, "done", "todo", true],
    ["signed in, connected through the app, another chain", { wallet: { kind: "found", name: null, app: true }, network: "off" }, "done", "done", false],
    ["signed in, a wallet in the page on another chain", { network: "off" }, "done", "todo", true],
    ["signed out on a phone without a wallet", { wallet: app, signedIn: false, ...off }, "todo", "done", false],
    ["signed out on a desktop without a wallet", { wallet: none, signedIn: false, ...off }, "attention", "todo", true],
  ])("%s", (_name, over, wallet, network, applies) => {
    const f = facts(over);
    expect([stepStates(f).wallet, stepStates(f).network, networkApplies(f.wallet, f.signedIn)]).toEqual([wallet, network, applies]);
  });

  it("leaves a step that does not apply out of the path, not counting it as done", () => {
    const visitor = stepStates(facts({ wallet: app, signedIn: false, ...off }));
    expect(progress(visitor, ["wallet", "signIn", "tel", "play"], "network").map((s) => [s.id, s.done, s.current])).toEqual([["wallet", false, true], ["signIn", false, false], ["tel", false, false], ["play", false, false]]);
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
