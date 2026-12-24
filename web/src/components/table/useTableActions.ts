"use client";

import type { ClientCastVoteMessage, ClientClaimSeatMessage,ClientReleaseSeatMessage,ClientShowCardsMessage, ClientStartVoteMessage, Motion, PublicTableState } from "@telcoinpoker/shared";
import type { CallData, ChainContext } from "../../lib/table/chain";
import { forceExitCall, openHandOf, requestLeaveDirectCall, voidHandCall } from "../../lib/table/chain";
import { signAction, signBuyIn, signLeave, type Signer } from "../../lib/table/signing";
import type { TxList } from "../../lib/table/useTxList";

export interface TableActionsInput {
  tableId: number;
  state: PublicTableState | null;
  /** Present only while the session key is ready. */
  signer: Signer | null;
  /** False when the table connection is not open and nothing was sent. */
  send: (message: object) => boolean | void;
  chain: ChainContext | null;
  txs: TxList;
  notify: (text: string) => void;
  /** Where a leave that was not sent is reported, so the page can offer the wallet exit beside it. Absent: `notify`. */
  notifyLeave?: (text: string) => void;
  closeSit: () => void;
}

/** The (hand, turn) a click was rendered for. */
export interface ShownTurn {
  handId: string;
  seq: number;
}

export const STALE_CLICK = "The table moved on before your click arrived. Nothing was sent.";
export const STALE_QUEUED = "Your queued action was not sent: the turn had changed.";
export const SIGN_FAILED = "Could not sign that action. Nothing was sent.";
export const NOT_CONNECTED = "Not connected to the table. Nothing was sent.";
const HAND_UNKNOWN = "The chain could not be read, so the page does not know which hand to void. Nothing was sent. Try again, or use Force exit.";
const NO_KEY ="Your session key is not active. Renew it in the cashier, or use Leave from my wallet.";

/** What the player's buttons do: signed table messages over the game channel, and wallet transactions for the exits. */
export function tableActions(i: TableActionsInput) {
  const { tableId, state, signer, send, chain, txs, notify } = i;

  /**
   * Signs and sends one action for the turn the player was looking at (`shown`). It refuses, signing and sending nothing, when the raw
   * turn is not that one: a click can never be signed for a turn it was not shown for. False means nothing was sent.
   */
  const act = async (action: 0 | 1 | 2 | 3, amount: bigint, shown: ShownTurn, queued = false): Promise<boolean> => {
    const hand = state?.hand;
    if (!signer || !hand?.turn) {
      notify(NO_KEY);
      return false;
    }
    if (hand.handId !== shown.handId || hand.turn.seq !== shown.seq) {
      notify(queued ? STALE_QUEUED : STALE_CLICK);
      return false;
    }
    let signed: object;
    try {
      signed = await signAction(signer, { table: tableId, handId: hand.handId, seq: hand.turn.seq, action, amount });
    } catch {
      notify(SIGN_FAILED);
      return false;
    }
    if (send(signed) === false) {
      notify(NOT_CONNECTED);
      return false;
    }
    return true;
  };
  /** Signs and sends one request. False means nothing was sent, and `refuse` has said why. */
  const request = async (sign: (s: Signer) => Promise<object>, refuse: (text: string) => void): Promise<boolean> => {
    let refusal: string | null = null;
    if (!signer) refusal = NO_KEY;
    else {
      try {
        if (send(await sign(signer)) === false) refusal = NOT_CONNECTED;
      } catch {
        refusal = SIGN_FAILED;
      }
    }
    if (refusal !== null) refuse(refusal);
    return refusal === null;
  };
  const sit = async (seat: number, wei: bigint): Promise<boolean> => {
    const sent = await request((s) => signBuyIn(s, tableId, seat, wei), notify);
    if (sent) i.closeSit();
    return sent;
  };
  const leave = (): Promise<boolean> => request((s) => signLeave(s, tableId), i.notifyLeave ?? notify);
  const viaWallet = async (run: (c: ChainContext) => Promise<unknown>): Promise<void> => {
    if (!chain) return notify("Connect your wallet first.");
    await run(chain);
  };
  /** True when a transaction was sent. An "unknown" outcome may still land, so it counts; a refused, failed or reverted one does not. */
  const exitByWallet = async (label: string, call: (c: ChainContext) => CallData): Promise<boolean> => {
    let sent = false;
    await viaWallet(async (c) => {
      const outcome = await txs.runOutcome(label, call(c));
      sent = outcome === "included" || outcome === "unknown";
    });
    return sent;
  };
  const leaveDirect = (): Promise<boolean> => exitByWallet("Leave from my wallet", (c) => requestLeaveDirectCall(c, tableId));
  const forceExit = (): Promise<boolean> => exitByWallet("Force exit", (c) => forceExitCall(c, tableId));
  /** `openHand`: the hand the exits read from the chain. Without it the hand the table service last showed, and then a new read. */
  const voidStalled = (openHand: bigint | null): Promise<void> =>
    viaWallet(async (c) => {
      const shown = openHand ?? (state?.hand ? BigInt(state.hand.handId) : null);
      const handId = shown ?? (await openHandOf(c, tableId).catch(() => null));
      if (handId === null) return notify(HAND_UNKNOWN);
      if (handId === 0n) return notify("The chain shows no open hand to void.");
      await txs.run("Void stalled hand", voidHandCall(c, handId));
    });

  /** Turns my cards of the finished hand face up for the table. Nothing is signed: it moves no chips. */
  const showCards = (handId: string, cards: [boolean, boolean]): boolean => {
    if (send({ type: "showCards", table: tableId, handId, cards } satisfies ClientShowCardsMessage) !== false) return true;
    notify(NOT_CONNECTED);
    return false;
  };

  /** Votes move no chips, so nothing is signed: the connection has proved the session key. */
  const sendVote = (message: ClientStartVoteMessage | ClientCastVoteMessage | ClientReleaseSeatMessage): void => {
    if (send(message) === false) notify(NOT_CONNECTED);
  };
  const startVote = (motion: Motion): void => sendVote({ type: "startVote", table: tableId, motion });
  const castVote = (voteId: string, yes: boolean): void => sendVote({ type: "castVote", table: tableId, voteId, yes });
  /** Gives up my held seat. Nothing is signed, as with a vote. */
  const releaseSeat = (): void => sendVote({ type: "releaseSeat", table: tableId });

  /** Asks for a house bot's seat. Nothing is signed: the buy-in comes once the seat is held. False means nothing was sent. */
  const claimSeat = (seat: number, claimId: string): boolean => {
    if (send({ type: "claimSeat", table: tableId, seat, claimId } satisfies ClientClaimSeatMessage) === false) {
      notify(NOT_CONNECTED);
      return false;
    }
    i.closeSit();
    return true;
  };

  return { claimSeat, releaseSeat, showCards, startVote, castVote, act, sit, leave, leaveDirect, forceExit, voidStalled };
}
