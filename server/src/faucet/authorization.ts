// The checks of a claim's signed AuthorizeSessionKey, made before anything is reserved or signed.
import { authorizeSessionKeyTypedData, hasContractSignatureForm, pokerDomain, type FaucetSessionAuthorization } from "@telcoinpoker/shared";
import { getAddress, recoverTypedDataAddress, zeroAddress, type Address, type Hex } from "viem";

/** The page's session-key lifetime (SESSION_KEY_TTL_SECONDS in web/src/lib/table/sessionKey.ts). */
export const MAX_KEY_SECONDS = 7 * 24 * 60 * 60;
/** How far ahead a signature's deadline may lie. */
const MAX_DEADLINE_SECONDS = 60 * 60;

export interface SignedAuthorization {
  key: Address;
  expiry: bigint;
  nonce: bigint;
  deadline: bigint;
  signature: Hex;
}

export interface AuthorizationContext {
  /** The session's address: never a value from the body. */
  owner: Address;
  vault: Address;
  chainId: number;
  nowSeconds: number;
  /** Lower-case addresses that may not be a session key: the server's own and the deployment's contracts. */
  forbiddenKeys: ReadonlySet<string>;
}

/** The authorization, or a sentence saying why it is refused. */
export async function checkAuthorization(body: FaucetSessionAuthorization, context: AuthorizationContext): Promise<SignedAuthorization | string> {
  const { vault, chainId, forbiddenKeys } = context;
  const owner = getAddress(context.owner);
  const key = getAddress(body.key.toLowerCase());
  const [expiry, nonce, deadline, now] = [BigInt(body.expiry), BigInt(body.nonce), BigInt(body.deadline), BigInt(context.nowSeconds)];
  if (deadline <= now || deadline > now + BigInt(MAX_DEADLINE_SECONDS)) return "The signature's deadline must lie within the next hour.";
  if (expiry <= now || expiry > now + BigInt(MAX_KEY_SECONDS)) return "The session key's expiry must lie within the next seven days.";
  if (key === zeroAddress || key === owner || forbiddenKeys.has(key.toLowerCase())) return "This address cannot be a session key.";
  const typed = authorizeSessionKeyTypedData(pokerDomain(chainId, vault), { owner, key, expiry, nonce, deadline });
  const signer = hasContractSignatureForm(body.signature)
    ? await recoverTypedDataAddress({ ...typed, signature: body.signature }).catch(() => null)
    : null;
  if (signer !== owner) return "The signature is not this wallet's signature for this request.";
  return { key, expiry, nonce, deadline, signature: body.signature };
}
