import { randomBytes } from "node:crypto";
import { getAddress, recoverMessageAddress, type Hex } from "viem";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import type { AuthRepo } from "../repos/auth";

export const NONCE_TTL_MS = 10 * 60 * 1000;
const NONCE_BYTES = 16;
export const SIWE_STATEMENT = "Sign in to TelcoinPoker. This signature costs no gas and sends no transaction.";

export class AuthError extends Error {
  constructor(
    readonly code: "NONCE_INVALID" | "SIGNATURE_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** ERC-1271 hook for smart-contract wallets. Not wired by default. */
export type ContractWalletVerifier = (address: `0x${string}`, message: string, signature: string) => Promise<boolean>;

export interface SiweDeps {
  auth: AuthRepo;
  webOrigin: string;
  chainId: number;
  contractWalletVerifier?: ContractWalletVerifier;
}

export function createSiweService(deps: SiweDeps) {
  const domain = new URL(deps.webOrigin).host;

  return {
    async challenge(address: string): Promise<string> {
      const checksummed = getAddress(address);
      const now = Date.now();
      const nonce = randomBytes(NONCE_BYTES).toString("hex");
      const message = createSiweMessage({
        address: checksummed,
        chainId: deps.chainId,
        domain,
        nonce,
        uri: deps.webOrigin,
        version: "1",
        statement: SIWE_STATEMENT,
        issuedAt: new Date(now),
        expirationTime: new Date(now + NONCE_TTL_MS),
      });
      await deps.auth.createNonce(nonce, checksummed, message, new Date(now + NONCE_TTL_MS));
      return message;
    },

    /** Returns the verified lowercase address and a NEW session token. The previous session, if any, is deleted. */
    async verify(
      message: string,
      signature: string,
      previousSessionToken?: string,
    ): Promise<{ address: `0x${string}`; token: string }> {
      const nonce = parseSiweMessage(message).nonce;
      if (!nonce) throw new AuthError("NONCE_INVALID", "Sign-in request is invalid or expired.");
      const stored = await deps.auth.consumeNonce(nonce);
      // Byte-exact: domain, uri, chainId and address are all the server's own.
      if (!stored || stored.message !== message) {
        throw new AuthError("NONCE_INVALID", "Sign-in request is invalid or expired.");
      }
      const expected = getAddress(stored.address);

      let recovered: string | null = null;
      try {
        recovered = await recoverMessageAddress({ message, signature: signature as Hex });
      } catch {
        recovered = null;
      }
      const matches = recovered !== null && recovered.toLowerCase() === expected.toLowerCase();
      if (!matches) {
        const viaContract = deps.contractWalletVerifier
          ? await deps.contractWalletVerifier(expected, message, signature)
          : false;
        if (viaContract !== true) throw new AuthError("SIGNATURE_INVALID", "Signature does not match the address.");
      }

      if (previousSessionToken) await deps.auth.deleteSession(previousSessionToken);
      const token = await deps.auth.createSession(expected);
      return { address: expected.toLowerCase() as `0x${string}`, token };
    },
  };
}

export type SiweService = ReturnType<typeof createSiweService>;
