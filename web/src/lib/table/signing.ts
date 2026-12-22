import {
  actionTypedData,
  encodeBuyInArgs,
  encodeLeaveArgs,
  handLedgerAbi,
  pokerDomain,
  relayedCallTypedData,
  type ClientMessage,
  type TableServiceConfig,
} from "@telcoinpoker/shared";
import { bytesToHex, getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// Must stay well above the server's minimum (minDeadlineSeconds, 600): a deadline of exactly 600 s is already too short on arrival.
export const DEADLINE_SECONDS = 1800;
const NONCE_BYTES = 16;

const buyInSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "buyIn" })) as Hex;
const leaveSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "requestLeave" })) as Hex;

export interface Signer {
  config: TableServiceConfig;
  sessionKey: Hex;
  owner: Address;
  nowSeconds?: () => number;
}

const domainOf = (s: Signer) => pokerDomain(s.config.chainId, s.config.contracts.handLedger);
const deadlineOf = (s: Signer): number => (s.nowSeconds ? s.nowSeconds() : Math.floor(Date.now() / 1000)) + DEADLINE_SECONDS;
const randomNonce = (): bigint => BigInt(bytesToHex(crypto.getRandomValues(new Uint8Array(NONCE_BYTES))));

export interface ActionChoice {
  table: number;
  handId: string;
  seq: number;
  action: 0 | 1 | 2 | 3;
  amount: bigint;
}

export async function signAction(s: Signer, a: ActionChoice): Promise<ClientMessage> {
  const deadline = deadlineOf(s);
  const signature = await privateKeyToAccount(s.sessionKey).signTypedData(
    actionTypedData(domainOf(s), { table: a.table, handId: BigInt(a.handId), seq: a.seq, action: a.action, amount: a.amount, deadline: BigInt(deadline) }),
  );
  return { type: "action", table: a.table, handId: a.handId, seq: a.seq, action: a.action, amount: a.amount.toString(), deadline, signature };
}

export async function signBuyIn(s: Signer, table: number, seat: number, amount: bigint): Promise<ClientMessage> {
  const nonce = randomNonce();
  const deadline = deadlineOf(s);
  const signature = await privateKeyToAccount(s.sessionKey).signTypedData(
    relayedCallTypedData(domainOf(s), { player: s.owner, call: buyInSelector, args: encodeBuyInArgs(table, seat, amount), nonce, deadline: BigInt(deadline) }),
  );
  return { type: "buyIn", table, seat, amount: amount.toString(), nonce: nonce.toString(), deadline, signature };
}

export async function signLeave(s: Signer, table: number): Promise<ClientMessage> {
  const nonce = randomNonce();
  const deadline = deadlineOf(s);
  const signature = await privateKeyToAccount(s.sessionKey).signTypedData(
    relayedCallTypedData(domainOf(s), { player: s.owner, call: leaveSelector, args: encodeLeaveArgs(table), nonce, deadline: BigInt(deadline) }),
  );
  return { type: "leave", table, nonce: nonce.toString(), deadline, signature };
}
