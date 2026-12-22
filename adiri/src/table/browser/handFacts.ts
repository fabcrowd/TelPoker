import type { Abi } from "viem";
import { loadAllArtifacts } from "../artifacts.js";
import type { ChainReader } from "./chainView.js";

const ledgerAbi: Abi = loadAllArtifacts().HandLedger.abi;

async function views(r: ChainReader, handId: bigint): Promise<{ view: readonly unknown[]; meta: readonly unknown[] }> {
  const read = (functionName: string): Promise<unknown> => r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName, args: [handId] });
  const [view, meta] = await Promise.all([read("handView"), read("handMeta")]);
  return { view: view as readonly unknown[], meta: meta as readonly unknown[] };
}

/** Table seats of the hand's snapshot, or null while the chain has no such hand yet. */
export async function participantSeats(r: ChainReader, handId: bigint): Promise<number[] | null> {
  const { meta } = await views(r, handId);
  const seats = (meta[7] as readonly number[]).map(Number);
  return seats.length === 0 ? null : seats;
}

/** The seat that started the hand with the fewest chips (stack plus what it has put in). */
export async function shortSeatOf(r: ChainReader, handId: bigint): Promise<number | null> {
  const { view, meta } = await views(r, handId);
  const seats = (meta[7] as readonly number[]).map(Number);
  const stacks = view[5] as readonly bigint[];
  const committed = view[6] as readonly bigint[];
  let best: number | null = null;
  let bestTotal = 0n;
  seats.forEach((seat, i) => {
    const total = (stacks[i] as bigint) + (committed[i] as bigint);
    if (best === null || total < bestTotal) {
      best = seat;
      bestTotal = total;
    }
  });
  return best;
}
