import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import type { AuditInput, ChainLog } from "../../src/table/auditTypes.js";
import { buildFixture } from "./tableFixture.js";

const OUTSIDER = "0x00000000000000000000000000000000000000c1" as const;

const vaultLog = (name: "Deposited" | "Withdrawn", amount: bigint, logIndex: number): ChainLog => ({
  name, blockNumber: 9_000n, logIndex, transactionIndex: 0, timestamp: 0n, txHash: `0x${"ab".repeat(32)}`, args: { owner: OUTSIDER, amount },
});

/** The clean fixture plus an outsider who deposited 100, withdrew 70 and holds `lobby` and `stack` at the end. */
function withOutsider(lobby: bigint, stack: bigint): AuditInput {
  const { input } = buildFixture({});
  return {
    ...input,
    logs: [...input.logs, vaultLog("Deposited", 100n, 90), vaultLog("Withdrawn", 70n, 91)],
    addresses: { ...input.addresses, outsiders: [OUTSIDER] },
    balances: { ...input.balances, outsiderLobbyAfter: [lobby], outsiderStackAfter: [stack] },
  };
}

const moneyProblems = (input: AuditInput): string[] => auditRun(input).problems.filter((p) => /lost|outsider/.test(p));

describe("an outsider owner in the money identity", () => {
  it("closes exactly when what it deposited is what it withdrew plus what it still holds", () => {
    expect(moneyProblems(withOutsider(30n, 0n))).toEqual([]);
    expect(moneyProblems(withOutsider(10n, 20n))).toEqual([]);
  });

  it("does not close when a wei is missing or appears", () => {
    expect(moneyProblems(withOutsider(29n, 0n)).join("\n")).toMatch(/the players together lost/);
    expect(moneyProblems(withOutsider(31n, 0n)).join("\n")).toMatch(/the players together lost/);
  });

  it("is a problem when the final balances of an outsider were not read", () => {
    const input = withOutsider(30n, 0n);
    const unread = { ...input, balances: { ...input.balances, outsiderLobbyAfter: undefined } };
    expect(moneyProblems(unread).join("\n")).toMatch(/outsider 0x0+c1: no final lobby balance/);
  });
});

describe("coverage in open-table mode", () => {
  it("needs only one settled hand", () => {
    const { input } = buildFixture({});
    const full = auditRun({ ...input, expected: { ...input.expected, coverage: "settled-only" } });
    expect(full.problems.filter((p) => p.startsWith("coverage"))).toEqual([]);
    const noSettled = { ...input, logs: input.logs.filter((l) => l.name !== "HandSettled") };
    expect(auditRun({ ...noSettled, expected: { ...input.expected, coverage: "settled-only" } }).problems.join("\n")).toMatch(/coverage: no hand settled/);
  });
});
