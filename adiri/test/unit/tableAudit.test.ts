import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import { isSidePotHand } from "../../src/table/auditCoverage.js";
import { replayHands } from "../../src/table/auditHands.js";
import type { AuditInput, ChainLog } from "../../src/table/auditTypes.js";
import { DATA_BREAKAGES, type DataBreakage } from "../../src/table/breakages.js";
import { describePots } from "../../src/table/potInfo.js";
import { buildFixture, DEFAULT_MIX, FIXTURE } from "./tableFixture.js";

const clean = buildFixture();

describe("the audit passes a clean run", () => {
  it("finds no problem in the hand-built chain", () => {
    expect(auditRun(clean.input).problems).toEqual([]);
  });

  it("summarizes hands and transactions by kind", () => {
    const { summary } = auditRun(clean.input);
    expect(summary.hands).toBe(DEFAULT_MIX.length);
    expect(summary.settled).toBe(DEFAULT_MIX.length);
    expect(summary.byKind.openHand).toBe(DEFAULT_MIX.length);
    expect(Object.keys(summary.perHand)).toHaveLength(DEFAULT_MIX.length);
    expect(summary.gasByKind.act?.count).toBeGreaterThan(0);
  });

  it("does not depend on the order the logs arrive in", () => {
    const shuffled: AuditInput = { ...clean.input, logs: [...clean.input.logs].reverse() };
    expect(auditRun(shuffled).problems).toEqual([]);
  });
});

describe("each deliberate breakage fails the audit", () => {
  it.each(DATA_BREAKAGES.map((b) => [`${b.id}: ${b.title}`, b] as const))("%s", (_name, breakage) => {
    const base = breakage.on === "voided" ? buildFixture({ voidHandIndex: 2 }) : clean;
    expect(auditRun(base.input).problems.some((p) => breakage.expect.test(p))).toBe(false);
    const problems = auditRun(breakage.mutate(base.input)).problems;
    expect(problems.some((p) => breakage.expect.test(p))).toBe(true);
  });

  it("e removes every hand with a qualifying side pot, so a second one cannot hide the breakage", () => {
    const e = DATA_BREAKAGES.find((b) => b.id === "e") as DataBreakage;
    const { input } = buildFixture({ mix: ["sidepot", "sidepot", "foldPreflop", "showdown", "timeoutFold", "leave"] });
    expect(auditRun(input).problems).toEqual([]);
    expect(replayHands(input, []).filter(isSidePotHand).map((h) => h.handId)).toEqual(expect.arrayContaining([1n, 2n]));
    const broken = e.mutate(input);
    expect(replayHands(broken, []).filter(isSidePotHand)).toEqual([]);
    expect(auditRun(broken).problems.some((p) => e.expect.test(p))).toBe(true);
  });

  it("e refuses a run that had no such hand, instead of passing on a rule that was already broken", () => {
    const e = DATA_BREAKAGES.find((b) => b.id === "e") as DataBreakage;
    const { input } = buildFixture({ mix: ["foldPreflop"] });
    expect(() => e.mutate(input)).toThrow(/no hand with a qualifying side pot/);
  });

  it("covers the fee with four breakages: not charged, wrong amount, not refunded, claimed by another address", () => {
    expect(DATA_BREAKAGES.map((b) => b.id)).toEqual(["a", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m"]);
  });

  it("l and m change nothing else: the rule they break is the only problem of the run", () => {
    const only = (id: string, input: AuditInput): string[] => auditRun((DATA_BREAKAGES.find((b) => b.id === id) as DataBreakage).mutate(input)).problems;
    expect(only("l", buildFixture({ voidHandIndex: 2 }).input)).toEqual(["hand 3: hand voided (reason 1)"]);
    const removed = only("m", clean.input);
    expect(removed).toHaveLength(2);
    expect(removed.join("\n")).toMatch(/removeSeat 0x\w+ .* while it was dealt in and not folded/);
    expect(removed.join("\n")).toMatch(/timeout .* before its deadline/);
  });

  it("b: a voided hand (a board card that is not the deck's) is a problem unless the caller expects it", () => {
    const voided = buildFixture({ voidHandIndex: 2 });
    expect(auditRun(voided.input).problems.some((p) => /hand 3: hand voided \(reason 2\)/.test(p))).toBe(true);
    const expected = { ...voided.input, expected: { ...voided.input.expected, voidedHands: [3n] } };
    expect(auditRun(expected).problems.some((p) => /hand voided/.test(p))).toBe(false);
  });
});

describe("other checks", () => {
  const withLog = (name: string, mutate: (log: ChainLog) => ChainLog): AuditInput => {
    const index = clean.input.logs.findIndex((l) => l.name === name);
    return { ...clean.input, logs: clean.input.logs.map((l, i) => (i === index ? mutate(l) : l)) };
  };

  it("a board card that differs from the deck is reported", () => {
    const flop = clean.input.logs.findIndex((l) => l.name === "StreetDealt" && l.args.street === 1);
    const bad = { ...clean.input, logs: clean.input.logs.map((l, i) => (i === flop ? { ...l, args: { ...l.args, data: "0x333333" } } : l)) };
    expect(auditRun(bad).problems.some((p) => /board card/.test(p))).toBe(true);
  });

  it("a rake that differs from the engine's is reported", () => {
    const bad = withLog("HandSettled", (l) => ({ ...l, args: { ...l.args, rake: (l.args.rake as bigint) + 1n } }));
    expect(auditRun(bad).problems.some((p) => /rake on chain/.test(p))).toBe(true);
  });

  it("a wrong chain is reported", () => {
    expect(auditRun({ ...clean.input, chainId: 2 }).problems.some((p) => /expected 1/.test(p))).toBe(true);
  });

  it("a reverted receipt is reported", () => {
    const txs = clean.input.txs.map((t, i) => (i === 5 ? { ...t, status: "reverted" as const } : t));
    expect(auditRun({ ...clean.input, txs }).problems.some((p) => /did not succeed/.test(p))).toBe(true);
  });

  it("a wallet change that does not add up is reported", () => {
    const walletAfter = clean.input.balances.walletAfter.map((w, i) => (i === 0 ? w + 1n : w));
    const bad = { ...clean.input, balances: { ...clean.input.balances, walletAfter } };
    expect(auditRun(bad).problems.some((p) => /player 0: wallet changed/.test(p))).toBe(true);
  });

  it("a vault balance that is not the sum of lobby balances is reported", () => {
    const snapshots = clean.input.snapshots.map((s, i) => (i === 1 ? { ...s, vaultBalance: s.vaultBalance + 1n } : s));
    expect(auditRun({ ...clean.input, snapshots }).problems.some((p) => /PlayerVault holds/.test(p))).toBe(true);
  });

  it("a ledger balance that is not stacks plus unswept rake is reported", () => {
    const snapshots = clean.input.snapshots.map((s, i) => (i === 1 ? { ...s, ledgerBalance: s.ledgerBalance - 1n } : s));
    expect(auditRun({ ...clean.input, snapshots }).problems.some((p) => /HandLedger holds/.test(p))).toBe(true);
  });

  it("swept rake that never reached the treasury is reported", () => {
    const bad = { ...clean.input, balances: { ...clean.input.balances, treasuryAfter: 0n } };
    expect(auditRun(bad).problems.some((p) => /the treasury gained/.test(p))).toBe(true);
  });

  it("a runner count that differs from the logs is reported", () => {
    const bad = { ...clean.input, expected: { ...clean.input.expected, hands: clean.input.expected.hands + 1, txCounts: { ...clean.input.expected.txCounts, act: (clean.input.expected.txCounts.act ?? 0) + 1 } } };
    const problems = auditRun(bad).problems;
    expect(problems.some((p) => /the runner counted/.test(p))).toBe(true);
    expect(problems.some((p) => /act: the logs show/.test(p))).toBe(true);
  });
});

describe("coverage", () => {
  const without = (...strategies: string[]): string[] => {
    const mix = DEFAULT_MIX.filter((m) => !strategies.includes(m));
    return auditRun(buildFixture({ mix }).input).problems.filter((p) => p.startsWith("coverage:"));
  };

  it.each([
    ["foldPreflop", /before the flop with no rake/],
    ["sidepot", /pot layers/],
    ["leave", /asked to leave/],
  ])("a run without a %s hand is told what is missing", (strategy, pattern) => {
    const problems = without(strategy);
    expect(problems.some((p) => pattern.test(p))).toBe(true);
  });

  it("a run without a timeoutFold hand and without a leave hand (which also ends in a timeout fold) lacks the timeout", () => {
    expect(without("timeoutFold", "leave").some((p) => /a timeout that folded/.test(p))).toBe(true);
  });

  it("a run with only random hands misses several kinds at once", () => {
    const problems = auditRun(buildFixture({ mix: ["random", "random"] }).input).problems.filter((p) => p.startsWith("coverage:"));
    expect(problems.length).toBeGreaterThan(1);
  });
});

describe("describePots", () => {
  it("a short stack winning the main pot differs from a single-pot split", () => {
    const info = describePots([100n, 300n, 500n], [false, false, false], [9, 5, 1], [300n, 400n, 200n], 0n);
    expect(info.layers).toBe(2);
    expect(info.differsFromSinglePot).toBe(true);
  });

  it("the biggest stack winning everything is the same as a single pot", () => {
    const info = describePots([100n, 300n, 500n], [false, false, false], [1, 5, 9], [0n, 0n, 900n], 0n);
    expect(info.layers).toBe(2);
    expect(info.differsFromSinglePot).toBe(false);
  });

  it("the fixture's addresses are distinct", () => {
    expect(new Set([FIXTURE.ledger, FIXTURE.vault, FIXTURE.relayer, ...FIXTURE.players]).size).toBe(6);
  });
});

describe("blinds that a vote changed", () => {
  const change = (after: ChainLog, level: number): ChainLog => {
    const scale = 1n << BigInt(level);
    return { ...after, name: "BlindsChanged", logIndex: after.logIndex + 1000, args: { table: clean.input.table, level, smallBlind: FIXTURE.config.smallBlind * scale, bigBlind: FIXTURE.config.bigBlind * scale } };
  };
  const ended = clean.input.logs.filter((l) => l.name === "HandSettled" || l.name === "HandVoided");
  const doubled = { ...clean.input.config, smallBlind: FIXTURE.config.smallBlind * 2n, bigBlind: FIXTURE.config.bigBlind * 2n };

  it("replays the hands before the change with the blinds of creation, though the config read at the end has the new ones", () => {
    const problems: string[] = [];
    replayHands({ ...clean.input, config: doubled, logs: [...clean.input.logs, change(ended.at(-1) as ChainLog, 1)] }, problems);
    expect(problems).toEqual([]);
  });

  it("reports a change during a hand, one that is no doubling, and one past the bound", () => {
    const last = ended.at(-1) as ChainLog;
    const audit = (log: ChainLog, config = doubled): string[] => {
      const problems: string[] = [];
      replayHands({ ...clean.input, config, logs: [...clean.input.logs, log] }, problems);
      return problems;
    };
    const good = change(last, 1);
    expect(audit({ ...good, args: { ...good.args, bigBlind: (good.args.bigBlind as bigint) + 1n } }).some((p) => /is not the blinds of creation doubled 1 times/.test(p))).toBe(true);
    expect(audit(good, { ...doubled, maxBuyIn: doubled.bigBlind * 19n }).some((p) => /under 20 big blinds/.test(p))).toBe(true);
    const opened = clean.input.logs.filter((l) => l.name === "HandOpened").at(-1) as ChainLog;
    expect(audit({ ...good, blockNumber: opened.blockNumber, logIndex: opened.logIndex + 0.5 }).some((p) => /a hand was open/.test(p))).toBe(true);
  });

  it("expects the new blinds in the hands after the change", () => {
    const problems: string[] = [];
    const logs = clean.input.logs.flatMap((l) => (l === ended[0] ? [l, change(l, 1)] : [l]));
    replayHands({ ...clean.input, config: doubled, logs }, problems);
    expect(problems.some((p) => p.startsWith("hand 1,"))).toBe(false);
    expect(problems.some((p) => /^hand 2, BlindPosted/.test(p))).toBe(true);
  });
});
