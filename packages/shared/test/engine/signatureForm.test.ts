import { recoverTypedDataAddress, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { hasContractSignatureForm, pokerDomain, seedTypedData } from "../../src/index.js";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const account = privateKeyToAccount("0x0123456789012345678901234567890123456789012345678901234567890123");
const typed = seedTypedData(pokerDomain(2017, "0x00000000000000000000000000000000000000aa"), { table: 1, handId: 2n, seat: 4, playerSeed: `0x${"11".repeat(32)}` });

const build = (r: Hex, s: bigint, v: number): Hex => `${r}${toHex(s, { size: 32 }).slice(2)}${toHex(v, { size: 1 }).slice(2)}`;
const split = (sig: Hex): { r: Hex; s: bigint; v: number } => ({ r: sig.slice(0, 66) as Hex, s: BigInt(`0x${sig.slice(66, 130)}`), v: Number(`0x${sig.slice(130)}`) });

describe("hasContractSignatureForm", () => {
  it("accepts a signature as a wallet makes it", async () => {
    expect(hasContractSignatureForm(await account.signTypedData(typed))).toBe(true);
  });

  it("refuses the high-s twin, although it recovers to the same key", async () => {
    const { r, s, v } = split(await account.signTypedData(typed));
    const twin = build(r, N - s, v === 27 ? 28 : 27);
    expect(await recoverTypedDataAddress({ ...typed, signature: twin })).toBe(account.address);
    expect(hasContractSignatureForm(twin)).toBe(false);
  });

  it("refuses v 0 and 1, although it recovers to the same key", async () => {
    const { r, s, v } = split(await account.signTypedData(typed));
    const twin = build(r, s, v - 27);
    expect(await recoverTypedDataAddress({ ...typed, signature: twin })).toBe(account.address);
    for (const low of [0, 1]) expect(hasContractSignatureForm(build(r, s, low))).toBe(false);
  });

  it("draws the line where SigLib does", () => {
    const r: Hex = `0x${"22".repeat(32)}`;
    for (const v of [27, 28]) {
      expect(hasContractSignatureForm(build(r, HALF_N, v))).toBe(true);
      expect(hasContractSignatureForm(build(r, HALF_N + 1n, v))).toBe(false);
    }
    for (const v of [26, 29]) expect(hasContractSignatureForm(build(r, 1n, v))).toBe(false);
  });

  it("refuses a signature that is not 65 bytes", async () => {
    const sig = await account.signTypedData(typed);
    expect(hasContractSignatureForm(sig.slice(0, 130) as Hex)).toBe(false);
    expect(hasContractSignatureForm(`${sig}00`)).toBe(false);
  });
});
