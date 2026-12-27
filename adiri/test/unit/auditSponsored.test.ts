import { keccak256, toHex, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import { COUNTED_KINDS } from "../../src/table/auditMoney.js";
import type { AuditInput, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import { buildFixture, FIXTURE } from "./tableFixture.js";

// A sponsored first deposit (PlayerVault.sponsorDeposit): another account pays the lobby balance and a part to the wallet.

const FAUCET = "0x0000000000000000000000000000000000004001" as Address;
const PART = 70n;
const player = FIXTURE.players[0] as Address;

/** The clean run, with the first player's own deposit made by the faucet instead: the player sends no such transaction. */
function sponsored(options: { fellBack?: boolean } = {}): AuditInput {
  const { input } = buildFixture();
  const own = input.txs.find((t) => t.from === player && t.fn === "depositAndAuthorize") as ChainTx;
  const tx: ChainTx = { ...own, from: FAUCET, nonce: 0, fn: "sponsorDeposit", value: FIXTURE.deposit + PART, sponsored: { owner: player, toWallet: PART } };
  const lobby = input.logs.find((l) => l.txHash === own.hash) as ChainLog;
  const part: ChainLog = { ...lobby, logIndex: lobby.logIndex + 1, name: options.fellBack === true ? "Deposited" : "SponsoredToWallet", args: { owner: player, amount: PART } };
  const counts = input.expected.txCounts;
  // The wallet keeps the deposit and the fee it did not pay; the part arrives unless the send failed and it went to the lobby.
  const kept = FIXTURE.deposit + own.gasUsed * own.effectiveGasPrice + (options.fellBack === true ? 0n : PART);
  const b = input.balances;
  const fellBack = options.fellBack === true ? PART : 0n;
  return {
    ...input,
    txs: input.txs.map((t) => (t === own ? tx : t)),
    logs: [...input.logs, part],
    // A part that fell back stays in the lobby: the player never withdrew it, so it is there at the end.
    snapshots: input.snapshots.map((s) => ({ ...s, vaultBalance: s.vaultBalance + fellBack, lobby: s.lobby.map((v, i) => (i === 0 ? v + fellBack : v)) })),
    balances: { ...b, walletAfter: b.walletAfter.map((v, i) => (i === 0 ? v + kept : v)), lobbyAfter: b.lobbyAfter.map((v, i) => (i === 0 ? v + fellBack : v)) },
    expected: { ...input.expected, txCounts: { ...counts, depositAndAuthorize: (counts.depositAndAuthorize ?? 0) - 1, sponsorDeposit: 1 } },
  };
}

const changeLog = (input: AuditInput, name: string, change: (l: ChainLog) => ChainLog | null): AuditInput => {
  const hash = input.txs.find((t) => t.fn === "sponsorDeposit")?.hash;
  return { ...input, logs: input.logs.flatMap((l) => (l.txHash === hash && l.name === name ? (change(l) ?? []) : l)) };
};
const problemsOf = (input: AuditInput): string => auditRun(input).problems.join("\n");

describe("the audit and a sponsored deposit", () => {
  it("passes a run whose first deposit the faucet paid, with a part sent to the wallet", () => {
    expect(auditRun(sponsored()).problems).toEqual([]);
  });

  it("passes one whose wallet part fell back to the lobby balance", () => {
    expect(auditRun(sponsored({ fellBack: true })).problems).toEqual([]);
  });

  it("notices a lobby amount that is less than what was sent", () => {
    const broken = changeLog(sponsored(), "Deposited", (l) => ({ ...l, args: { ...l.args, amount: (l.args.amount as bigint) - 1n } }));
    expect(problemsOf(broken)).toMatch(/sponsorDeposit 0x\w+ sent 3070 wei, its events account for 3069/);
  });

  it("notices a missing lobby deposit, and a missing wallet part", () => {
    expect(problemsOf(changeLog(sponsored(), "Deposited", () => null))).toMatch(/sent 3070 wei, its events account for 70/);
    expect(problemsOf(changeLog(sponsored(), "SponsoredToWallet", () => null))).toMatch(/sent 3070 wei, its events account for 3000/);
  });

  it("notices a wallet part that is not the call's, though the sum is right", () => {
    const moved = changeLog(changeLog(sponsored(), "SponsoredToWallet", (l) => ({ ...l, args: { ...l.args, amount: PART + 5n } })), "Deposited", (l) => ({ ...l, args: { ...l.args, amount: (l.args.amount as bigint) - 5n } }));
    expect(problemsOf(moved)).toMatch(/the wallet part is 75 wei, the call asked for 70/);
  });

  it("notices a deposit credited to another owner than the call names", () => {
    const other = changeLog(sponsored(), "Deposited", (l) => ({ ...l, args: { ...l.args, owner: FIXTURE.players[1] } }));
    expect(problemsOf(other)).toMatch(/credits .* but the call names/);
  });

  it("notices a wallet that did not receive its part", () => {
    const input = sponsored();
    const short = { ...input, balances: { ...input.balances, walletAfter: input.balances.walletAfter.map((v, i) => (i === 0 ? v - PART : v)) } };
    expect(problemsOf(short)).toMatch(/player 0: wallet changed by/);
  });

  it("notices a SponsoredToWallet event outside a sponsored deposit", () => {
    const input = sponsored();
    const other = input.logs.find((l) => l.name === "Withdrawn") as ChainLog;
    const stray: ChainLog = { ...other, logIndex: other.logIndex + 1, txHash: keccak256(toHex("stray")) as Hex, name: "SponsoredToWallet", args: { owner: player, amount: 1n } };
    expect(problemsOf({ ...input, logs: [...input.logs, stray] })).toMatch(/SponsoredToWallet .* not a successful sponsorDeposit/);
  });

  const withClaim = (input: AuditInput, claimWei: bigint): AuditInput => ({ ...input, expected: { ...input.expected, claimWei } });

  it("notices an owner who got more than one claim amount in total", () => {
    expect(auditRun(withClaim(sponsored(), FIXTURE.deposit + PART)).problems).toEqual([]);
    expect(problemsOf(withClaim(sponsored(), FIXTURE.deposit + PART - 1n))).toMatch(/got 3070 wei from the faucet, more than one claim of 3069/);
  });

  it("says so when the claim amount is not known", () => {
    expect(auditRun(sponsored()).notes?.join("\n")).toMatch(/claim amount is not known/);
    expect(auditRun(withClaim(sponsored(), FIXTURE.deposit + PART)).notes?.join("\n")).not.toMatch(/claim amount/);
    expect(auditRun(buildFixture().input).notes?.join("\n")).not.toMatch(/claim amount/);
  });

  it("counts sponsored deposits against the runner", () => {
    expect(COUNTED_KINDS).toContain("sponsorDeposit");
  });
});
