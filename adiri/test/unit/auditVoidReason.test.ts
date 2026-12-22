import { describe, expect, it } from "vitest";
import { auditRun } from "../../src/table/audit.js";
import type { AuditInput, ChainLog } from "../../src/table/auditTypes.js";
import { buildFixture } from "./tableFixture.js";

/** The fixture's third hand ends with a HandVoided for reason 2; make it the force-exit shape the browser run expects. */
function forceExitShape(withPayout: boolean, reason: number): AuditInput {
  const fixture = buildFixture({ voidHandIndex: 2 });
  const logs: ChainLog[] = [];
  for (const log of fixture.input.logs) {
    if (log.name !== "HandVoided") {
      logs.push(log);
      continue;
    }
    logs.push({ ...log, args: { ...log.args, reason } });
    if (withPayout) {
      logs.push({
        name: "SeatPaid", blockNumber: log.blockNumber, logIndex: log.logIndex + 1, transactionIndex: log.transactionIndex, txHash: log.txHash, timestamp: log.timestamp,
        args: { table: 1, seat: 0, owner: "0x0000000000000000000000000000000000000001", amount: 1n },
      });
    }
  }
  return { ...fixture.input, logs, expected: { ...fixture.input.expected, voidedHands: [3n], voidReasons: { "3": 4 } } };
}

const voidProblems = (input: AuditInput): string[] => auditRun(input).problems.filter((p) => /voided|SeatPaid|HandVoided/.test(p));

describe("an expected voided hand must be voided for the expected reason", () => {
  it("passes for a force exit that is followed by the seat's payout", () => {
    expect(voidProblems(forceExitShape(true, 4))).toEqual([]);
  });

  it("is a problem when the hand was voided for another reason", () => {
    expect(voidProblems(forceExitShape(true, 1))).toEqual(["hand 3: voided for reason 1, expected 4"]);
  });

  it("is a problem when a force exit is not followed by a SeatPaid in the same transaction", () => {
    expect(voidProblems(forceExitShape(false, 4)).join("\n")).toMatch(/hand 3: voided by a force exit, but no SeatPaid/);
  });

  it("is a problem when the expected hand was never voided", () => {
    const input = forceExitShape(true, 4);
    const settledOnly = { ...input, logs: input.logs.filter((l) => l.name !== "HandVoided"), expected: { ...input.expected, voidReasons: { "3": 4 } } };
    expect(auditRun(settledOnly).problems.join("\n")).toMatch(/hand 3: expected to be voided for reason 4, but no HandVoided/);
  });
});
