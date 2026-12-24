// The holders of a pass as last read from the chain. Every check is answered from this one list, so that a stranger costs
// no chain read and nothing a stranger does can use up a holder's turn.
import type { PassReader } from "./chain";

/** How long a list that was read is used. With the 20 s between a session's checks (access.ts), a revoked wallet is out within 30 s. */
const LIST_MS = 10_000;
/** After a failed read nobody reads again for this long: when the RPC refuses for load, strangers' sign-ins must not add to it. */
const RETRY_MS = 2_000;
/** One log line a minute at most. */
const LOG_EVERY_MS = 60_000;

export interface PassList {
  /** Taken before the read: what the list says was true at this moment or later. */
  at: number;
  /** Wallet in lower case to the number of its pass. */
  ids: ReadonlyMap<string, bigint>;
}

/** Null when the chain could not be read. */
export type PassHolders = () => Promise<PassList | null>;

/** The first line only: viem's messages go on with the request and the RPC address, which may be private. */
function reasonOf(error: unknown): string {
  const { shortMessage, message } = (error ?? {}) as { shortMessage?: string; message?: string };
  return ((shortMessage ?? message ?? String(error)).split("\n")[0] ?? "").replace(/[a-z]+:\/\/\S+/gi, "[url]");
}

export function createPassHolders(reader: PassReader, now: () => number, failed: (reason: string) => void): PassHolders {
  let kept: PassList | null = null;
  let reading: Promise<PassList | null> | null = null;
  let loggedAt = -Infinity;
  let failedAt = -Infinity;
  const read = async (): Promise<PassList | null> => {
    const at = now();
    try {
      const holders = await reader.holders();
      kept = { at, ids: new Map(holders.map((h) => [h.address, h.id])) };
      return kept;
    } catch (error) {
      failedAt = now();
      if (now() - loggedAt >= LOG_EVERY_MS) {
        loggedAt = now();
        failed(reasonOf(error));
      }
      return null; // not kept: after RETRY_MS the next one asks again
    }
  };
  return () => {
    if (kept !== null && now() - kept.at <= LIST_MS) return Promise.resolve(kept);
    if (now() - failedAt < RETRY_MS) return Promise.resolve(null);
    // One read at a time, shared by everybody who waits for it.
    reading ??= read().finally(() => (reading = null));
    return reading;
  };
}

/** For the start of the process, so that a wrong ADMIN_PASS_ADDRESS shows in the log before anyone tries to sign in. */
export async function checkAtStart(reader: PassReader, log: (reason: string, msg: string) => void): Promise<void> {
  try {
    await reader.issuer();
  } catch (error) {
    log(reasonOf(error), "the admin pass contract could not be read at start; wallet sign-in will not work until it can");
  }
}
