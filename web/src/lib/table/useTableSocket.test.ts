import { describe, expect, it } from "vitest";
import { helloMatches } from "./useTableSocket";

describe("helloMatches", () => {
  const expected = { chainId: 2017, handLedger: "0x00000000000000000000000000000000000000A1" };

  it("accepts the same chain and ledger, whatever the address case", () => {
    expect(helloMatches({ chainId: 2017, handLedger: "0x00000000000000000000000000000000000000a1" }, expected)).toBe(true);
  });

  it("rejects another ledger (a replaced server) or another chain", () => {
    expect(helloMatches({ chainId: 2017, handLedger: "0x00000000000000000000000000000000000000b2" }, expected)).toBe(false);
    expect(helloMatches({ chainId: 731, handLedger: expected.handLedger }, expected)).toBe(false);
  });
});
