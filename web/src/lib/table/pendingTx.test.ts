import { describe, expect, it } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { sendAndTrack, type TxRecord } from "./tx";

const HASH = `0x${"ab".repeat(32)}`;
const call = { to: "0x1111111111111111111111111111111111111111", data: "0x" } as const;
const MINUTE = 60_000;

/** Tracks one transaction on a fake clock; `receiptAt` answers each receipt read from the time waited so far. */
async function track(receiptAt: (waitedMs: number) => unknown) {
  let waited = 0;
  const sleeps: number[] = [];
  const reports: (Pick<TxRecord, "hash" | "status" | "message"> & { at: number })[] = [];
  const provider = {
    request: async ({ method }: { method: string }) => (method === "eth_sendTransaction" ? HASH : receiptAt(waited)),
  } as unknown as Eip1193Provider;
  const outcome = await sendAndTrack(provider, "0xa", call, (u) => reports.push({ ...u, at: waited }), async (ms) => {
    sleeps.push(ms);
    waited += ms;
  });
  return { outcome, reports, sleeps, waited };
}

describe("a transaction on a slow chain", () => {
  it("is still pending, not failed, when its receipt takes 367 s, and polls more slowly after two minutes", async () => {
    const { outcome, reports, sleeps } = await track((ms) => (ms >= 367_000 ? { status: "0x1" } : null));
    expect(outcome).toBe("included");
    expect(reports.map((r) => r.status)).toEqual(["sent", "sent", "included"]);
    expect(reports[1]).toMatchObject({ hash: HASH, message: "Still pending on the chain.", at: 2 * MINUTE });
    expect(sleeps[0]).toBe(1500);
    expect(sleeps.at(-1)).toBeGreaterThan(1500);
  });

  it("is failed on a reverted receipt, however late", async () => {
    const { outcome, reports } = await track((ms) => (ms >= 5 * MINUTE ? { status: "0x0" } : null));
    expect(outcome).toBe("failed");
    expect(reports.at(-1)).toMatchObject({ status: "failed", message: "The chain rejected this transaction." });
  });

  it("is not failed by reads that throw, and the receipt after them counts", async () => {
    const { outcome, reports } = await track((ms) => {
      if (ms < 3 * MINUTE) throw new Error("rpc down");
      return { status: "0x1" };
    });
    expect(outcome).toBe("included");
    expect(reports.some((r) => r.status === "failed")).toBe(false);
  });

  it("is watched for at least 15 minutes, and is never called failed without a receipt", async () => {
    const { outcome, reports, waited } = await track(() => null);
    expect(outcome).toBe("unknown");
    expect(waited).toBeGreaterThanOrEqual(15 * MINUTE);
    expect(reports.some((r) => r.status === "failed")).toBe(false);
    expect(reports.at(-1)?.message).toContain("Still pending on the chain");
  });
});
