import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import {
  contractIdentityProblems, earlierVoidNotes, earlierVoidProblems, ownerCoverageProblems, relayerSessionOrderProblems,
  skippedNonceNotes, skippedRelayerNonces, splitVoids,
} from "../../src/table/auditSession.js";
import { isAllowedVoidReason } from "../../src/table/auditVoid.js";
import { closeFailure, FAILURE_ORDER, sweepDecision } from "../../src/table/failureClose.js";
import { layoutPathFor } from "../../src/table/browser/film.js";
import { READING_GAP_MS, stableProblems, type LayoutProblem } from "../../src/table/browser/layoutGeometry.js";
import { nextStep } from "../../src/table/rescue.js";
import type { AuditInput, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import { firstBlockWhere } from "../../src/table/deployFile.js";
import { findDeploymentBlock, resumeRefusals, topUpAmounts, type ResumeFacts } from "../../src/table/resume.js";
import { PLAYER_FUNDING_WEI, RELAYER_FUNDING_WEI } from "../../src/table/config.js";
import { parsePlayArgs, resultStem, stopFileNotice } from "../../src/table/browser/playOptions.js";
import { buildFixture } from "./tableFixture.js";

const A = "0x00000000000000000000000000000000000000a1" as const;
const OWNER = "0x00000000000000000000000000000000000000c1" as const;
const RELAYER = "0x00000000000000000000000000000000000000b1" as const;
const STRANGER_OWNER = "0x00000000000000000000000000000000000000f1" as const;

const ok: ResumeFacts = { registryHasCode: true, vaultHasCode: true, ledgerHasCode: true, relayerMatches: true, openHand: 0n, seatedKeys: [] };

describe("resume: when the table is refused", () => {
  it("accepts a clean deployment", () => expect(resumeRefusals(ok)).toEqual([]));

  it("refuses contracts with no code, naming them", () => {
    const reasons = resumeRefusals({ ...ok, vaultHasCode: false, ledgerHasCode: false });
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("PlayerVault, HandLedger");
    expect(reasons[0]).toContain("no code on this chain");
  });

  it("refuses a relayer key that is not the table's relayer", () => {
    expect(resumeRefusals({ ...ok, relayerMatches: false }).join("\n")).toMatch(/not the table's relayer/);
  });

  it("refuses an open hand and a seat held by a run key", () => {
    const reasons = resumeRefusals({ ...ok, openHand: 9n, seatedKeys: ["player0", "player1"] });
    expect(reasons.join("\n")).toMatch(/hand 9 is open/);
    expect(reasons.join("\n")).toMatch(/player0, player1 still hold a seat/);
  });
});

describe("resume: top-up to the usual amounts", () => {
  it("tops up what was swept back and leaves a wallet that holds enough", () => {
    const t = topUpAmounts({ relayer: 147_000n, players: [0n, PLAYER_FUNDING_WEI + 1n] });
    expect(t.relayer).toBe(RELAYER_FUNDING_WEI - 147_000n);
    expect(t.players).toEqual([PLAYER_FUNDING_WEI, 0n]);
  });
});

describe("resume: command line, stop file and results name", () => {
  it("reads --resume with the run id and refuses a missing or odd id", () => {
    expect(parsePlayArgs(["real", "--resume", "2026-12-21T23-15-00-259Z"]).resume).toBe("2026-12-21T23-15-00-259Z");
    expect(parsePlayArgs([]).resume).toBeUndefined();
    expect(() => parsePlayArgs(["--resume"])).toThrow(/--resume needs/);
    expect(() => parsePlayArgs(["--resume", "../x"])).toThrow(/--resume needs/);
  });

  it("says so when it deletes a stop file left from an earlier session", () => {
    expect(stopFileNotice(false, "p")).toBeNull();
    expect(stopFileNotice(true, "results/real/play.stop")).toContain("results/real/play.stop");
  });

  it("gives a resumed session its own results file", () => {
    expect(resultStem({ resume: undefined }, "S")).toBe("play");
    expect(resultStem({ resume: "R" }, "S")).toBe("play.resume.S");
  });
});

const voidLog = (handId: bigint, block: bigint, reason = 1): ChainLog => ({ name: "HandVoided", blockNumber: block, logIndex: 0, transactionIndex: 0, timestamp: 0n, txHash: `0x${"cd".repeat(32)}`, args: { handId, reason } });

describe("audit: a void before the resume block", () => {
  it("is split from voids of this session", () => {
    const split = splitVoids([voidLog(4n, 100n, 1), voidLog(5n, 300n, 1)], 200n);
    expect(split.earlier).toEqual([{ handId: 4n, block: 100n, reason: 1 }]);
    expect(split.later).toEqual([5n]);
  });

  it("accepts only the voids the void rule accepted, whatever their reason", () => {
    expect([1, 2, 3, 4, 9].map(isAllowedVoidReason)).toEqual([true, false, false, true, false]);
    for (const reason of [1, 2, 3, 4, 9]) {
      const split = splitVoids([voidLog(7n, 100n, reason)], 200n);
      expect(earlierVoidProblems(split, []).join("\n")).toMatch(new RegExp(`hand 7 was voided in an earlier session for reason ${reason}`));
      expect(earlierVoidNotes(split, [])).toEqual([`hand 7 was voided in an earlier session (block 100, reason ${reason}, NOT accepted)`]);
      expect(earlierVoidProblems(split, [{ handId: "7", reason, outsideOwners: [OWNER] }])).toEqual([]);
      expect(earlierVoidNotes(split, [{ handId: "7", reason, outsideOwners: [OWNER] }])[0]).toContain(`(block 100, reason ${reason}, accepted): outside owner ${OWNER} was dealt in`);
    }
  });

  it("fails a resumed audit whose earlier void has a reason outside the allow-list, and always reports the void", () => {
    const { input } = buildFixture({ voidHandIndex: 2 });
    const voidedAt = input.logs.find((l) => l.name === "HandVoided");
    const id = voidedAt?.args.handId as bigint;
    const base: AuditInput = { ...input, expected: { ...input.expected, voidedHands: [] }, session: { startBlock: (voidedAt?.blockNumber as bigint) + 1n, relayerNonceAtStart: 0 } };
    const refused = auditRun(base);
    expect(refused.problems.join("\n")).toMatch(new RegExp(`hand ${id} was voided in an earlier session for reason 2`));
    expect(refused.notes?.join("\n")).toContain(`hand ${id} was voided in an earlier session (block ${voidedAt?.blockNumber}, reason 2, NOT accepted)`);
  });

  it("is a problem of a started hand on both sides of the resume block, and the earlier one is named as such", () => {
    const { input: fixture } = buildFixture({ voidHandIndex: 2 });
    const input: AuditInput = { ...fixture, logs: fixture.logs.map((l) => (l.name === "HandVoided" ? { ...l, args: { ...l.args, reason: 1 } } : l)) };
    const voidedAt = input.logs.find((l) => l.name === "HandVoided");
    expect(voidedAt).toBeDefined();
    const id = voidedAt?.args.handId as bigint;
    const base: AuditInput = { ...input, expected: { ...input.expected, voidedHands: [] } };
    const fresh = auditRun(base);
    expect(fresh.problems.join("\n")).toMatch(new RegExp(`hand ${id}: hand voided`));
    const earlier = auditRun({ ...base, session: { startBlock: (voidedAt?.blockNumber as bigint) + 1n, relayerNonceAtStart: 0 } });
    expect(earlier.problems.join("\n")).toMatch(new RegExp(`hand ${id}: hand voided`));
    expect(earlier.notes?.join("\n")).toContain(`hand ${id} was voided in an earlier session`);
    const later = auditRun({ ...base, session: { startBlock: voidedAt?.blockNumber as bigint, relayerNonceAtStart: 0 } });
    expect(later.problems.join("\n")).toMatch(new RegExp(`hand ${id}: hand voided`));
    expect(later.notes).toEqual([]);
  });
});

const GAP_TX = (nonce: number, block: bigint): ChainTx => ({
  hash: `0x${nonce.toString(16).padStart(64, "0")}`, from: RELAYER, to: null, nonce, value: 0n, blockNumber: block, timestamp: 0n, transactionIndex: 0, status: "success", gasUsed: 1n, gasLimit: 2n,effectiveGasPrice: 1n, fn: "x",
});

describe("audit: what the nonce check skips is stated", () => {
  const { input } = buildFixture({});
  const withTxs = (txs: ChainTx[]): AuditInput => ({ ...input, txs, addresses: { ...input.addresses, relayer: RELAYER } });

  it("lists the skipped gaps of the earlier sessions in a note", () => {
    const txs = withTxs([GAP_TX(0, 10n), GAP_TX(1, 11n), GAP_TX(4, 12n), GAP_TX(6, 13n), GAP_TX(7, 100n)]);
    expect(skippedRelayerNonces(txs, 100n)).toEqual([2, 3, 5]);
    expect(skippedNonceNotes(txs, 100n)[0]).toMatch(/skipped 3 gaps .*\(2, 3, 5\)/);
  });

  it("says nothing when there is no gap", () => {
    expect(skippedNonceNotes(withTxs([GAP_TX(0, 10n), GAP_TX(1, 11n), GAP_TX(2, 100n)]), 100n)).toEqual([]);
  });
});

describe("audit: an owner named by an event must be one the identity check covers", () => {
  const { input } = buildFixture({});
  const STRANGER = "0x00000000000000000000000000000000000000d1";
  const logsOf = (...logs: ChainLog[]): AuditInput => ({ ...input, logs, addresses: { ...input.addresses, players: [A], outsiders: [OWNER] } });

  it("fails when a Deposited, BoughtIn or SeatPaid event names an unknown owner", () => {
    const bought: ChainLog = { name: "BoughtIn", blockNumber: 12n, logIndex: 4, transactionIndex: 0, timestamp: 0n, txHash: `0x${"ab".repeat(32)}`, args: { table: 1, seat: 0, owner: STRANGER, amount: 5n } };
    expect(ownerCoverageProblems(logsOf(dep(A, 1n, 1), dep(OWNER, 1n, 2), bought)).join("\n")).toMatch(/owner 0x0+d1 appears in BoughtIn but is not among the run's bots or the outside owners/);
    expect(ownerCoverageProblems(logsOf(dep(STRANGER, 1n, 1))).join("\n")).toMatch(/appears in Deposited/);
    const seatPaid: ChainLog = { ...bought, name: "SeatPaid" };
    expect(ownerCoverageProblems(logsOf(seatPaid)).join("\n")).toMatch(/appears in SeatPaid/);
  });

  it("passes when every owner is a bot or an outsider, in either letter case, and reaches the identity check", () => {
    expect(ownerCoverageProblems(logsOf(dep(A, 1n, 1), dep(OWNER.toUpperCase().replace("0X", "0x"), 1n, 2)))).toEqual([]);
    const full: AuditInput = { ...logsOf(dep(A, 100n, 1), dep(STRANGER, 5n, 2)), balances: { ...input.balances, lobbyAfter: [100n], stackAfter: [0n], outsiderLobbyAfter: [0n], outsiderStackAfter: [0n] } };
    expect(contractIdentityProblems(full, 0n).join("\n")).toMatch(/owner 0x0+d1 appears in Deposited/);
  });
});

describe("audit: a resumed history with more owners than this session's bots", () => {
  const { input } = buildFixture({});
  const THIRD_BOT = "0x00000000000000000000000000000000000000e1";
  const EARLIER_OUTSIDER = "0x00000000000000000000000000000000000000e2";
  const event = (name: string, owner: string, i: number): ChainLog => ({ name, blockNumber: 5n, logIndex: i, transactionIndex: 0, timestamp: 0n, txHash: `0x${"ab".repeat(32)}`, args: { table: 1, seat: 2, owner, amount: 1n } });

  it("passes when an earlier session's third bot and an earlier outsider are among the discovered outsiders", () => {
    const logs = [dep(A, 1n, 1), dep(THIRD_BOT, 1n, 2), dep(EARLIER_OUTSIDER, 1n, 3), event("BoughtIn", THIRD_BOT, 4), event("SeatPaid", EARLIER_OUTSIDER, 5)];
    const covered: AuditInput = { ...input, logs, addresses: { ...input.addresses, players: [A], outsiders: [THIRD_BOT, EARLIER_OUTSIDER] } };
    expect(ownerCoverageProblems(covered)).toEqual([]);
  });

  it("fails an owner that was not discovered, and names the relayer and the operator as such", () => {
    const base: AuditInput = { ...input, addresses: { ...input.addresses, players: [A], outsiders: [], relayer: RELAYER, operator: OWNER } };
    expect(ownerCoverageProblems({ ...base, logs: [dep(THIRD_BOT, 1n, 1)] }).join("\n")).toMatch(/appears in Deposited but is not among the run's bots/);
    expect(ownerCoverageProblems({ ...base, logs: [dep(RELAYER, 1n, 1)] }).join("\n")).toMatch(/is the relayer: an operator account must never hold a seat/);
    expect(ownerCoverageProblems({ ...base, logs: [event("BoughtIn", OWNER, 1)] }).join("\n")).toMatch(/is the operator/);
  });
});

describe("a clean run must end with every seat empty", () => {
  it("passes with no seat held", () => {
    expect(closeFailure([])).toBeNull();
  });

  it("fails with a seat held, naming it, and with an unreadable seat list", () => {
    expect(closeFailure([3])).toBe("seat 3 still occupied at close");
    expect(closeFailure([1, 4])).toBe("seat 1 still occupied at close; seat 4 still occupied at close");
    expect(closeFailure(null)).toBe("seats could not be read at close");
  });
});

describe("the layout check without a film", () => {
  const p = (rule: string, a: string): LayoutProblem => ({ rule, a, b: "b", rectA: { x: 0, y: 0, w: 1, h: 1 }, rectB: { x: 0, y: 0, w: 1, h: 1 }, moment: "m" });

  it("counts only a problem both readings have", () => {
    expect(READING_GAP_MS).toBe(400);
    expect(stableProblems([p("r", "x"), p("r", "y")], [p("r", "y"), p("r", "z")]).map((q) => q.a)).toEqual(["y"]);
    expect(stableProblems([p("r", "x")], [])).toEqual([]);
  });

  it("writes the list next to the frames with a film, else to results/<mode>/layout.<session>.json", () => {
    expect(layoutPathFor("fork", "S1", true, "/r").replace(/\\/g, "/")).toBe("/r/fork/film/S1/layout.json");
    expect(layoutPathFor("fork", "S1", false, "/r").replace(/\\/g, "/")).toBe("/r/fork/layout.S1.json");
  });
});

describe("the rescue frees outside owners' seats", () => {
  const key = { label: "player0", address: A, seated: false, leaving: false, lobby: 0n };
  const base = { nowSeconds: 1_700_000_000, hand: null, timeouts: { act: 10, seed: 10, settle: 10 }, keys: [key], unswept: 0n, unclaimedFees: 0n };

  it("has the relayer drop an outside seat that is not yet leaving, never withdrawing the outsider's lobby", () => {
    expect(nextStep({ ...base, outside: [{ seat: 3, owner: OWNER, leaving: false }] })).toEqual({ kind: "removeSeat", seat: 3, owner: OWNER });
    expect(nextStep({ ...base, outside: [{ seat: 3, owner: OWNER, leaving: false }, { seat: 4, owner: STRANGER_OWNER, leaving: false }] })).toMatchObject({ seat: 3 });
  });

  it("never drops an outside seat while a hand is open: the seat keeps its full time to act, and is dropped once the hand is over", () => {
    const outside = [{ seat: 3, owner: OWNER, leaving: false }];
    const hand = { id: 7n, phase: 4, lastProgress: base.nowSeconds, actorLeaving: false };
    expect(nextStep({ ...base, hand, outside }).kind).toBe("wait");
    expect(nextStep({ ...base, hand: { ...hand, lastProgress: base.nowSeconds - 1_000 }, outside })).toEqual({ kind: "timeout" });
    expect(nextStep({ ...base, outside })).toMatchObject({ kind: "removeSeat" });
  });

  it("asks a run key to leave first, and moves on once an outside seat is already leaving", () => {
    expect(nextStep({ ...base, keys: [{ ...key, seated: true }], outside: [{ seat: 3, owner: OWNER, leaving: false }] })).toEqual({ kind: "leave", label: "player0" });
    expect(nextStep({ ...base, outside: [{ seat: 3, owner: OWNER, leaving: true }] })).toEqual({ kind: "done" });
    expect(nextStep(base)).toEqual({ kind: "done" });
  });
});

describe("the failure path: close the table, then withdraw, then sweep", () => {
  it("orders freeing seats before withdrawing before the sweep-back", () => {
    expect(FAILURE_ORDER).toEqual(["free-seats", "withdraw-lobbies", "sweep-back"]);
  });

  it("sweeps everything once no seat is occupied", () => {
    expect(sweepDecision(0, "run1", "fork")).toEqual({ sweepRelayer: true, skip: [], rescueCommand: null, reason: null });
  });

  it("keeps the relayer funded and names the rescue command while any seat is occupied, or when the seats cannot be read", () => {
    const held = sweepDecision(2, "run1", "real");
    expect(held.sweepRelayer).toBe(false);
    expect(held.skip).toEqual(["relayer"]);
    expect(held.rescueCommand).toBe("npm run adiri:table:rescue -- run1 real");
    expect(held.reason).toContain("2 seat(s) are still occupied");
    const unknown = sweepDecision(null, "run1", "fork");
    expect(unknown.sweepRelayer).toBe(false);
    expect(unknown.reason).toContain("could not be read");
  });

  const none = { unsweptRake: 0n, unclaimedFees: 0n, lobby: 0n };
  const command = "npm run adiri:table:rescue -- run1 real";

  it("names no command when nothing is left in the contracts", () => {
    expect(sweepDecision(0, "run1", "real", none).rescueCommand).toBeNull();
  });

  it.each([
    ["rake", { ...none, unsweptRake: 1n }],
    ["hand fees", { ...none, unclaimedFees: 1n }],
    ["a lobby balance", { ...none, lobby: 1n }],
  ])("names the command when only %s is left, and still sweeps the relayer", (_what, leftover) => {
    expect(sweepDecision(0, "run1", "real", leftover)).toEqual({ sweepRelayer: true, skip: [], rescueCommand: command, reason: null });
  });

  it("names the command when the balances cannot be read", () => {
    expect(sweepDecision(0, "run1", "real", null).rescueCommand).toBe(command);
  });
});

const dep = (owner: string, amount: bigint, i: number): ChainLog => ({ name: "Deposited", blockNumber: 10n, logIndex: i, transactionIndex: 0, timestamp: 0n, txHash: `0x${"ab".repeat(32)}`, args: { owner, amount } });
const wd = (owner: string, amount: bigint, i: number): ChainLog => ({ name: "Withdrawn", blockNumber: 11n, logIndex: i, transactionIndex: 0, timestamp: 0n, txHash: `0x${"ab".repeat(32)}`, args: { owner, amount } });

describe("audit: the contract-level identity over the whole history", () => {
  function inputWith(lobby: bigint): AuditInput {
    const { input } = buildFixture({});
    return {
      ...input,
      logs: [dep(A, 100n, 1), wd(A, 40n, 2), dep(OWNER, 50n, 3)],
      addresses: { ...input.addresses, players: [A], outsiders: [OWNER] },
      balances: { ...input.balances, lobbyAfter: [0n], stackAfter: [10n], outsiderLobbyAfter: [lobby], outsiderStackAfter: [0n] },
    };
  }

  it("closes to the rake: 100 - 40 - 10 lost by the bot and 50 - 0 - 40 by the owner is 60 wei", () => {
    expect(contractIdentityProblems(inputWith(40n), 60n)).toEqual([]);
  });

  it("does not close when a wei is missing", () => {
    expect(contractIdentityProblems(inputWith(41n), 60n).join("\n")).toMatch(/together lost 59 wei/);
  });
});

describe("audit: the relayer's nonces across sessions", () => {
  const tx = (nonce: number, block: bigint, index = 0): ChainTx => ({
    hash: `0x${nonce.toString(16).padStart(64, "0")}`, from: RELAYER, to: null, nonce, value: 0n, blockNumber: block, timestamp: 0n, transactionIndex: index, status: "success", gasUsed: 1n, gasLimit: 2n,effectiveGasPrice: 1n, fn: "x",
  });
  const inputOf = (txs: ChainTx[]): AuditInput => {
    const { input } = buildFixture({});
    return { ...input, txs, addresses: { ...input.addresses, relayer: RELAYER } };
  };

  it("allows a gap left by an earlier transaction without a log, and needs this session to start at the nonce read at its start", () => {
    // earlier: nonces 0,1,2 then a sweep back at 3 (no log, not seen); this session starts at 4
    const txs = [tx(0, 10n), tx(1, 11n), tx(2, 12n), tx(4, 100n), tx(5, 101n)];
    expect(relayerSessionOrderProblems(inputOf(txs), 100n, 4)).toEqual([]);
  });

  it("flags a gap inside this session, a wrong start, and an earlier nonce out of order", () => {
    expect(relayerSessionOrderProblems(inputOf([tx(0, 10n), tx(4, 100n), tx(6, 101n)]), 100n, 4).join("\n")).toMatch(/not consecutive/);
    expect(relayerSessionOrderProblems(inputOf([tx(0, 10n), tx(5, 100n)]), 100n, 4).join("\n")).toMatch(/first relayer nonce is 5, expected 4/);
    expect(relayerSessionOrderProblems(inputOf([tx(0, 12n), tx(1, 11n)]), 100n, 4).join("\n")).toMatch(/not after/);
  });
});

describe("finding the deployment block", () => {
  it("binary-searches the first block that has the code, with few reads", async () => {
    let reads = 0;
    const found = await firstBlockWhere(async (b) => {
      reads += 1;
      return b >= 555_946n;
    }, 0n, 556_100n);
    expect(found).toBe(555_946n);
    expect(reads).toBeLessThan(25);
  });

  it("is null when the code is not there at the head", async () => {
    expect(await firstBlockWhere(async () => false, 0n, 100n)).toBeNull();
  });

  const client = (code: (block: bigint) => string | undefined | Error) => ({
    getBlockNumber: async (): Promise<bigint> => 1_000n,
    getCode: async ({ blockNumber }: { blockNumber: bigint }): Promise<string | undefined> => {
      const c = code(blockNumber);
      if (c instanceof Error) throw c;
      return c;
    },
  });

  it("returns the block whose predecessor has no code", async () => {
    expect(await findDeploymentBlock(client((b) => (b >= 400n ? "0x6080" : "0x")), A)).toBe(400n);
  });

  it("fails, and does not return a later block, when the code was there one block earlier", async () => {
    // a node that answers differently on a second read of block 399: the search finds 400, the check one block earlier sees code
    const seen = new Set<bigint>();
    const flaky = client((b) => {
      if (b >= 400n) return "0x6080";
      if (b === 399n && seen.has(b)) return "0x6080";
      seen.add(b);
      return "0x";
    });
    await expect(findDeploymentBlock(flaky, A)).rejects.toThrow(/has code before block 400/);
  });

  it("fails when the node cannot answer eth_getCode for old blocks", async () => {
    await expect(findDeploymentBlock(client((b) => (b === 1_000n ? "0x6080" : new Error("missing trie node"))), A)).rejects.toThrow(/cannot answer eth_getCode for old blocks/);
  });

  it("fails when the registry has no code at all", async () => {
    await expect(findDeploymentBlock(client(() => "0x"), A)).rejects.toThrow(/no code at/);
  });
});
