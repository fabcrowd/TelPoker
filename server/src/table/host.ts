// Who is a host: an account that holds an admin pass (PLAN 3.12 "Votes", 3.15). Read from the pass contract over the table service's
// own chain connection; the dashboard's code is not imported. A host acts on bots and blinds only (TableLoop.hostAct).
import { adminPassAbi } from "@telcoinpoker/shared";
import { createPublicClient, http, type Address, type Chain } from "viem";

export interface HolderReader {
  holders(): Promise<readonly Address[]>;
}

export interface TableHosts {
  isHost(owner: Address): Promise<boolean>;
  /** Counts one host message of this account; false when it has sent too many lately. */
  allow(owner: Address): boolean;
}

/** How long a list that was read is used. */
const LIST_MS = 20_000;
/** When the read fails, an earlier list is used no longer than this after it was read. Then nobody is host. */
const STALE_MS = 60_000;
/** After a failed read nobody reads again for this long. */
const RETRY_MS = 2_000;
/** One log line a minute at most. */
const LOG_EVERY_MS = 60_000;
export const HOST_RATE_MAX = 8;
const HOST_RATE_WINDOW_MS = 10_000;
const HTTP_TIMEOUT_MS = 10_000;

export function connectHolders(chain: Chain, rpcUrl: string, pass: Address): HolderReader {
  const client = createPublicClient({ chain, transport: http(rpcUrl, { timeout: HTTP_TIMEOUT_MS, retryCount: 0 }) });
  return { holders: () => client.readContract({ address: pass, abi: adminPassAbi, functionName: "holders" }) };
}

/** Without a reader (no ADMIN_PASS_ADDRESS) there is no host. */
export function createTableHosts(reader: HolderReader | null, now: () => number = Date.now, failed: (reason: string) => void = () => undefined): TableHosts {
  let kept: { at: number; holders: ReadonlySet<string> } | null = null;
  let reading: Promise<void> | null = null;
  let failedAt = -Infinity;
  let loggedAt = -Infinity;
  /** Account (lower case) to the times of its host messages within the window. */
  const sent = new Map<string, number[]>();

  const read = async (from: HolderReader): Promise<void> => {
    const at = now();
    try {
      kept = { at, holders: new Set((await from.holders()).map((a) => a.toLowerCase())) };
    } catch (error) {
      failedAt = now();
      if (now() - loggedAt < LOG_EVERY_MS) return;
      loggedAt = now();
      // The first line only: viem's messages go on with the request and the RPC address, which may be private.
      const { shortMessage, message } = (error ?? {}) as { shortMessage?: string; message?: string };
      failed(((shortMessage ?? message ?? String(error)).split("\n")[0] ?? "").replace(/[a-z]+:\/\/\S+/gi, "[url]"));
    }
  };

  return {
    async isHost(owner) {
      if (reader === null) return false;
      if ((kept === null || now() - kept.at > LIST_MS) && now() - failedAt >= RETRY_MS) {
        // One read at a time, shared by everybody who waits for it.
        reading ??= read(reader).finally(() => (reading = null));
        await reading;
      }
      return kept !== null && now() - kept.at <= STALE_MS && kept.holders.has(owner.toLowerCase());
    },
    allow(owner) {
      const at = now();
      for (const [who, times] of sent) if (at - (times.at(-1) ?? 0) >= HOST_RATE_WINDOW_MS) sent.delete(who);
      const recent = (sent.get(owner.toLowerCase()) ?? []).filter((t) => at - t < HOST_RATE_WINDOW_MS);
      if (recent.length >= HOST_RATE_MAX) return false;
      sent.set(owner.toLowerCase(), [...recent, at]);
      return true;
    },
  };
}
