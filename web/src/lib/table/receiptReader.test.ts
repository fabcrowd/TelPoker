import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { LEDGER } from "./fixtures";
import { sendAndTrack } from "./tx";
import { useTxList } from "./useTxList";

const HASH = `0x${"ab".repeat(32)}`;
const OWNER = "0x00000000000000000000000000000000000000d4";
const call = { to: LEDGER, data: "0x1234" } as const;

/** A wallet whose node never shows a receipt, as when it lags behind the public endpoint. */
function laggingWallet() {
  const calls: string[] = [];
  const provider: Eip1193Provider = {
    async request({ method }) {
      calls.push(method);
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") return "0x6080";
      if (method === "eth_sendTransaction") return HASH;
      return null;
    },
  };
  return { provider, calls };
}

const readerWith = (status: string) => ({ request: vi.fn(async (_call: { method: string }): Promise<unknown> => ({ status })) });

describe("receipts are read through the page's read client", () => {
  it("sendAndTrack asks the reader, never the wallet, for the receipt", async () => {
    const wallet = laggingWallet();
    const reader = readerWith("0x1");
    const outcome = await sendAndTrack(wallet.provider, OWNER, call, () => undefined, async () => undefined, reader as Eip1193Provider);
    expect(outcome).toBe("included");
    expect(reader.request).toHaveBeenCalledWith({ method: "eth_getTransactionReceipt", params: [HASH] });
    expect(wallet.calls).toEqual(["eth_sendTransaction"]);
  });

  it("useTxList tracks through the reader it is given", async () => {
    const wallet = laggingWallet();
    const reader = readerWith("0x1") as Eip1193Provider;
    const { result } = renderHook(() => useTxList(wallet.provider, OWNER, () => undefined, undefined, 2017, undefined, reader));
    await act(async () => void (await result.current.run("Withdraw", call)));
    expect(result.current.txs[0]).toMatchObject({ status: "included", call });
    expect(wallet.calls).not.toContain("eth_getTransactionReceipt");
  });

  it("a wait that began before the read client was known moves to it", async () => {
    vi.useFakeTimers();
    try {
      const wallet = laggingWallet();
      const reader = readerWith("0x1") as Eip1193Provider;
      const { result, rerender } = renderHook(({ r }) => useTxList(wallet.provider, OWNER, () => undefined, undefined, 2017, undefined, r), { initialProps: { r: null as Eip1193Provider | null } });
      await act(async () => {
        void result.current.run("Withdraw", call);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.txs[0]).toMatchObject({ status: "sent", hash: HASH });
      rerender({ r: reader });
      await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
      expect(result.current.txs[0]?.status).toBe("included");
    } finally {
      vi.useRealTimers();
    }
  });
});
