import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import type { AuditInput, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import type { Entry } from "../../src/results.js";
import { scannedCounts } from "../../src/table/browser/finish.js";
import { buildResults } from "../../src/table/tableResults.js";
import { buildFixture, FIXTURE } from "./tableFixture.js";

// HandLedger.act returns false, and emits nothing, when its seq is not the next one: a player's action that a timeout overtook.

const clean = buildFixture().input;
const HASH = `0x${"ab".repeat(32)}` as const;
const isRelayer = (t: ChainTx): boolean => t.from === FIXTURE.relayer;

/** One more relayer `act` at the end of the chain, successful and without a log. */
function withSilentAct(act: ChainTx["act"], change: Partial<ChainTx> = {}, base: AuditInput = clean): AuditInput {
  const last = base.txs.filter(isRelayer).at(-1) as ChainTx;
  const tx: ChainTx = { ...last, hash: HASH, fn: "act", nonce: last.nonce + 1, blockNumber: last.blockNumber + 1n, status: "success", ...(act !== undefined ? { act } : {}), ...change };
  return { ...base, txs: [...base.txs, tx] };
}

const turnOf = (l: ChainLog): { handId: bigint; seq: number } => ({ handId: l.args.handId as bigint, seq: l.args.seq as number });
const applied = clean.logs.find((l) => l.name === "Acted" && l.args.timedOut === false) as ChainLog;
const overtaker = clean.logs.find((l) => l.name === "Acted" && l.args.timedOut === true) as ChainLog;
const late = turnOf(overtaker);

/** The clean run with the ordinary action sent by its player's own wallet (`actDirect`): the relayer's later nonces close up and the player pays the gas. */
function playedDirectly(): AuditInput {
  const tx = clean.txs.find((t) => t.hash === applied.txHash) as ChainTx;
  const player = applied.args.seat as number;
  const counts = clean.expected.txCounts;
  return {
    ...clean,
    txs: clean.txs.map((t) => (t === tx ? { ...t, fn: "actDirect", from: FIXTURE.players[player] as ChainTx["from"], nonce: 1 } : isRelayer(t) && t.nonce > tx.nonce ? { ...t, nonce: t.nonce - 1 } : t)),
    balances: { ...clean.balances, walletAfter: clean.balances.walletAfter.map((w, i) => (i === player ? w - tx.gasUsed * tx.effectiveGasPrice : w)) },
    expected: { ...clean.expected, txCounts: { ...counts, act: (counts.act ?? 0) - 1, actDirect: 1 } },
  };
}

const resultsOf = (input: AuditInput): Entry[] =>
  buildResults({
    mode: "fork", chainId: 1, rpcUrl: "x", clientVersion: "x", startedAt: "x", testAddress: FIXTURE.operator, report: auditRun(input), txs: [], sweeps: [], rngSeed: 1, failure: undefined,
    plan: { playerCount: 3, perPlayerWei: 0n, relayerWei: 0n, operatorReserveWei: 0n, totalWei: 0n },
  }).entries;

describe("an act that arrived late", () => {
  it("fails as a duplicate when an ordinary action of the relayer had taken its turn: neither a timeout nor the player overtook it", () => {
    const twice = turnOf(applied);
    const report = auditRun(withSilentAct(twice));
    expect(report.summary.lateActs).toEqual([]);
    expect(report.problems).toContain(`duplicate act: ${HASH} repeats hand ${twice.handId} seq ${twice.seq}, which the action in ${applied.txHash} had taken`);
  });

  it("passes when a timeout had already taken its turn, and the summary lists it", () => {
    const report = auditRun(withSilentAct(late));
    expect(report.problems).toEqual([]);
    expect(report.summary.lateActs).toEqual([{ hash: HASH, handId: String(late.handId), seq: late.seq, by: "timeout" }]);
    expect(report.notes).toContain("1 late act(s) overtaken by a timeout");
    expect(report.notes?.join("\n")).toContain(`late act, no effect: hand ${late.handId} seq ${late.seq} ${HASH}`);
  });

  it("passes when the player's own transaction had taken its turn, listed apart from the timeouts", () => {
    const turn = turnOf(applied);
    const input = withSilentAct(turn, {}, playedDirectly());
    expect(auditRun(playedDirectly()).problems).toEqual([]);
    const report = auditRun(input);
    expect(report.problems).toEqual([]);
    expect(report.summary.lateActs).toEqual([{ hash: HASH, handId: String(turn.handId), seq: turn.seq, by: "player" }]);
    expect(report.notes).toContain("1 late act(s) overtaken by the player's own transaction");
    expect(report.notes?.join("\n")).not.toContain("overtaken by a timeout");
    expect(resultsOf(input).find((e) => e.id === "table.lateActsPlayer")?.sampleSize).toBe(1);
    expect(resultsOf(input).find((e) => e.id === "table.lateActs")).toBeUndefined();
    const counts = scannedCounts({ logged: {}, known: [], txs: input.txs, logs: input.logs, addresses: input.addresses, outsiders: [] });
    expect(counts.act).toBe(clean.txs.filter((t) => t.fn === "act").length - 1);
  });

  it("stays a duplicate when the transaction that took the turn is not in the data: its sender is unknown", () => {
    const direct = playedDirectly();
    const input = withSilentAct(turnOf(applied), {}, { ...direct, txs: direct.txs.filter((t) => t.hash !== applied.txHash) });
    const report = auditRun(input);
    expect(report.summary.lateActs).toEqual([]);
    expect(report.problems.join("\n")).toMatch(/duplicate act: /);
  });

  it("is left out of the runner's scan counts, so both counts agree", () => {
    const input = withSilentAct(late);
    const counts = scannedCounts({ logged: {}, known: [], txs: input.txs, logs: input.logs, addresses: input.addresses, outsiders: [] });
    expect(counts.act).toBe(clean.txs.filter((t) => t.fn === "act").length);
  });

  it("still fails when nothing had taken that turn: an act of a seq no Acted event shows", () => {
    const report = auditRun(withSilentAct({ handId: late.handId, seq: 999 }));
    expect(report.summary.lateActs).toEqual([]);
    expect(report.problems.join("\n")).toMatch(/the audit read \d+ transactions, the runner counted/);
  });

  it("still fails when the turn was taken only later, or the calldata could not be read", () => {
    expect(auditRun(withSilentAct(late, { blockNumber: 1n })).summary.lateActs).toEqual([]);
    expect(auditRun(withSilentAct(undefined)).summary.lateActs).toEqual([]);
  });

  it("still fails an act whose Acted event is missing where the engine expects one", () => {
    const tx = clean.txs.find((t) => t.hash === applied.txHash) as ChainTx;
    const txs = clean.txs.map((t) => (t === tx ? { ...t, act: turnOf(applied) } : t));
    const report = auditRun({ ...clean, txs, logs: clean.logs.filter((l) => l !== applied) });
    expect(report.summary.lateActs).toEqual([]);
    expect(report.problems.join("\n")).toMatch(new RegExp(`hand ${turnOf(applied).handId}`));
    expect(report.problems.join("\n")).toMatch(/act: the logs show/);
  });

  it("is written to the results file", () => {
    const entries = resultsOf(withSilentAct(late));
    expect(entries.find((e) => e.id === "table.lateActs")?.sampleSize).toBe(1);
    expect(entries.find((e) => e.id === "table.lateActsPlayer")).toBeUndefined();
  });
});
