import type { Hex } from "viem";

export function explorerTxUrl(explorerUrl: string | null, hash: Hex | null): string | null {
  if (explorerUrl === null || hash === null) return null;
  return `${explorerUrl.replace(/\/+$/, "")}/tx/${hash}`;
}
