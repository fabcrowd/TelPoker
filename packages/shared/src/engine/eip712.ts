// EIP-712 definitions of PLAN 3.12. The verifying contract is HandLedger for every message but AuthorizeSessionKey,
// whose verifying contract is PlayerVault.
import { encodeAbiParameters, type Address, type Hex } from "viem";

export const POKER_DOMAIN_NAME = "TelcoinPoker";
export const POKER_DOMAIN_VERSION = "slice-0";

export interface PokerDomain {
  readonly name: typeof POKER_DOMAIN_NAME;
  readonly version: typeof POKER_DOMAIN_VERSION;
  readonly chainId: number | bigint;
  readonly verifyingContract: Address;
}

export function pokerDomain(chainId: number | bigint, verifyingContract: Address): PokerDomain {
  return { name: POKER_DOMAIN_NAME, version: POKER_DOMAIN_VERSION, chainId, verifyingContract };
}

export const actionTypes = {
  Action: [
    { name: "table", type: "uint32" },
    { name: "handId", type: "uint64" },
    { name: "seq", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "amount", type: "uint128" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const seedTypes = {
  Seed: [
    { name: "table", type: "uint32" },
    { name: "handId", type: "uint64" },
    { name: "seat", type: "uint8" },
    { name: "playerSeed", type: "bytes32" },
  ],
} as const;

export const relayedCallTypes = {
  RelayedCall: [
    { name: "player", type: "address" },
    { name: "call", type: "bytes4" },
    { name: "args", type: "bytes" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

/** PlayerVault's message: `pokerDomain(chainId, playerVault)`. */
export const authorizeSessionKeyTypes = {
  AuthorizeSessionKey: [
    { name: "owner", type: "address" },
    { name: "key", type: "address" },
    { name: "expiry", type: "uint64" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export interface AuthorizeSessionKeyMessage {
  readonly owner: Address;
  readonly key: Address;
  readonly expiry: bigint;
  readonly nonce: bigint;
  readonly deadline: bigint;
}

export interface ActionMessage {
  readonly table: number;
  readonly handId: bigint;
  readonly seq: number;
  readonly action: number;
  readonly amount: bigint;
  readonly deadline: bigint;
}

export interface SeedMessage {
  readonly table: number;
  readonly handId: bigint;
  readonly seat: number;
  readonly playerSeed: Hex;
}

export interface RelayedCallMessage {
  readonly player: Address;
  readonly call: Hex;
  readonly args: Hex;
  readonly nonce: bigint;
  readonly deadline: bigint;
}

export interface PokerTypedData<T, P extends string, M> {
  readonly domain: PokerDomain;
  readonly types: T;
  readonly primaryType: P;
  readonly message: M;
}

export function authorizeSessionKeyTypedData(
  domain: PokerDomain,
  message: AuthorizeSessionKeyMessage,
): PokerTypedData<typeof authorizeSessionKeyTypes, "AuthorizeSessionKey", AuthorizeSessionKeyMessage> {
  return { domain, types: authorizeSessionKeyTypes, primaryType: "AuthorizeSessionKey", message };
}

export function actionTypedData(
  domain: PokerDomain,
  message: ActionMessage,
): PokerTypedData<typeof actionTypes, "Action", ActionMessage> {
  return { domain, types: actionTypes, primaryType: "Action", message };
}

export function seedTypedData(
  domain: PokerDomain,
  message: SeedMessage,
): PokerTypedData<typeof seedTypes, "Seed", SeedMessage> {
  return { domain, types: seedTypes, primaryType: "Seed", message };
}

export function relayedCallTypedData(
  domain: PokerDomain,
  message: RelayedCallMessage,
): PokerTypedData<typeof relayedCallTypes, "RelayedCall", RelayedCallMessage> {
  return { domain, types: relayedCallTypes, primaryType: "RelayedCall", message };
}

const HALF_CURVE_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

/** True when the contract accepts the signature's form. Mirrors contracts/src/SigLib.sol: 65 bytes, v 27 or 28, s at most half the curve order. */
export function hasContractSignatureForm(signature: Hex): boolean {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  const s = BigInt(`0x${signature.slice(66, 130)}`);
  const v = Number(`0x${signature.slice(130)}`);
  return s <= HALF_CURVE_ORDER && (v === 27 || v === 28);
}

/** abi.encode(uint32 table, uint8 seat, uint128 amount) */
export function encodeBuyInArgs(table: number, seat: number, amount: bigint): Hex {
  return encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint8" }, { type: "uint128" }],
    [table, seat, amount],
  );
}

/** abi.encode(uint32 table) */
export function encodeLeaveArgs(table: number): Hex {
  return encodeAbiParameters([{ type: "uint32" }], [table]);
}
