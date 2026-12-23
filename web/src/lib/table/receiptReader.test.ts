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

describe("the gas limit of a transaction is estimated by the page's public read client only", () => {
  /** A wallet on the table chain that keeps what it was asked to send. */
  function sendingWallet() {
    const methods: string[] = [];
    const sent: unknown[] = [];
    const provider: Eip1193Provider = {
      async request({ method, params }) {
        methods.push(method);
        if (method === "eth_chainId") return "0x7e1";
        if (method === "eth_getCode") return "0x6080";
        if (method === "eth_sendTransaction") {
          sent.push((params as unknown[])[0]);
          return HASH;
        }
        return { status: "0x1" };
      },
    };
    return { provider, methods, sent };
  }
  const publicReader = (estimate: () => unknown) => ({
    request: vi.fn(async ({ method }: { method: string; params?: unknown }): Promise<unknown> => (method === "eth_estimateGas" ? estimate() : { status: "0x1" })),
  });
  const mount = (wallet: Eip1193Provider, reader: Eip1193Provider | null) =>
    renderHook(() => useTxList(wallet, OWNER, () => undefined, undefined, 2017, undefined, reader));
  const asSent = { from: OWNER, to: call.to, data: call.data };
  const estimatesOf = (reader: ReturnType<typeof publicReader>) => reader.request.mock.calls.filter(([c]) => c.method === "eth_estimateGas");

  it("sends half as much again as the estimate, and lists the call as the sender passed it", async () => {
    const wallet = sendingWallet();
    const reader = publicReader(() => "0x13336");
    const { result } = mount(wallet.provider, reader as Eip1193Provider);
    await act(async () => void (await result.current.run("Withdraw", call)));
    expect(estimatesOf(reader)).toEqual([[{ method: "eth_estimateGas", params: [asSent] }]]);
    expect(wallet.sent).toEqual([{ ...asSent, gas: "0x1ccd1" }]);
    expect(wallet.methods).not.toContain("eth_estimateGas");
    // The cashier and the exits find their own record by this object.
    expect(result.current.txs[0]!.call).toBe(call);
  });

  it("sends without a limit when the estimate fails", async () => {
    const wallet = sendingWallet();
    const reader = publicReader(() => {
      throw new Error("execution reverted");
    });
    const { result } = mount(wallet.provider, reader as Eip1193Provider);
    await act(async () => void (await result.current.run("Withdraw", call)));
    expect(estimatesOf(reader)).toHaveLength(1);
    expect(wallet.sent).toEqual([asSent]);
    expect(result.current.txs[0]).toMatchObject({ status: "included" });
  });

  it("lists the record at once, and sends without a limit after 4 s of silence", async () => {
    vi.useFakeTimers();
    try {
      const wallet = sendingWallet();
      const reader = publicReader(() => new Promise(() => undefined));
      const { result } = mount(wallet.provider, reader as Eip1193Provider);
      await act(async () => {
        void result.current.run("Withdraw", call);
        await vi.advanceTimersByTimeAsync(3999);
      });
      expect(result.current.txs[0]).toMatchObject({ status: "sent", hash: null, call });
      expect(wallet.sent).toEqual([]);
      await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
      expect(wallet.sent).toEqual([asSent]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["there is no read client", () => null],
    ["the read client is the wallet itself", (wallet: Eip1193Provider) => wallet],
  ])("asks nobody for an estimate, and does not delay the send, when %s", async (_name, readerOf) => {
    vi.useFakeTimers();
    try {
      const wallet = sendingWallet();
      const { result } = mount(wallet.provider, readerOf(wallet.provider));
      await act(async () => {
        void result.current.run("Withdraw", call);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(wallet.sent).toEqual([asSent]);
      expect(wallet.methods).not.toContain("eth_estimateGas");
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for no estimate when the call carries its own limit", async () => {
    const wallet = sendingWallet();
    const reader = publicReader(() => "0x13336");
    const { result } = mount(wallet.provider, reader as Eip1193Provider);
    await act(async () => void (await result.current.run("Withdraw", { ...call, gas: 500_000n })));
    expect(estimatesOf(reader)).toEqual([]);
    expect(wallet.sent).toEqual([{ ...asSent, gas: "0x7a120" }]);
  });
});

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
