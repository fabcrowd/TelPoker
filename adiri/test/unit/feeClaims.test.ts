import { describe, expect, it } from "vitest";
import { claimedFeesEntry, claimedTotal } from "../../src/table/browser/finish.js";

const log = (name: string, args: Record<string, unknown>): { name: string; args: Record<string, unknown> } => ({ name, args });

describe("claimed hand fees at the close", () => {
  it("sums the HandFeesClaimed events of the table, and nothing else", () => {
    const logs = [
      log("HandFeesClaimed", { table: 1, relayer: "0xa", amount: 30n }),
      log("HandFeesClaimed", { table: 1, relayer: "0xa", amount: 12n }),
      log("HandFeesClaimed", { table: 2, relayer: "0xa", amount: 1000n }),
      log("RakeSwept", { table: 1, amount: 999n }),
    ];
    expect(claimedTotal(logs, 1)).toBe(42n);
    expect(claimedTotal([], 1)).toBe(0n);
  });

  it("the result file records the total in wei", () => {
    const entry = claimedFeesEntry(42n, "fork");
    expect(entry).toMatchObject({ id: "table.handFeesClaimed", value: "42", unit: "wei" });
  });
});
