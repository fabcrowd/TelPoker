// Sign-in with Ethereum (EIP-4361). The dashboard writes the message, keeps it, and checks the signature against the copy
// it kept: nothing about it is taken from what the client sends back. The player site does the same in src/auth/siwe.ts.
import { randomBytes } from "node:crypto";
import { getAddress, recoverMessageAddress, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";

export const NONCE_TTL_MS = 10 * 60_000;
/**
 * Anyone may ask for a message, so the memory they take is bounded: past this the oldest goes. High enough that others do not
 * push out the message a holder is signing, and about 5 MB at most; a flood beyond it is a flood the proxy must stop.
 */
const MAX_OUTSTANDING = 10_000;
const NONCE_BYTES = 16;
const STATEMENT = "Sign in to the TelcoinPoker admin dashboard. This signature moves nothing and costs nothing.";

export interface SignInDeps {
  webOrigin: string;
  chainId: number;
  now: () => number;
}

export function createSignIn({ webOrigin, chainId, now }: SignInDeps) {
  const domain = new URL(webOrigin).host;
  const pending = new Map<string, { address: string; message: string; expiresAt: number }>();

  return {
    challenge(address: string): { nonce: string; message: string } {
      const checksummed = getAddress(address);
      const at = now();
      const nonce = randomBytes(NONCE_BYTES).toString("hex");
      const message = createSiweMessage({
        address: checksummed,
        chainId,
        domain,
        nonce,
        uri: `${webOrigin}/admin`,
        version: "1",
        statement: STATEMENT,
        issuedAt: new Date(at),
        expirationTime: new Date(at + NONCE_TTL_MS),
      });
      // All last equally long, so the oldest come first: the expired ones go, and only then live ones, to make room.
      for (const [oldest, { expiresAt }] of pending) {
        if (at < expiresAt && pending.size < MAX_OUTSTANDING) break;
        pending.delete(oldest);
      }
      pending.set(nonce, { address: checksummed.toLowerCase(), message, expiresAt: at + NONCE_TTL_MS });
      return { nonce, message };
    },

    /** The wallet's address in lower case, or null. Wallets that are contracts cannot pass: there is no key to recover. */
    async verify(nonce: string, signature: string): Promise<string | null> {
      const stored = pending.get(nonce);
      // Used up before the signature is looked at, so that one message gives one try.
      pending.delete(nonce);
      if (stored === undefined || now() >= stored.expiresAt) return null;
      try {
        const recovered = await recoverMessageAddress({ message: stored.message, signature: signature as Hex });
        return recovered.toLowerCase() === stored.address ? stored.address : null;
      } catch {
        return null; // not a signature of a key
      }
    },
  };
}

export type SignIn = ReturnType<typeof createSignIn>;
