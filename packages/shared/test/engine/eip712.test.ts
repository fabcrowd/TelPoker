import { decodeAbiParameters, hashTypedData, recoverTypedDataAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  actionTypedData,
  encodeBuyInArgs,
  encodeLeaveArgs,
  pokerDomain,
  relayedCallTypedData,
  seedTypedData,
} from "../../src/index.js";

const CONTRACT: Address = "0x00000000000000000000000000000000000000aa";
const KEY = "0x0123456789012345678901234567890123456789012345678901234567890123";
const domain = pokerDomain(2017, CONTRACT);

describe("EIP-712 definitions", () => {
  it("builds the slice-0 domain", () => {
    expect(domain).toEqual({ name: "TelcoinPoker", version: "slice-0", chainId: 2017, verifyingContract: CONTRACT });
  });

  it("signs and recovers an Action", async () => {
    const account = privateKeyToAccount(KEY);
    const data = actionTypedData(domain, { table: 1, handId: 9n, seq: 3, action: 3, amount: 40n, deadline: 1000n });
    const signature = await account.signTypedData(data);
    expect(await recoverTypedDataAddress({ ...data, signature })).toBe(account.address);
  });

  it("hashes differ by chain, contract and message", () => {
    const msg = { table: 1, handId: 9n, seq: 3, action: 1, amount: 0n, deadline: 5n };
    const a = hashTypedData(actionTypedData(domain, msg));
    expect(hashTypedData(actionTypedData(pokerDomain(2018, CONTRACT), msg))).not.toBe(a);
    expect(hashTypedData(actionTypedData(domain, { ...msg, seq: 4 }))).not.toBe(a);
  });

  it("builds Seed and RelayedCall typed data", () => {
    const seed = seedTypedData(domain, { table: 1, handId: 2n, seat: 4, playerSeed: `0x${"11".repeat(32)}` });
    expect(seed.primaryType).toBe("Seed");
    expect(seed.types.Seed.map((f) => f.type)).toEqual(["uint32", "uint64", "uint8", "bytes32"]);
    const call = relayedCallTypedData(domain, {
      player: CONTRACT,
      call: "0x12345678",
      args: encodeLeaveArgs(1),
      nonce: 7n,
      deadline: 99n,
    });
    expect(call.types.RelayedCall.map((f) => f.type)).toEqual(["address", "bytes4", "bytes", "uint256", "uint64"]);
    expect(() => hashTypedData(call)).not.toThrow();
  });

  it("encodes buyIn and leave args", () => {
    const buy = encodeBuyInArgs(7, 3, 10n ** 18n);
    expect(buy.length).toBe(2 + 3 * 64);
    expect(decodeAbiParameters([{ type: "uint32" }, { type: "uint8" }, { type: "uint128" }], buy)).toEqual([7, 3, 10n ** 18n]);
    expect(encodeLeaveArgs(7)).toBe(`0x${"0".repeat(63)}7`);
  });
});
