import { botName } from "../botMark";
import { deal, deriveDeck, type HandResultView } from "@telcoinpoker/shared";
import type { Hex } from "viem";
import { revealedSeeds, snapshotSeats, type ChainContext } from "./chain";

export interface DeckVerdict {
  ok: boolean;
  /** True when the chain could not be read or holds no logs in the recent window: neither a pass nor a failed check. */
  unavailable?: boolean;
  message: string;
}

/** Re-derives the deck from the revealed seeds and compares the board and every shown hole hand. */
export function verifyDeckAgainst(input: {
  serverSeed: Hex;
  playerSeeds: readonly Hex[];
  snapshot: readonly number[];
  result: HandResultView;
}): DeckVerdict {
  const { serverSeed, playerSeeds, snapshot, result } = input;
  if (snapshot.length !== playerSeeds.length) return { ok: false, message: "The seeds on chain do not match the seats of this hand." };
  const dealt = deal(deriveDeck(serverSeed, playerSeeds), snapshot.length);
  if (result.board.some((card, i) => dealt.board[i] !== card)) return { ok: false, message: "The board does NOT match the deck from the revealed seeds." };
  for (const seat of result.seats) {
    if (seat.hole === null) continue;
    const pos = snapshot.indexOf(seat.seat);
    const expected = pos < 0 ? undefined : dealt.holes[pos];
    if (!expected || expected[0] !== seat.hole[0] || expected[1] !== seat.hole[1]) {
      return { ok: false, message: `The cards shown for ${botName(seat.username, seat.bot)} do NOT match the deck from the revealed seeds.` };
    }
  }
  return { ok: true, message: "The board and every shown hand match the deck derived from the revealed server seed and the player seeds." };
}

export async function verifyDeckOnChain(chain: ChainContext, result: HandResultView): Promise<DeckVerdict> {
  try {
    const handId = BigInt(result.handId);
    const [seeds, snapshot] = await Promise.all([revealedSeeds(chain, handId), snapshotSeats(chain, handId)]);
    if (seeds === null) return { ok: false, unavailable: true, message: "Could not find the seeds in the recent blocks of the chain, so the deck was not checked." };
    return verifyDeckAgainst({ ...seeds, snapshot, result });
  } catch {
    return { ok: false, unavailable: true, message: "Could not read the chain, so the deck was not checked." };
  }
}
