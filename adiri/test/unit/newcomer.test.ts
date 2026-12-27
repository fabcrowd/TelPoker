import type { Page } from "@playwright/test";
import { numberToHex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { ADIRI } from "../../src/network.js";
import { auditTables, combinedSnapshot, logsOfTable, type TableReading } from "../../src/table/auditTables.js";
import { parseNewcomerArgs } from "../../src/table/browser/newcomer/args.js";
import { CAP_REFUSAL, cashOutProblems, claimOutcome, claimProblems, directClaimProblems, lobbyRowProblems, netOfSeats, walletAddProblems } from "../../src/table/browser/newcomer/expect.js";
import { depositFor, pickTables } from "../../src/table/browser/newcomer/flow.js";
import type { TableInfo } from "../../src/table/browser/newcomer/context.js";
import { perTable, rolesOf } from "../../src/table/browser/newcomer/forkStack.js";
import { lobbyProblems } from "../../src/table/browser/newcomer/lobbyLayout.js";
import { claimToExpect } from "../../src/table/browser/newcomer/hosted.js";
import { recoveryPlan, runPlan } from "../../src/table/browser/newcomer/recovery.js";
import { UNKNOWN_CHAIN_CODE, WalletChains } from "../../src/table/browser/newcomer/walletChain.js";
import { PlayerWallet } from "../../src/table/browser/walletBridge.js";
import { RunLog, type Actor } from "../../src/table/chain.js";
import { buildFixture } from "./tableFixture.js";

const ADIRI_HEX = numberToHex(ADIRI.chainId);
const addParams = { chainId: ADIRI_HEX, chainName: ADIRI.chainName, nativeCurrency: ADIRI.nativeCurrency, rpcUrls: [...ADIRI.rpcUrls], blockExplorerUrls: [...(ADIRI.blockExplorerUrls ?? [])] };

describe("the claim a running site would send", () => {
  const faucet = { enabled: true, amountWei: "1000000000000000000", available: true, claim: null };

  it("does not stop the run when only this network has used up its claims of the day", () => {
    expect(claimToExpect(faucet)).toBe(10n ** 18n);
    expect(claimToExpect({ ...faucet, available: false, networkLimited: true })).toBe(10n ** 18n);
  });

  it("stops the run when the faucet is empty or off", () => {
    expect(() => claimToExpect({ ...faucet, available: false })).toThrow("would not send a claim");
    expect(() => claimToExpect({ ...faucet, enabled: false })).toThrow("would not send a claim");
  });
});

describe("the answer to Claim", () => {
  it("is the transfer when the step says the chips were sent, in both modes", () => {
    expect(claimOutcome("real", "Sent 50,000 chips.", "50,000")).toBe("sent");
    expect(claimOutcome("fork", "Sent 50,000 chips.", "50,000")).toBe("sent");
  });

  it("is the day's cap when a running site's step shows the refusal", () => {
    expect(claimOutcome("real", `Your wallet holds 0 chips.${CAP_REFUSAL}`, "50,000")).toBe("cap");
  });

  it("is neither for any other words, and never the cap on a fork", () => {
    expect(claimOutcome("real", "The claim failed. Please try again.", "50,000")).toBe("other");
    expect(claimOutcome("real", "The claim is out of test TEL for today.", "50,000")).toBe("other");
    expect(claimOutcome("fork", CAP_REFUSAL, "50,000")).toBe("other");
  });
});

describe("a newcomer's wallet", () => {
  it("refuses a switch to a chain it does not know with 4902, and knows it after an add", () => {
    const chains = new WalletChains(1);
    expect(() => chains.handle("wallet_switchEthereumChain", { chainId: ADIRI_HEX })).toThrow(expect.objectContaining({ code: UNKNOWN_CHAIN_CODE }));
    expect(chains.chainId).toBe(1);
    chains.handle("wallet_addEthereumChain", addParams);
    expect([chains.chainId, chains.added]).toEqual([ADIRI.chainId, [addParams]]);
    chains.handle("wallet_switchEthereumChain", { chainId: "0x1" });
    chains.handle("wallet_switchEthereumChain", { chainId: ADIRI_HEX });
    expect(chains.chainId).toBe(ADIRI.chainId);
  });

  it("is what the injected provider answers from when the run gives one", async () => {
    let ask: ((method: string, params: unknown[]) => Promise<unknown>) | undefined;
    const actor = { signer: { publicClient: {}, guard: (fn: () => unknown) => fn() } } as unknown as Actor;
    const wallet = new PlayerWallet(actor, {} as PrivateKeyAccount, new RunLog(), new WalletChains(1));
    await wallet.install({ exposeFunction: async (_: string, fn: typeof ask) => void (ask = fn), addInitScript: async () => undefined } as unknown as Page);
    expect(await ask!("eth_chainId", [])).toEqual({ ok: true, result: "0x1" });
    expect(await ask!("wallet_switchEthereumChain", [{ chainId: ADIRI_HEX }])).toMatchObject({ ok: false, code: UNKNOWN_CHAIN_CODE });
    expect(await ask!("wallet_addEthereumChain", [addParams])).toEqual({ ok: true, result: null });
    expect(await ask!("eth_chainId", [])).toEqual({ ok: true, result: ADIRI_HEX });
  });
});

describe("the network the page adds", () => {
  it("must equal the preset in every field", () => {
    expect(walletAddProblems(addParams, ADIRI)).toEqual([]);
    expect(walletAddProblems({ ...addParams, rpcUrls: ["https://example.org"] }, ADIRI)).toHaveLength(1);
    expect(walletAddProblems({ ...addParams, nativeCurrency: { ...ADIRI.nativeCurrency, decimals: 2 } }, ADIRI)).toHaveLength(1);
    expect(walletAddProblems(undefined, ADIRI)).toHaveLength(5);
  });
});

describe("the newcomer's money", () => {
  const claim = { claimWei: 500n, value: 500n, fee: 7n, toIsNewcomer: true, faucetBefore: 1_000n, faucetAfter: 493n, newcomerBefore: 0n, newcomerAfter: 500n };

  it("accepts a claim where the faucet pays the amount and its gas", () => {
    expect(claimProblems(claim)).toEqual([]);
    expect(claimProblems({ ...claim, faucetAfter: 500n })).toHaveLength(1);
    expect(claimProblems({ ...claim, newcomerAfter: 499n })).toHaveLength(1);
  });

  const direct = { claimWei: 500n, toWalletWei: 10n, value: 500n, fee: 7n, toIsVault: true, faucetBefore: 1_000n, faucetAfter: 493n, walletBefore: 0n, walletAfter: 10n, lobbyBefore: 0n, lobbyAfter: 490n, nonce: 0 };

  it("accepts a direct claim that splits the amount between the lobby balance and the wallet, with no transaction of the newcomer", () => {
    expect(directClaimProblems(direct)).toEqual([]);
    expect(directClaimProblems({ ...direct, walletAfter: 0n, lobbyAfter: 500n })).toHaveLength(2);
    expect(directClaimProblems({ ...direct, lobbyAfter: 489n })).toHaveLength(1);
    expect(directClaimProblems({ ...direct, faucetAfter: 500n })).toHaveLength(1);
    expect(directClaimProblems({ ...direct, toIsVault: false })).toHaveLength(1);
    expect(directClaimProblems({ ...direct, nonce: 1 })).toEqual(["the newcomer's wallet has sent 1 transaction(s), expected none"]);
  });

  it("counts what the owner's seats paid out less what they bought in", () => {
    const logs = [
      { name: "BoughtIn", args: { owner: "0xAb", amount: 100n } },
      { name: "SeatPaid", args: { owner: "0xab", amount: 80n } },
      { name: "SeatPaid", args: { owner: "0xcd", amount: 999n } },
      { name: "Deposited", args: { owner: "0xab", amount: 5_000n } },
    ];
    expect(netOfSeats(logs, "0xaB")).toBe(-20n);
  });

  it("wants claim - gas + net in the wallet, nothing in the vault and no unseen transaction", () => {
    const end = { claimWei: 1_000n, gasPaid: 30n, net: -20n, lobbyWei: 0n, walletWei: 950n, sent: 2, nonce: 2 };
    expect(cashOutProblems(end)).toEqual([]);
    expect(cashOutProblems({ ...end, walletWei: 949n })).toHaveLength(1);
    expect(cashOutProblems({ ...end, lobbyWei: 1n })).toHaveLength(1);
    expect(cashOutProblems({ ...end, nonce: 3 })).toHaveLength(1);
  });
});

describe("the lobby's rows", () => {
  const table = { id: 2, smallBlind: 500_000_000_000n * 10n, bigBlind: 10_000_000_000_000n, minBuyIn: 200_000_000_000_000n, maxBuyIn: 1_000_000_000_000_000n, maxSeats: 6, houseBots: 2, startBots: 2 };
  const row = { name: "Table 22 bots join when you sit", blinds: "Blinds (chips) 50 / 100", buyIn: "Buy-in (chips) 2,000 – 10,000" };

  it("shows the figures that follow from the wei values and the bot label", () => {
    expect(lobbyRowProblems(table, row)).toEqual([]);
    expect(lobbyRowProblems(table, { ...row, name: "Table 2" })).toHaveLength(1);
    expect(lobbyRowProblems({ ...table, houseBots: 0 }, row)).toHaveLength(1);
    // A live table whose bots were all voted out: none would join, and the lobby says nothing about joining.
    expect(lobbyRowProblems({ ...table, startBots: 0 }, { ...row, name: "Table 2" })).toEqual([]);
    expect(lobbyRowProblems(table, { ...row, blinds: "5 / 10" })).toHaveLength(1);
  });

  it("finds a sideways scroll, a small hit area on a phone and small text", () => {
    const reading = { scrollWidth: 390, width: 390, controls: [{ name: "a", left: 0, right: 100, hit: { w: 100, h: 44 } }], texts: [{ name: "p", px: 14 }] };
    expect(lobbyProblems(reading, true, "m", "phone")).toEqual([]);
    const bad = { scrollWidth: 500, width: 390, controls: [{ name: "a", left: 0, right: 500, hit: { w: 100, h: 20 } }], texts: [{ name: "p", px: 9 }] };
    expect(lobbyProblems(bad, true, "m", "phone")).toHaveLength(4);
  });
});

describe("which tables the run plays", () => {
  const info = (id: number, houseBots: number, maxSeats: number, minBuyIn: bigint): TableInfo => ({ id, houseBots, maxSeats, minBuyIn }) as TableInfo;
  const tables = [info(1, 0, 6, 20_000n), info(2, 5, 6, 200n), info(3, 5, 6, 200n), info(4, 0, 6, 200n)];

  it("takes the cheap table without bots, two cheap bot tables and the dear table without bots", () => {
    const picked = pickTables(tables);
    expect([picked.quiet.id, picked.bots.id, picked.filled?.id, picked.straight.id]).toEqual([4, 2, 3, 1]);
    expect(depositFor(picked, 5_000n)).toBe(1_600n);
    expect(() => depositFor(picked, 300n)).toThrow(/too small/);
  });

  it("splits the run keys and writes the per-table lists", () => {
    const keys = { runId: "r", relayer: "0x1", treasury: "0x2", players: [0, 1, 2, 3, 4, 5].map((n) => ({ wallet: `0x${n}`, session: "0x" })) } as never;
    expect(rolesOf(keys, 3)).toEqual({ newcomer: "0x0", bots: ["0x1", "0x2", "0x3"], faucet: "0x4", probe: "0x5" });
    expect(perTable([{ tableId: 2, bot: 1 }, { tableId: 2, bot: 2 }, { tableId: 3, bot: 3 }], ["a", "b", "c"])).toBe("2:a,b;3:c");
  });
});

describe("the hosted mode's arguments", () => {
  const to = `0x${"ab".repeat(20)}`;

  it("takes --fork alone, or the site, the API and where to return the TEL", () => {
    expect(parseNewcomerArgs(["--fork"])).toEqual({ mode: "fork", headed: false, failAfterSit: false });
    expect(parseNewcomerArgs(["--fork", "--fail-after-sit"])).toMatchObject({ mode: "fork", failAfterSit: true });
    expect(parseNewcomerArgs(["--site", "https://a.example/", "--api", "https://b.example", "--return-to", to])).toMatchObject({
      mode: "hosted", site: "https://a.example", api: "https://b.example",
    });
  });

  it.each([
    [[]],
    [["--site", "https://a.example", "--api", "https://b.example"]],
    [["--site", "https://a.example", "--api", "https://b.example", "--return-to", "0x12"]],
    [["--site", "https://a.example/x", "--api", "https://b.example", "--return-to", to]],
    [["--fork", "--site", "https://a.example"]],
    [["--bogus"]],
    [["--site", "https://a.example", "--api", "https://b.example", "--return-to", to, "--fail-after-sit"]],
    [["--fork", "--recover", "2026-12-22T01-02-03-004Z"]],
    [["--recover", "../../launch", "--api", "https://b.example", "--return-to", to]],
    [["--recover", "2026-12-22T01-02-03-004Z", "--api", "https://b.example"]],
  ])("refuses %j", (argv) => {
    expect(() => parseNewcomerArgs(argv)).toThrow();
  });

  it("recovers a run with the API and the address alone", () => {
    expect(parseNewcomerArgs(["--recover", "2026-12-22T01-02-03-004Z", "--api", "https://b.example", "--return-to", to])).toMatchObject({
      mode: "recover", runId: "2026-12-22T01-02-03-004Z", api: "https://b.example",
    });
  });
});

describe("the recovery", () => {
  it("leaves every seat, then withdraws, then sends", () => {
    expect(recoveryPlan([0, 1], [2, 4]).map((s) => `${s.kind}${s.wallet}${s.kind === "leave" ? `@${s.table}` : ""}`)).toEqual([
      "leave0@2", "leave0@4", "leave1@2", "leave1@4", "withdraw0", "withdraw1", "send0", "send1",
    ]);
  });

  it("goes on past a step that fails and one that hangs", async () => {
    const ran: string[] = [];
    const failures = await runPlan(
      recoveryPlan([0], [1]),
      async (step) => {
        ran.push(step.kind);
        if (step.kind === "leave") throw new Error("refused");
        if (step.kind === "withdraw") await new Promise(() => undefined);
      },
      { leave: 20, withdraw: 20, send: 20 },
    );
    expect(ran).toEqual(["leave", "withdraw", "send"]);
    expect(failures).toEqual(["leave table 1 (wallet 0): refused", "withdraw (wallet 0): no result within 0.02 s"]);
  });
});

describe("the audit of several tables", () => {
  const { input } = buildFixture();
  const played: TableReading = { table: 1, config: input.config, handFee: input.config.handFee, snapshot: input.snapshots[input.snapshots.length - 1]! };
  const empty: TableReading = { ...played, table: 2, snapshot: { ...played.snapshot, unswept: 0n, unclaimedFees: 0n, committed: 0n, seatStacks: [0n, 0n] } };

  it("passes a clean run with a second, unused table", () => {
    const report = auditTables(input, [played, empty]);
    expect(report.problems).toEqual([]);
    expect(report.settledByTable).toEqual({ 1: report.settled, 2: 0 });
  });

  it("adds the tables' balances up against the two contracts", () => {
    expect(combinedSnapshot([played, played]).seatStacks).toHaveLength(2 * played.snapshot.seatStacks.length);
    const short = { ...empty, snapshot: { ...empty.snapshot, unswept: 1n } };
    expect(auditTables(input, [played, short]).problems.some((p) => p.includes("HandLedger holds"))).toBe(true);
  });

  it("sorts the ledger's logs by table and refuses a hand of a table it was not given", () => {
    expect(logsOfTable(input.logs, 2)).toEqual([]);
    expect(logsOfTable(input.logs, 1).every((l) => l.args.owner === undefined || l.args.table === 1)).toBe(true);
    expect(auditTables(input, [empty]).problems.some((p) => p.includes("was not audited"))).toBe(true);
  });
});
