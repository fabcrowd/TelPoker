import { handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, getAddress, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { earlierSeatsAt } from "./earlierSeats";

const OWNER: Address = "0x00000000000000000000000000000000000000d4";
const VAULT: Address = "0x00000000000000000000000000000000000000e5";
const LEDGER: Address = getAddress("0x00000000000000000000000000000000000000f6");

describe("the owner's seats at an earlier deployment", () => {
  it("finds a seat at id 17, the last of a deployment with replaced tables", async () => {
    const reader = {
      request: async ({ params }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
        const [{ to, data }] = params as [{ to: Address; data: Hex }];
        if (to === VAULT) return encodeFunctionResult({ abi: playerVaultAbi, functionName: "tableVault", result: LEDGER });
        const abi = handLedgerAbi;
        const { functionName, args } = decodeFunctionData({ abi, data });
        const mine = Number(args?.[0] ?? 0) === 17;
        if (functionName === "tableCount") return encodeFunctionResult({ abi, functionName, result: 17 });
        if (functionName === "seatOfOwner") return encodeFunctionResult({ abi, functionName, result: [mine, mine ? 3 : 0] });
        if (functionName === "seatOf") return encodeFunctionResult({ abi, functionName, result: [OWNER, 5n, false] });
        if (functionName === "openHandOf") return encodeFunctionResult({ abi, functionName, result: 0n });
        throw new Error(`no ${functionName}`);
      },
    };
    const scan = await earlierSeatsAt(reader, VAULT, OWNER);
    expect(scan.seats.map((s) => [s.table, s.stack])).toEqual([[17, 5n]]);
    expect(scan.unread).toEqual([]);
  });
});
