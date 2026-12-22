import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import type { Address } from "viem";
import type { AuditInput, ChainLog, ChainTx } from "../../src/table/auditTypes.js";
import { removeSeatProblems, timeoutProblems } from "../../src/table/auditFees.js";
import { DATA_BREAKAGES } from "../../src/table/breakages.js";
import { buildFixture, DEFAULT_MIX, FIXTURE } from "./tableFixture.js";

const clean = buildFixture();
const voided = buildFixture({ voidHandIndex: 2 });
const withVoidExpected = (input: AuditInput): AuditInput => ({ ...input, expected: { ...input.expected, voidedHands: [3n] } });

const mapLogs = (input: AuditInput, pick: (l: ChainLog, i: number) => ChainLog | null): AuditInput => ({
  ...input,
  logs: input.logs.flatMap((l, i) => {
    const out = pick(l, i);
    return out === null ? [] : [out];
  }),
});

const firstIndex = (input: AuditInput, name: string): number => input.logs.findIndex((l) => l.name === name);
const hasProblem = (input: AuditInput, re: RegExp): boolean => auditRun(input).problems.some((p) => re.test(p));
const PROGRESS = new Set(["HandOpened", "HandStarted", "BlindPosted", "StreetDealt", "Acted"]);

describe("the fee rules pass a clean run", () => {
  it("finds no problem in a fixture with fees, a claim in the middle and a claim at the end", () => {
    expect(auditRun(clean.input).problems).toEqual([]);
    expect(auditRun(withVoidExpected(voided.input)).problems).toEqual([]);
  });

  it("puts the fee line in the summary", () => {
    const { fees } = auditRun(clean.input).summary;
    const charged = clean.input.logs.filter((l) => l.name === "HandFeeCharged").reduce((a, l) => a + (l.args.feePerSeat as bigint) * BigInt(l.args.seats as number), 0n);
    const relayerTxs = clean.input.txs.filter((t) => t.from === FIXTURE.relayer).length;
    expect(charged).toBeGreaterThan(0n);
    expect(fees).toEqual({
      charged: String(charged), refunded: "0", claimed: String(charged), unclaimed: "0",
      relayerGas: String(BigInt(relayerTxs) * FIXTURE.gasUsed * FIXTURE.gasPrice),
    });
  });

  it("counts a refund for a voided hand and no claim for it", () => {
    const { fees } = auditRun(withVoidExpected(voided.input)).summary;
    expect(BigInt(fees.refunded)).toBeGreaterThan(0n);
    expect(BigInt(fees.claimed)).toBe(BigInt(fees.charged) - BigInt(fees.refunded));
  });
});

describe("a hand whose fee is not accounted is reported", () => {
  it("HandFeeCharged missing", () => {
    const i = firstIndex(clean.input, "HandFeeCharged");
    expect(hasProblem(mapLogs(clean.input, (l, k) => (k === i ? null : l)), /HandFeeCharged/)).toBe(true);
  });

  it("HandFeeCharged with a fee that is not the table's handFee", () => {
    const i = firstIndex(clean.input, "HandFeeCharged");
    const bad = mapLogs(clean.input, (l, k) => (k === i ? { ...l, args: { ...l.args, feePerSeat: 1n } } : l));
    expect(hasProblem(bad, /feePerSeat 1 .*handFee 2/)).toBe(true);
  });

  it("HandFeeCharged with the wrong number of seats", () => {
    const i = firstIndex(clean.input, "HandFeeCharged");
    const bad = mapLogs(clean.input, (l, k) => (k === i ? { ...l, args: { ...l.args, seats: 5 } } : l));
    expect(hasProblem(bad, /HandFeeCharged.*seats 5/)).toBe(true);
  });

  it("two HandFeeCharged events for one hand", () => {
    const i = firstIndex(clean.input, "HandFeeCharged");
    const log = clean.input.logs[i] as ChainLog;
    const bad = { ...clean.input, logs: [...clean.input.logs, { ...log, logIndex: log.logIndex + 5 }] };
    expect(hasProblem(bad, /HandFeeCharged.*2 times|2 HandFeeCharged/)).toBe(true);
  });

  it("a voided hand without its HandFeeRefunded", () => {
    const bad = mapLogs(withVoidExpected(voided.input), (l) => (l.name === "HandFeeRefunded" ? null : l));
    expect(hasProblem(bad, /hand 3: .*HandFeeRefunded/)).toBe(true);
  });

  it("a refund that differs from the charge", () => {
    const bad = mapLogs(withVoidExpected(voided.input), (l) => (l.name === "HandFeeRefunded" ? { ...l, args: { ...l.args, feePerSeat: 1n } } : l));
    expect(hasProblem(bad, /hand 3: HandFeeRefunded .* HandFeeCharged/)).toBe(true);
  });

  it("a refund for a settled hand", () => {
    const i = firstIndex(clean.input, "HandFeeCharged");
    const log = clean.input.logs[i] as ChainLog;
    const bad = { ...clean.input, logs: [...clean.input.logs, { ...log, name: "HandFeeRefunded", logIndex: log.logIndex + 5 }] };
    expect(hasProblem(bad, /hand 1: .*HandFeeRefunded.*settled/)).toBe(true);
  });

  it("a seat dealt in with a stack at or below the fee", () => {
    const i = firstIndex(clean.input, "HandOpened");
    const bad = mapLogs(clean.input, (l, k) => (k === i ? { ...l, args: { ...l.args, stacks: [FIXTURE.config.handFee, ...(l.args.stacks as bigint[]).slice(1)] } } : l));
    expect(hasProblem(bad, /hand 1: .*stack .* hand fee/)).toBe(true);
  });
});

describe("the table balance includes the fees", () => {
  it("a final snapshot with unclaimed fees that the ledger does not hold", () => {
    const last = clean.input.snapshots.length - 1;
    const bad = { ...clean.input, snapshots: clean.input.snapshots.map((s, i) => (i === last ? { ...s, unclaimedFees: 3n } : s)) };
    expect(hasProblem(bad, /snapshot final .*HandLedger holds/)).toBe(true);
  });

  it("settled fees that were neither claimed nor left unclaimed", () => {
    const i = clean.input.logs.map((l) => l.name).lastIndexOf("HandFeesClaimed");
    const bad = mapLogs(clean.input, (l, k) => (k === i ? { ...l, args: { ...l.args, amount: (l.args.amount as bigint) - 1n } } : l));
    expect(hasProblem(bad, /HandFeesClaimed .* unclaimed .* settled hands/)).toBe(true);
  });

  it("a claim paid to an account that is not the table's relayer", () => {
    const i = firstIndex(clean.input, "HandFeesClaimed");
    const bad = mapLogs(clean.input, (l, k) => (k === i ? { ...l, args: { ...l.args, relayer: FIXTURE.operator } } : l));
    expect(hasProblem(bad, /HandFeesClaimed .*relayer/)).toBe(true);
  });

  it("a claim sent by an account that is not the relayer", () => {
    const hash = (clean.input.logs[firstIndex(clean.input, "HandFeesClaimed")] as ChainLog).txHash;
    const bad = { ...clean.input, txs: clean.input.txs.map((t) => (t.hash === hash ? { ...t, from: FIXTURE.operator } : t)) };
    expect(hasProblem(bad, /claimHandFees .*not the relayer/)).toBe(true);
  });

  it("the players together lose the rake and the fees of the settled hands, nothing else", () => {
    const bad = { ...clean.input, balances: { ...clean.input.balances, walletAfter: clean.input.balances.walletAfter.map((w, i) => (i === 0 ? w + 1n : w)) } };
    expect(hasProblem(bad, /rake plus fees/)).toBe(true);
  });
});

describe("a timeout, stall void or force exit waits for its deadline in block timestamps", () => {
  const timeoutIndex = clean.input.logs.findIndex((l, i) => {
    if (l.name !== "Acted" || l.args.timedOut !== true) return false;
    const tx = clean.input.txs.find((t) => t.hash === l.txHash);
    return tx !== undefined && l.timestamp - lastProgressBefore(clean.input, i) >= BigInt(FIXTURE.config.actTimeout);
  });

  function lastProgressBefore(input: AuditInput, index: number): bigint {
    const log = input.logs[index] as ChainLog;
    const before = input.logs.slice(0, index).filter((l) => PROGRESS.has(l.name) && l.args.handId === log.args.handId);
    return (before[before.length - 1] as ChainLog).timestamp;
  }

  const setStamp = (input: AuditInput, index: number, timestamp: bigint): AuditInput => {
    const target = input.logs[index] as ChainLog;
    return {
      ...input,
      logs: input.logs.map((l, i) => (i === index ? { ...l, timestamp } : l)),
      txs: input.txs.map((t) => (t.hash === target.txHash ? { ...t, timestamp } : t)),
    };
  };

  it("the fixture has a timeout that waited out actTimeout", () => {
    expect(timeoutIndex).toBeGreaterThan(0);
  });

  it("one second before the deadline is a problem, the deadline itself is not", () => {
    const progress = lastProgressBefore(clean.input, timeoutIndex);
    const early = setStamp(clean.input, timeoutIndex, progress + BigInt(FIXTURE.config.actTimeout) - 1n);
    expect(hasProblem(early, /timeout .* before its deadline/)).toBe(true);
    const exact = setStamp(clean.input, timeoutIndex, progress + BigInt(FIXTURE.config.actTimeout));
    expect(auditRun(exact).problems).toEqual([]);
  });

  /** The timeout sent by a player's own wallet: the sender, its nonce, the relayer's nonces and the fee it paid all follow. */
  const sentByPlayer = (input: AuditInput): AuditInput => {
    const player = FIXTURE.players[0] as Address;
    const moved = input.txs.find((t) => t.hash === (input.logs[timeoutIndex] as ChainLog).txHash) as ChainTx;
    const fee = moved.gasUsed * moved.effectiveGasPrice;
    const nonce = input.txs.filter((t) => t.from === player && t.blockNumber < moved.blockNumber).length;
    return {
      ...input,
      txs: input.txs.map((t) => {
        if (t === moved) return { ...t, from: player, nonce };
        if (t.from === moved.from && t.nonce > moved.nonce) return { ...t, nonce: t.nonce - 1 };
        return t.from === player && t.nonce >= nonce ? { ...t, nonce: t.nonce + 1 } : t;
      }),
      balances: { ...input.balances, walletAfter: input.balances.walletAfter.map((w, i) => (i === 0 ? w - fee : w)) },
    };
  };

  it("anyone may send the timeout: a player's wallet at the deadline is no problem, one second earlier is", () => {
    const deadline = lastProgressBefore(clean.input, timeoutIndex) + BigInt(FIXTURE.config.actTimeout);
    expect(auditRun(sentByPlayer(setStamp(clean.input, timeoutIndex, deadline))).problems).toEqual([]);
    const early = auditRun(sentByPlayer(setStamp(clean.input, timeoutIndex, deadline - 1n))).problems;
    expect(early).toHaveLength(1);
    expect(early[0]).toMatch(/timeout .* before its deadline/);
  });

  it("a seat that asked to leave may be timed out at once", () => {
    const leaving = clean.input.logs.findIndex((l, i) => l.name === "Acted" && l.args.timedOut === true && i !== timeoutIndex);
    expect(leaving).toBeGreaterThan(0);
    const log = clean.input.logs[leaving] as ChainLog;
    expect(log.timestamp - lastProgressBefore(clean.input, leaving)).toBeLessThan(BigInt(FIXTURE.config.actTimeout));
    expect(auditRun(clean.input).problems).toEqual([]);
  });

  /** The early timeout of breakage h, and in the same block just before it a leave of that seat sent as `fn` by `from`. */
  const earlyAfterLeave = (fn: string, from: Address): AuditInput => {
    const early = setStamp(clean.input, timeoutIndex, lastProgressBefore(clean.input, timeoutIndex) + 1n);
    const target = early.logs[timeoutIndex] as ChainLog;
    const tx = early.txs.find((t) => t.hash === target.txHash) as ChainTx;
    const seat = target.args.seat as number;
    const hash = `0x${"ef".repeat(32)}` as const;
    const leave: ChainLog = { ...target, name: "LeaveRequested", logIndex: target.logIndex - 1, txHash: hash, args: { table: 1, seat, owner: FIXTURE.players[seat], immediate: false } };
    return { ...early, logs: [...early.logs, leave], txs: [...early.txs, { ...tx, hash, fn, from }] };
  };
  const EARLY = /timeout .* before its deadline/;
  const REMOVED = /hand \d+: removeSeat 0xef\w+ at block \d+ marked seat \d as leaving while it was dealt in and not folded/;
  const actor = FIXTURE.players[(clean.input.logs[timeoutIndex] as ChainLog).args.seat as number] as Address;

  it("removeSeat on a dealt-in seat is a problem, and does not excuse the early timeout that follows it", () => {
    const input = earlyAfterLeave("removeSeat", FIXTURE.relayer);
    expect(hasProblem(input, REMOVED)).toBe(true);
    expect(hasProblem(input, EARLY)).toBe(true);
  });

  it("the player's own leave excuses it: relayed with its signature, or sent from the owner's wallet", () => {
    for (const input of [earlyAfterLeave("requestLeave", FIXTURE.relayer), earlyAfterLeave("requestLeaveDirect", actor)]) {
      expect(hasProblem(input, EARLY)).toBe(false);
      expect(hasProblem(input, REMOVED)).toBe(false);
    }
    expect(hasProblem(earlyAfterLeave("requestLeaveDirect", FIXTURE.operator), EARLY)).toBe(true);
  });

  it("removeSeat with no hand open, on a seat that is not in the hand, or after its fold is no problem", () => {
    const c = clean.input;
    const removal = (blockNumber: bigint, seat: number): ChainLog => ({ name: "LeaveRequested", blockNumber, logIndex: 0, transactionIndex: 0, txHash: "0xef", timestamp: 0n, args: { table: 1, seat, owner: actor, immediate: false } });
    const hand = (name: string, blockNumber: bigint, args: Record<string, unknown> = {}): ChainLog => ({ name, blockNumber, logIndex: 0, transactionIndex: 0, txHash: "0x01", timestamp: 0n, args: { handId: 1n, ...args } });
    const tx = { ...(c.txs[0] as ChainTx), hash: "0xef" as const, fn: "removeSeat", from: FIXTURE.relayer };
    const check = (...logs: ChainLog[]): string[] => removeSeatProblems({ ...c, logs, txs: [tx] });
    const open = hand("HandOpened", 10n, { seats: [0, 1] });
    expect(check(open, removal(11n, 0))).toHaveLength(1);
    expect(check(open, removal(11n, 2))).toEqual([]);
    expect(check(open, hand("Acted", 11n, { seat: 0, action: 0 }), removal(12n, 0))).toEqual([]);
    expect(check(open, hand("Acted", 11n, { seat: 0, action: 1 }), removal(12n, 0))).toHaveLength(1);
    for (const end of ["HandSettled", "HandVoided"]) expect(check(open, hand(end, 11n), removal(12n, 0))).toEqual([]);
  });

  const opened = (handId: bigint, at: bigint): ChainLog => ({ name: "HandOpened", blockNumber: 10n, logIndex: 0, transactionIndex: 0, txHash: "0x01", timestamp: at, args: { handId, seats: [0, 1] } });
  const started = (handId: bigint, at: bigint): ChainLog => ({ name: "HandStarted", blockNumber: 11n, logIndex: 0, transactionIndex: 0, txHash: "0x02", timestamp: at, args: { handId } });
  const voidLog = (handId: bigint, at: bigint, block: bigint): ChainLog => ({ name: "HandVoided", blockNumber: block, logIndex: 0, transactionIndex: 0, txHash: "0x03", timestamp: at, args: { handId, reason: 1 } });
  const inputOf = (logs: ChainLog[]): AuditInput => ({ ...clean.input, logs });

  it("a stall void in Opened waits for seedTimeout", () => {
    const c = FIXTURE.config;
    expect(timeoutProblems(inputOf([opened(1n, 100n), voidLog(1n, 100n + BigInt(c.seedTimeout) - 1n, 12n)]))).toHaveLength(1);
    expect(timeoutProblems(inputOf([opened(1n, 100n), voidLog(1n, 100n + BigInt(c.seedTimeout), 12n)]))).toEqual([]);
  });

  it("a stall void after HandStarted waits for settleTimeout", () => {
    const c = FIXTURE.config;
    expect(timeoutProblems(inputOf([opened(1n, 100n), started(1n, 110n), voidLog(1n, 110n + BigInt(c.settleTimeout) - 1n, 12n)]))).toHaveLength(1);
    expect(timeoutProblems(inputOf([opened(1n, 100n), started(1n, 110n), voidLog(1n, 110n + BigInt(c.settleTimeout), 12n)]))).toEqual([]);
  });
});

describe("the two new breakages are caught", () => {
  it.each(DATA_BREAKAGES.filter((b) => b.id === "g" || b.id === "h").map((b) => [`${b.id}: ${b.title}`, b] as const))("%s", (_name, b) => {
    expect(auditRun(b.mutate(clean.input)).problems.some((p) => b.expect.test(p))).toBe(true);
  });

  it("both exist", () => {
    expect(DATA_BREAKAGES.map((b) => b.id)).toEqual(expect.arrayContaining(["g", "h"]));
    expect(DATA_BREAKAGES).toHaveLength(12);
    expect(DEFAULT_MIX.length).toBeGreaterThan(0);
  });
});
