import { pad, type Address, type Hex } from "viem";

/** OFT sharedDecimals = 6 on 18-decimal TEL3, so amounts move in multiples of 1e12 wei. */
export const DUST_FACTOR = 1_000_000_000_000n;

export function toBridgeable(amountWei: bigint): { sendAmount: bigint; dust: bigint } {
  const dust = amountWei % DUST_FACTOR;
  return { sendAmount: amountWei - dust, dust };
}

export function addressToBytes32(address: Address): Hex {
  return pad(address, { size: 32 });
}
