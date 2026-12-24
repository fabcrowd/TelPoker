// The made-up admin pass of the preview. admin-check.ts signs in against it, so it names the same addresses.
import type { PassReader } from "../../src/admin/pass/chain";

export const PREVIEW_PASS = `0x${"9a".repeat(20)}` as const;
/** The holder that is not the issuer: the one the check revokes. */
export const PREVIEW_OTHER = `0x${"cd".repeat(20)}` as const;

/** Two holders. `issuer` also holds pass number 1, as on the chain. Nothing changes it: the preview sends nothing. */
export function previewPass(issuer: string): PassReader {
  const holders = [
    { address: issuer.toLowerCase(), id: 1n },
    { address: PREVIEW_OTHER as string, id: 2n },
  ];
  return {
    holds: async (address) => holders.some((h) => h.address === address.toLowerCase()),
    holders: async () => holders,
    issuer: async () => issuer.toLowerCase(),
  };
}
