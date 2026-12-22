import { getAddress, isAddress, type Address } from "viem";

export const EARLIER_VAULTS_ENV_HELP = "NEXT_PUBLIC_EARLIER_VAULTS: comma-separated PlayerVault addresses of earlier deployments.";

/** The earlier PlayerVault addresses from the environment value: valid, checksummed, without duplicates. Bad entries are ignored. */
export function parseEarlierVaults(raw: string | undefined): Address[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const part of raw.split(",")) {
    const text = part.trim();
    if (!isAddress(text, { strict: false })) continue;
    const address = getAddress(text);
    if (seen.has(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}
