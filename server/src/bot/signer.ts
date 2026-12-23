// The messages a player sends over the game channel, signed with the session key as a visitor's page signs them.
import {
  actionTypedData,
  encodeBuyInArgs,
  encodeLeaveArgs,
  handLedgerAbi,
  pokerDomain,
  relayedCallTypedData,
  seedTypedData,
} from "@telcoinpoker/shared";
import { bytesToHex, getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { randomBytes } from "node:crypto";
import type { Move } from "./strategy";

/** The server refuses a buy-in or leave whose deadline is less than ten minutes ahead. */
const DEADLINE_SECONDS = 3600;
const NONCE_BYTES = 16;
const SEED_BYTES = 32;
const buyInSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "buyIn" }));
const leaveSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "requestLeave" }));

export const newSessionKey = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
export const newPlayerSeed = (): Hex => bytesToHex(randomBytes(SEED_BYTES));

export interface SignerConfig {
  chainId: number;
  handLedger: Address;
  table: number;
  owner: Address;
  session: PrivateKeyAccount;
}

const deadline = (): number => Math.floor(Date.now() / 1000) + DEADLINE_SECONDS;

export function createSigner({ chainId, handLedger, table, owner, session }: SignerConfig) {
  const domain = pokerDomain(chainId, handLedger);

  const relayed = async (selector: Hex, args: Hex) => {
    const nonce = BigInt(bytesToHex(randomBytes(NONCE_BYTES)));
    const until = deadline();
    const typed = relayedCallTypedData(domain, { player: owner, call: selector, args, nonce, deadline: BigInt(until) });
    return { nonce: nonce.toString(), deadline: until, signature: await session.signTypedData(typed) };
  };

  return {
    async buyIn(seat: number, amount: bigint) {
      const call = await relayed(buyInSelector, encodeBuyInArgs(table, seat, amount));
      return { type: "buyIn", table, seat, amount: amount.toString(), ...call } as const;
    },

    async leave() {
      return { type: "leave", table, ...(await relayed(leaveSelector, encodeLeaveArgs(table))) } as const;
    },

    async seed(handId: string, seat: number, playerSeed: Hex) {
      const signature = await session.signTypedData(seedTypedData(domain, { table, handId: BigInt(handId), seat, playerSeed }));
      return { type: "seed", table, handId, seat, playerSeed, signature } as const;
    },

    async action(handId: string, seq: number, move: Move) {
      const until = deadline();
      const signature = await session.signTypedData(
        actionTypedData(domain, { table, handId: BigInt(handId), seq, action: move.action, amount: move.amount, deadline: BigInt(until) }),
      );
      return { type: "action", table, handId, seq, action: move.action, amount: move.amount.toString(), deadline: until, signature } as const;
    },
  };
}

export type Signer = ReturnType<typeof createSigner>;
