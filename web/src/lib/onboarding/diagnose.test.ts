import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { lobbyTable, TEL } from "../lobby/fixtures";
import { cheapestTable, diagnose } from "./diagnose";
import { GAS_MARGIN_WEI, stepStates } from "./steps";

const ME: MyAccount = { address: "0x00000000000000000000000000000000000000d4", profile: { bot: false, username: "bob", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const MIN = TEL / 25n;
const TABLES = [lobbyTable(1, 0)];

type Facts = Parameters<typeof diagnose>[0];
interface Case extends Partial<Omit<Facts, "states">> {
  me?: MyAccount | null;
  tables?: LobbyTableView[];
}
function kindOf({ me = ME, tables = TABLES, ...over }: Case) {
  const facts: Omit<Facts, "states"> = { wallet: { kind: "found", name: "MetaMask" }, network: "on", balances: { lobby: 0n, wallet: 0n }, seatedAt: null, seatHeld: false, settled: true, walletAccount: ME.address.toUpperCase().replace("0X", "0x"), ...over };
  const states = stepStates({ wallet: facts.wallet, network: facts.network, signedIn: me !== null, walletWei: null, lobbyWei: null, neededWei: 0n, claimed: false, claimable: null, seated: false });
  return diagnose({ ...facts, states }, me, tables);
}

describe("diagnose", () => {
  it.each<[string, Case, object]>([
    ["no wallet", { me: null, wallet: { kind: "none" }, settled: false }, { kind: "wallet" }],
    ["signed in, no wallet to be seen", { wallet: { kind: "none", app: true }, network: "unknown", walletAccount: null, balances: { lobby: 0n, wallet: MIN + GAS_MARGIN_WEI } }, { kind: "deposit", tableId: 1 }],
    ["signed in through the app, another chain", { wallet: { kind: "found", name: null, app: true }, network: "off", balances: { lobby: MIN, wallet: 0n } }, { kind: "ready", tableId: 1 }],
    ["facts still on their way", { settled: false }, { kind: "checking" }],
    ["another network", { network: "off" }, { kind: "network" }],
    ["a refused network", { network: "refused" }, { kind: "network" }],
    ["nobody signed in", { me: null }, { kind: "signIn" }],
    ["another account in the wallet", { walletAccount: "0x00000000000000000000000000000000000000ff" }, { kind: "otherAccount" }],
    ["a wallet that does not say its account", { walletAccount: null, balances: { lobby: MIN, wallet: 0n } }, { kind: "ready", tableId: 1 }],
    ["only full tables", { tables: [lobbyTable(1, 6)], balances: { lobby: MIN, wallet: 0n } }, { kind: "noSeat" }],
    ["only halted tables", { tables: [lobbyTable(1, 0, { status: "halted" })], balances: { lobby: MIN, wallet: 0n } }, { kind: "noTables" }],
    ["no username", { me: { ...ME, profile: null } }, { kind: "username" }],
    ["no table", { tables: [], balances: null }, { kind: "noTables" }],
    ["unreadable balances", { balances: null }, { kind: "unreadable" }],
    ["nothing anywhere", {}, { kind: "getTel" }],
    ["a buy-in in the wallet but nothing for gas", { balances: { lobby: 0n, wallet: MIN } }, { kind: "getTel" }],
    ["a buy-in and gas in the wallet", { balances: { lobby: 0n, wallet: MIN + GAS_MARGIN_WEI } }, { kind: "deposit", tableId: 1 }],
    ["a lobby balance the wallet can top up", { balances: { lobby: MIN - 1n, wallet: 1n + GAS_MARGIN_WEI } }, { kind: "deposit", tableId: 1 }],
    ["a lobby balance one wei short and an empty wallet", { balances: { lobby: MIN - 1n, wallet: 0n } }, { kind: "getTel" }],
    ["a full lobby balance", { balances: { lobby: MIN, wallet: 0n } }, { kind: "ready", tableId: 1 }],
    ["a seat, whatever the wallet's network", { network: "off", seatedAt: 3 }, { kind: "seated", tableId: 3, held: false }],
    ["a held seat", { seatedAt: 3, seatHeld: true }, { kind: "seated", tableId: 3, held: true }],
  ])("%s", (_name, facts, expected) => {
    expect(kindOf(facts)).toEqual(expected);
  });
});

describe("cheapestTable", () => {
  const cheap = { minBuyIn: "5" };
  it("takes the smallest buy-in with a free seat, and a full table only when all are full", () => {
    expect(cheapestTable([lobbyTable(1, 0), lobbyTable(2, 0, cheap)])?.id).toBe(2);
    expect(cheapestTable([lobbyTable(1, 0), lobbyTable(2, 6, cheap)])?.id).toBe(1);
    expect(cheapestTable([lobbyTable(1, 6), lobbyTable(2, 6, cheap)])?.id).toBe(2);
    expect(cheapestTable([])).toBeNull();
  });
});
