import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import { scannedCounts } from "../../src/table/browser/finish.js";
import { judgedVoids } from "../../src/table/deployFile.js";
import { buildResults } from "../../src/table/tableResults.js";
import type { Address } from "viem";
import type { AuditInput, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import { buildFixture, FIXTURE, type FixtureOptions } from "./tableFixture.js";

const clean = buildFixture();
const HASH = `0x${"cd".repeat(32)}` as const;

/** One more relayer transaction at the end of the chain that the chain refused: it emitted nothing. */
function withReverted(fn: string, change: Partial<ChainTx> = {}, input: AuditInput = clean.input): AuditInput {
  const own = input.txs.filter((t) => t.from === FIXTURE.relayer);
  const last = own[own.length - 1] as ChainTx;
  const relayed = fn === "buyIn" || fn === "requestLeave" ? { relayed: { player: FIXTURE.players[0] as Address, ...(fn === "buyIn" ? { seat: 0, amount: 250n } : {}) } } : {};
  const tx: ChainTx = { ...last, hash: HASH, fn, nonce: last.nonce + 1, blockNumber: last.blockNumber + 1n, status: "reverted", ...relayed, ...change };
  return { ...input, txs: [...input.txs, tx] };
}

describe("a reverted relayer transaction the server is built to survive", () => {
  it.each([
    ["timeout", "TooEarly"], ["timeout", "BadPhase"], ["voidHand", "NotVoidable"], ["buyIn", "SeatTaken"], ["buyIn", "InsufficientBalance"], ["buyIn", "BadSigner"],
    ["requestLeave", "NotSeated"], ["requestLeave", "AlreadyLeaving"], ["requestLeave", "NonceAlreadyUsed"],
    ["openHand", "NotEnoughPlayers"], ["openHand", "PausedError"],
  ])("%s refused with %s: passes, and the report lists it with its reason", (fn, revertReason) => {
    const report = auditRun(withReverted(fn, { revertReason }));
    expect(report.problems).toEqual([]);
    expect(report.summary.toleratedReverts).toEqual([{ hash: HASH, fn, reason: revertReason }]);
    expect(report.notes?.join("\n")).toContain(`1 tolerated reverted relayer transactions: ${fn} ${HASH} (${revertReason})`);
  });

  it.each(["openHand", "timeout", "voidHand", "buyIn", "requestLeave"])("%s that the node could not replay: passes, listed as not checked", (fn) => {
    const report = auditRun(withReverted(fn));
    expect(report.problems).toEqual([]);
    expect(report.summary.toleratedReverts).toEqual([{ hash: HASH, fn, reason: "reason not checked" }]);
  });

  it.each([["timeout", "UnknownHand"], ["voidHand", "TooEarly"], ["buyIn", "BadAmount"], ["requestLeave", "NotRelayer"], ["requestLeave", "no revert"], ["openHand", "HandAlreadyOpen"], ["openHand", "SeedHashUsed"]])("%s refused with %s: fails", (fn, revertReason) => {
    const report = auditRun(withReverted(fn, { revertReason }));
    expect(report.problems).toEqual([`transaction ${HASH} (${fn}) reverted for a reason the server is not built to survive: ${revertReason}`]);
    expect(report.summary.toleratedReverts).toEqual([]);
  });

  it.each(["openHand", "timeout", "voidHand", "buyIn", "requestLeave"])("%s that used its whole gas limit: fails, whatever the replay says", (fn) => {
    const report = auditRun(withReverted(fn, { gasUsed: FIXTURE.gasLimit }));
    expect(report.problems).toEqual([`transaction ${HASH} (${fn}) ran out of gas: it used its whole limit of ${FIXTURE.gasLimit}`]);
    expect(report.summary.toleratedReverts).toEqual([]);
  });

  /** The clean run cut just after the buy-ins, where every player is seated and none has left yet. */
  const seated = (): AuditInput => {
    const opened = clean.input.logs.find((l) => l.name === "HandOpened") as ChainLog;
    return { ...clean.input, logs: clean.input.logs.filter((l) => l.blockNumber < opened.blockNumber), txs: clean.input.txs.filter((t) => t.blockNumber < opened.blockNumber) };
  };
  const revertProblems = (input: AuditInput): string[] => auditRun(input).problems.filter((p) => p.includes(HASH));

  it("a refused leave fails when that player never left, and passes once any exit paid the seat", () => {
    const stuck = withReverted("requestLeave", {}, seated());
    expect(revertProblems(stuck).join("\n")).toMatch(/\(requestLeave\) reverted, and its player 0x\w+ still holds a seat at the end/);
    const last = stuck.logs[stuck.logs.length - 1] as ChainLog;
    const paid: ChainLog = { ...last, name: "SeatPaid", blockNumber: last.blockNumber + 5n, args: { table: 1, seat: 0, owner: FIXTURE.players[0], amount: 200n } };
    expect(revertProblems({ ...stuck, logs: [...stuck.logs, paid] })).toEqual([]);
  });

  it("a refused buy-in that was not replayed needs an explanation in the logs: seat taken, already seated, too little in the lobby, or a later buy-in", () => {
    const fresh = "0x00000000000000000000000000000000000000d7" as const;
    const base = seated();
    const last = base.logs[base.logs.length - 1] as ChainLog;
    const funded: AuditInput = { ...base, logs: [...base.logs, { ...last, name: "Deposited", logIndex: last.logIndex + 1, args: { owner: fresh, amount: 1_000n } }] };
    const refused = (seat: number, player: Address = fresh, input = funded): string[] => revertProblems(withReverted("buyIn", { relayed: { player, seat, amount: 250n } }, input));
    expect(refused(4).join("\n")).toMatch(/\(buyIn\) reverted, its reason could not be checked and the logs do not explain it/);
    expect(refused(1)).toEqual([]);
    expect(refused(4, FIXTURE.players[0] as Address)).toEqual([]);
    expect(refused(4, fresh, base)).toEqual([]);
    const later: AuditInput = { ...funded, logs: [...funded.logs, { ...last, name: "BoughtIn", blockNumber: last.blockNumber + 9n, args: { table: 1, seat: 4, owner: fresh, amount: 250n } }] };
    expect(refused(4, fresh, later)).toEqual([]);
  });

  it("a refused buy-in or leave whose calldata names no player fails", () => {
    for (const fn of ["buyIn", "requestLeave"]) expect(revertProblems(withReverted(fn, { relayed: undefined })).join("\n")).toMatch(/names no player/);
  });

  it.each(["settle", "startHand", "act", "claimHandFees", "removeSeat"])("%s: still fails", (fn) => {
    const report = auditRun(withReverted(fn));
    expect(report.problems.join("\n")).toContain(`transaction ${HASH} (${fn}) did not succeed`);
    expect(report.summary.toleratedReverts).toEqual([]);
  });

  it("fails when the sender is not the relayer, or the target is not the ledger", () => {
    expect(auditRun(withReverted("timeout", { from: FIXTURE.operator })).problems.join("\n")).toMatch(/did not succeed/);
    expect(auditRun(withReverted("timeout", { to: FIXTURE.vault })).problems.join("\n")).toMatch(/did not succeed/);
  });

  it("still has to pay a fee and keep the nonce order", () => {
    expect(auditRun(withReverted("timeout", { effectiveGasPrice: 0n })).problems.join("\n")).toMatch(/paid a fee of 0/);
    expect(auditRun(withReverted("timeout", { nonce: 10_000 })).problems).not.toEqual([]);
  });

  it("is left out of the runner's scan counts, every other scanned transaction is counted", () => {
    const input = withReverted("timeout");
    const counts = scannedCounts({ logged: {}, known: [], txs: input.txs, addresses: input.addresses, outsiders: [] });
    const settledTimeouts = input.txs.filter((t) => t.fn === "timeout" && t.status === "success").length;
    expect(counts.timeout).toBe(settledTimeouts);
    const settle = withReverted("settle");
    expect(scannedCounts({ logged: {}, known: [], txs: settle.txs, addresses: settle.addresses, outsiders: [] }).settle).toBe(settle.txs.filter((t) => t.fn === "settle").length);
  });

  it("is written to the results file with its hash and function name", () => {
    const report = auditRun(withReverted("timeout"));
    const file = buildResults({
      mode: "fork", chainId: 1, rpcUrl: "x", clientVersion: "x", startedAt: "x", testAddress: FIXTURE.operator, report, txs: [], sweeps: [], rngSeed: 1, failure: undefined,
      plan: { playerCount: 3, perPlayerWei: 0n, relayerWei: 0n, operatorReserveWei: 0n, totalWei: 0n },
    });
    expect(file.entries.find((e) => e.id === "table.toleratedReverts")?.value).toBe(JSON.stringify([{ hash: HASH, fn: "timeout", reason: "reason not checked" }]));
  });
});

/** The voided fixture as an open-table run: the third player is an outside owner unless `botsOnly`. */
function openTable(options: FixtureOptions, rule: "real" | "fork", botsOnly = false): AuditInput {
  const { input } = buildFixture(options);
  const b = input.balances;
  const expected = { ...input.expected, coverage: "settled-only" as const, ...(rule === "real" ? { outsiderVoids: { ownAddresses: botsOnly ? FIXTURE.players : FIXTURE.players.slice(0, 2) } } : {}) };
  if (botsOnly) return { ...input, expected };
  return {
    ...input,
    expected,
    addresses: { ...input.addresses, players: input.addresses.players.slice(0, 2), outsiders: input.addresses.players.slice(2) },
    balances: {
      ...b, walletBefore: b.walletBefore.slice(0, 2), walletAfter: b.walletAfter.slice(0, 2), lobbyAfter: b.lobbyAfter.slice(0, 2), stackAfter: b.stackAfter.slice(0, 2),
      outsiderLobbyAfter: b.lobbyAfter.slice(2), outsiderStackAfter: b.stackAfter.slice(2),
    },
  };
}

describe("a void of the current session with an outside owner dealt in", () => {
  const seedRound = { voidHandIndex: 2, voidReason: 1, voidInSeedRound: true };

  it("a stall void in the seed round on the real chain passes and is listed", () => {
    const report = auditRun(openTable(seedRound, "real"));
    expect(report.problems).toEqual([]);
    expect(report.summary.toleratedVoids).toEqual([{ handId: "3", reason: 1, outsideOwners: [FIXTURE.players[2]] }]);
    expect(report.notes?.join("\n")).toMatch(/hand 3 was voided in this session \(reason 1\)/);
  });

  it("fails once the hand had started: from there only the relayer can stall it (a withheld settle)", () => {
    const report = auditRun(openTable({ voidHandIndex: 2, voidReason: 1 }, "real"));
    expect(report.problems).toEqual(["hand 3: hand voided (reason 1)"]);
    expect(report.summary.toleratedVoids).toEqual([]);
    expect(auditRun(openTable({ voidHandIndex: 4, voidReason: 4 }, "real")).problems).toEqual(["hand 5: hand voided (reason 4)"]);
  });

  it("a force exit passes only when the exiting seat is paid in the same transaction", () => {
    const input = openTable({ voidHandIndex: 4, voidReason: 4, voidInSeedRound: true }, "real");
    expect(auditRun(input).problems).toEqual([]);
    const voided = input.logs.find((l) => l.name === "HandVoided");
    const unpaid = { ...input, logs: input.logs.filter((l) => !(l.name === "SeatPaid" && l.txHash === voided?.txHash)) };
    expect(auditRun(unpaid).problems.join("\n")).toMatch(/hand 5: voided by a force exit, but no SeatPaid/);
  });

  it("fails on the fork, exactly as before", () => {
    expect(auditRun(openTable(seedRound, "fork")).problems).toEqual(["hand 3: hand voided (reason 1)"]);
  });

  it("fails when every dealt-in seat belongs to the run's own keys", () => {
    const report = auditRun(openTable(seedRound, "real", true));
    expect(report.problems).toEqual(["hand 3: hand voided (reason 1)"]);
    expect(report.summary.toleratedVoids).toEqual([]);
  });

  it("fails for a reason that is a dealer fault, whoever is dealt in", () => {
    expect(auditRun(openTable({ voidHandIndex: 2, voidReason: 2 }, "real")).problems).toEqual(["hand 3: hand voided (reason 2)"]);
  });

  it("is still checked in full: a wrong refund, a kept fee or a void before the seed deadline fails", () => {
    const input = openTable(seedRound, "real");
    const voided = input.logs.find((l) => l.name === "HandVoided") as ChainLog;
    const wrong = {
      ...input,
      logs: input.logs.map((l) => (l === voided ? { ...l, args: { ...l.args, refunds: (l.args.refunds as bigint[]).map((r, i) => (i === 0 ? r + 1n : r)) } } : l)),
    };
    expect(auditRun(wrong).problems.join("\n")).toMatch(/refunds .* differ from what was committed/);
    const charged: ChainLog = { ...voided, name: "HandFeeCharged", logIndex: voided.logIndex + 1, args: { handId: 3n, feePerSeat: FIXTURE.config.handFee, seats: 3 } };
    expect(auditRun({ ...input, logs: [...input.logs, charged] }).problems.join("\n")).toMatch(/did not give the fee back/);
    const early = { ...input, txs: input.txs.map((t) => (t.hash === voided.txHash ? { ...t, timestamp: t.timestamp - BigInt(FIXTURE.config.seedTimeout) } : t)) };
    expect(auditRun(early).problems.join("\n")).toMatch(/hand 3: stall void .* before its deadline/);
  });
});

/** The same run read by a session that was resumed right after the void. */
function resumedAfterVoid(input: AuditInput, judged?: Record<string, { reason: number; file: string }>): AuditInput {
  const voided = input.logs.find((l) => l.name === "HandVoided") as ChainLog;
  const startBlock = voided.blockNumber + 1n;
  const relayerNonceAtStart = input.txs.filter((t) => t.from === input.addresses.relayer && t.blockNumber < startBlock).length;
  return { ...input, session: { startBlock, relayerNonceAtStart }, expected: { ...input.expected, ...(judged !== undefined ? { judgedVoids: judged } : {}) } };
}

describe("a void of an earlier session follows the same rule as one of this session", () => {
  const seedRound = { voidHandIndex: 2, voidReason: 1, voidInSeedRound: true };
  const started = { voidHandIndex: 2, voidReason: 1 };
  const aboutVoids = (input: AuditInput): string[] => auditRun(input).problems.filter((p) => /void/.test(p));
  const refused = (hand: number, reason: number): RegExp => new RegExp(`hand ${hand}: hand voided \\(reason ${reason}\\)[^]*hand ${hand} was voided in an earlier session for reason ${reason}`);

  it("a seed-round stall with an outside owner dealt in passes, with a note and in the summary", () => {
    const input = resumedAfterVoid(openTable(seedRound, "real"));
    const report = auditRun(input);
    expect(aboutVoids(input)).toEqual([]);
    expect(report.summary.toleratedVoids).toEqual([{ handId: "3", reason: 1, outsideOwners: [FIXTURE.players[2]] }]);
    expect(report.notes?.join("\n")).toMatch(/hand 3 was voided in an earlier session \(block \d+, reason 1, accepted\)/);
    expect(report.notes?.join("\n")).not.toContain("voided in this session");
  });

  it("a hand that had started fails, for a stall and for a force exit", () => {
    expect(aboutVoids(resumedAfterVoid(openTable(started, "real"))).join("\n")).toMatch(refused(3, 1));
    expect(aboutVoids(resumedAfterVoid(openTable({ voidHandIndex: 4, voidReason: 4 }, "real"))).join("\n")).toMatch(refused(5, 4));
  });

  it("fails on the fork, and when only the run's own keys were dealt in", () => {
    expect(aboutVoids(resumedAfterVoid(openTable(seedRound, "fork"))).join("\n")).toMatch(refused(3, 1));
    expect(aboutVoids(resumedAfterVoid(openTable(seedRound, "real", true))).join("\n")).toMatch(refused(3, 1));
  });

  it("a void that the earlier session's results file already reported as a problem is listed with that file, not reported again", () => {
    const file = "play.R.failed.json";
    const input = resumedAfterVoid(openTable(started, "real"), { "3": { reason: 1, file } });
    const report = auditRun(input);
    expect(aboutVoids(input)).toEqual([]);
    expect(report.summary.toleratedVoids).toEqual([{ handId: "3", reason: 1, outsideOwners: [FIXTURE.players[2]], judgedIn: file }]);
    expect(report.notes?.join("\n")).toMatch(/hand 3 was voided in an earlier session .*already reported as a problem in play\.R\.failed\.json/);
  });

  it("a record does not cover another reason, another hand, a dealer fault or a void of this session", () => {
    const file = "play.R.failed.json";
    expect(aboutVoids(resumedAfterVoid(openTable(started, "real"), { "3": { reason: 4, file } })).join("\n")).toMatch(refused(3, 1));
    expect(aboutVoids(resumedAfterVoid(openTable(started, "real"), { "4": { reason: 1, file } })).join("\n")).toMatch(refused(3, 1));
    expect(aboutVoids(resumedAfterVoid(openTable({ voidHandIndex: 2, voidReason: 2 }, "real"), { "3": { reason: 2, file } })).join("\n")).toMatch(refused(3, 2));
    const input = openTable(started, "real");
    expect(auditRun({ ...input, expected: { ...input.expected, judgedVoids: { "3": { reason: 1, file } } } }).problems).toEqual(["hand 3: hand voided (reason 1)"]);
  });
});

describe("the voids an earlier session's results file reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "judged-"));
  mkdirSync(join(dir, "real"));
  const write = (name: string, body: string): void => writeFileSync(join(dir, "real", name), body);
  const problems = "2 problem(s):\nhand 3: hand voided (reason 1)\nhand 3 was voided in an earlier session for reason 1";
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("are read from the failed files of that run only, from the audit's own problem list", () => {
    write("play.R1.failed.json", JSON.stringify({ failure: problems }));
    write("play.resume.S2.R1.failed.json", JSON.stringify({ failure: "1 problem(s):\nhand 8: hand voided (reason 4)" }));
    write("play.R2.failed.json", JSON.stringify({ failure: "1 problem(s):\nhand 5: hand voided (reason 1)" }));
    write("play.resume.S3.R1.failed.json", JSON.stringify({ failure: "the server exited\nhand 6: hand voided (reason 1)" }));
    write("play.resume.S4.R1.failed.json", "{ cut off");
    expect(judgedVoids("R1", "real", dir)).toEqual({ "3": { reason: 1, file: "play.R1.failed.json" }, "8": { reason: 4, file: "play.resume.S2.R1.failed.json" } });
  });

  it("are none when the run has no failed file or the folder does not exist", () => {
    expect(judgedVoids("R9", "real", dir)).toEqual({});
    expect(judgedVoids("R1", "fork", dir)).toEqual({});
  });
});

describe("stacks carry over from one hand to the next", () => {
  it("a fee debited from the wrong seat fails although every total is right", () => {
    const { input } = buildFixture({ wrongFeeSeatIndex: 2 });
    const problems = auditRun(input).problems;
    expect(problems.join("\n")).toMatch(/hand 4: seat 0 opened with \d+, its last stack .* is \d+/);
    expect(problems.join("\n")).toMatch(/hand 4: seat 1 opened with \d+, its last stack .* is \d+/);
  });

  it("a seat that opens a hand without ever buying in fails", () => {
    const { input } = clean;
    const first = input.logs.findIndex((l) => l.name === "BoughtIn");
    expect(auditRun({ ...input, logs: input.logs.filter((_, i) => i !== first) }).problems.join("\n")).toMatch(/hand 1: seat 0 opened with 200, but no buy-in/);
  });

  it("a seat paid out something else than its stack fails", () => {
    const { input } = clean;
    const i = input.logs.map((l) => l.name).lastIndexOf("SeatPaid");
    const bad = { ...input, logs: input.logs.map((l, k) => (k === i ? { ...l, args: { ...l.args, amount: (l.args.amount as bigint) + 1n } } : l)) };
    expect(auditRun(bad).problems.join("\n")).toMatch(/seat \d was paid out \d+ .* its stack was \d+/);
  });
});

describe("the table's fee is the run's configured fee", () => {
  it("fails when the chain's handFee differs, zero included", () => {
    const { input } = clean;
    expect(auditRun({ ...input, expected: { ...input.expected, handFee: 3n } }).problems).toEqual(["the table's handFee on chain is 2 wei, the run is configured with 3 wei"]);
    expect(auditRun({ ...input, config: { ...input.config, handFee: 0n } }).problems.join("\n")).toContain("the table's handFee on chain is 0 wei, the run is configured with 2 wei");
  });
});
