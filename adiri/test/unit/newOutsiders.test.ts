import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import type { ChainReader } from "../../src/table/browser/chainView.js";
import { outsidersSince } from "../../src/table/browser/playClose.js";

const BOT: Address = "0x00000000000000000000000000000000000000b1";
const KNOWN: Address = "0x00000000000000000000000000000000000000c1";
const NEW_OWNER: Address = "0x00000000000000000000000000000000000000Dd";
const VAULT: Address = "0x00000000000000000000000000000000000000e1";

function vaultWith(owners: Address[]): { reader: ChainReader; queries: Record<string, unknown>[] } {
  const queries: Record<string, unknown>[] = [];
  const getContractEvents = async (query: Record<string, unknown>): Promise<unknown[]> => {
    queries.push(query);
    return owners.map((owner) => ({ args: { owner, amount: 1n } }));
  };
  return { reader: { client: { getContractEvents }, deployment: { vault: VAULT } } as unknown as ChainReader, queries };
}

describe("the outside owners that deposited since the early read", () => {
  it("returns each new owner once and leaves out the run's own and the known ones, whatever the letter case", async () => {
    const { reader } = vaultWith([BOT, KNOWN.toUpperCase().replace("0X", "0x") as Address, NEW_OWNER, NEW_OWNER.toLowerCase() as Address]);
    expect(await outsidersSince(reader, [BOT, KNOWN], 100n, 140n)).toEqual([NEW_OWNER]);
  });

  it("asks once, for the vault's Deposited logs of those blocks only", async () => {
    const { reader, queries } = vaultWith([]);
    expect(await outsidersSince(reader, [BOT], 100n, 140n)).toEqual([]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatchObject({ address: VAULT, eventName: "Deposited", fromBlock: 100n, toBlock: 140n });
  });
});
