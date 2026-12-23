import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { drainKeys, drainOptions, handRefusal, planKey, planLine, returnRefusal, type KeyState } from "../../src/launch/drainPlan.js";
import { GAS } from "../../src/table/config.js";

const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const RETURN_TO = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const FEE = 1_000n;
const flags = (over: Record<string, string | null> = {}): Map<string, string> => {
  const all: Record<string, string | null> = { "--return-to": RETURN_TO, "--server-stopped": "", "--bots-stopped": "", "--admin-stopped": "", ...over };
  return new Map(Object.entries(all).filter((e): e is [string, string] => e[1] !== null));
};
const state = (over: Partial<KeyState> = {}): KeyState => ({ walletWei: 10n ** 15n, lobbyWei: 0n, seats: [], mined: 0, pending: 0, ...over });

describe("the arguments of launch:drain", () => {
  it("drains the faucet, gift and bot keys by default, never the relayer or the operator", () => {
    expect(drainOptions(flags())).toEqual({ returnTo: RETURN_TO, groups: ["faucet", "gifts", "bots"], dryRun: false });
    expect(drainOptions(flags({ "--keys": "operator,bots,relayer", "--dry-run": "", "--admin-stopped": null }))).toEqual({ returnTo: RETURN_TO, groups: ["bots", "relayer", "operator"], dryRun: true });
  });

  it.each<[string, Record<string, string | null>, RegExp]>([
    ["no return address", { "--return-to": null }, /--return-to is needed/],
    ["an address without its checksum", { "--return-to": RETURN_TO.toLowerCase() }, /checksummed/],
    ["a wrong checksum", { "--return-to": RETURN_TO.replace("aA", "Aa") }, /checksummed/],
    ["the zero address", { "--return-to": addr(0) }, /zero address/],
    ["no word on the server", { "--server-stopped": null }, /--server-stopped/],
    ["no word on the bots", { "--bots-stopped": null }, /--bots-stopped/],
    ["gifts without the admin process stopped", { "--admin-stopped": null }, /--admin-stopped/],
    ["an unknown group", { "--keys": "bots,treasury" }, /unknown key group "treasury"/],
    ["a group twice", { "--keys": "bots,bots" }, /twice/],
  ])("refuses %s", (_label, over, message) => {
    expect(() => drainOptions(flags(over))).toThrow(message);
  });

  it("names one key per house bot of the record's tables, the operator last", () => {
    const tables = [{ id: 1, config: {} }, { id: 2, config: { houseBots: 2 } }, { id: 3, config: { houseBots: 1 } }];
    expect(drainKeys(["faucet", "bots", "operator"], tables)).toEqual(["faucet", "bot-1", "bot-2", "bot-3", "operator"]);
  });

  it("refuses a return address that is one of the drained keys, or a contract of the deployment", () => {
    const keys = [{ name: "faucet" as const, address: addr(1) }];
    expect(returnRefusal(addr(1), keys, [addr(9)])).toMatch(/faucet key, which is being drained/);
    expect(returnRefusal(addr(9), keys, [addr(9)])).toMatch(/contract of this deployment/);
    expect(returnRefusal(addr(2), keys, [addr(9)])).toBeNull();
  });
});

describe("what moves from one key", () => {
  it("is the wallet's balance minus the transfer's gas, the same math as sweepBack", () => {
    expect(planKey(state(), FEE)).toEqual({ kind: "drain", atLeastWei: 10n ** 15n - GAS.transfer * FEE });
  });

  it("leaves a wallet that cannot pay its own transfer as dust", () => {
    expect(planKey(state({ walletWei: GAS.transfer * FEE }), FEE)).toEqual({ kind: "nothing" });
    expect(planKey(state({ walletWei: GAS.transfer * FEE + 1n }), FEE)).toEqual({ kind: "drain", atLeastWei: 1n });
  });

  it("counts the seat's stack and the lobby balance, less the gas of every step", () => {
    const gas = (GAS.requestLeave + GAS.withdraw + GAS.transfer) * FEE;
    expect(planKey(state({ lobbyWei: 500n, seats: [{ table: 2, stack: 700n }] }), FEE)).toEqual({ kind: "drain", atLeastWei: 10n ** 15n + 1_200n - gas });
  });

  it("says how much a bot with a seat or a lobby balance needs when it cannot pay its way out", () => {
    const needWei = (GAS.requestLeave + GAS.withdraw) * FEE;
    expect(planKey(state({ walletWei: needWei - 1n, seats: [{ table: 2, stack: 10n ** 16n }] }), FEE)).toEqual({ kind: "short", needWei });
    expect(planKey(state({ walletWei: 0n, lobbyWei: 1n }), FEE)).toEqual({ kind: "short", needWei: GAS.withdraw * FEE });
    expect(planKey(state({ walletWei: needWei, seats: [{ table: 2, stack: 10n ** 16n }] }), FEE).kind).toBe("drain");
  });

  it("refuses a key with a transaction on its way", () => {
    expect(planKey(state({ mined: 3, pending: 4 }), FEE)).toEqual({ kind: "pending", count: 1 });
  });

  it("prints the fund-bots command for a short bot", () => {
    expect(planLine("bot-2", addr(1), state({ lobbyWei: 1n }), { kind: "short", needWei: 10n ** 14n }, "--dir keys")).toContain("npm run launch:fund-bots -- --amount 0.0001 --dir keys");
  });
});

describe("a hand in play", () => {
  it("means the server is not stopped", () => {
    expect(handRefusal([{ table: 2, hand: 5n }])).toMatch(/table 2 has hand 5 open.*Nothing was sent/);
    expect(handRefusal([])).toBeNull();
  });
});
