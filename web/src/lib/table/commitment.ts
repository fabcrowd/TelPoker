import { encodePacked, keccak256, type Hex } from "viem";
import { postedCommitments, snapshotSeats, type ChainContext } from "./chain";

/** keccak256(abi.encodePacked(handId, seat, card1, card2, salt)): the contract's hole commitment. */
export function commitmentOf(handId: bigint, seat: number, cards: readonly [number, number], salt: Hex): Hex {
  return keccak256(encodePacked(["uint64", "uint8", "uint8", "uint8", "bytes32"], [handId, seat, cards[0], cards[1], salt]));
}

export type CommitmentCheck = "match" | "mismatch" | "unavailable";

export function compareCommitment(
  handId: bigint,
  seat: number,
  cards: readonly [number, number],
  salt: Hex,
  posted: Hex | undefined,
): CommitmentCheck {
  if (posted === undefined) return "unavailable";
  return commitmentOf(handId, seat, cards, salt).toLowerCase() === posted.toLowerCase() ? "match" : "mismatch";
}

/** Reads the commitment posted on chain for this seat and compares it with the dealt cards. */
export async function checkHoleCards(
  chain: ChainContext,
  hole: { handId: string; seat: number; cards: [number, number]; salt: Hex },
): Promise<CommitmentCheck> {
  try {
    const handId = BigInt(hole.handId);
    const [commitments, seats] = await Promise.all([postedCommitments(chain, handId), snapshotSeats(chain, handId)]);
    const index = seats.indexOf(hole.seat);
    return compareCommitment(handId, hole.seat, hole.cards, hole.salt, index < 0 ? undefined : commitments?.[index]);
  } catch {
    return "unavailable";
  }
}
