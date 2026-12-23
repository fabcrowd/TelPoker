import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { useTxList } from "./useTxList";

const OWNER = "0x00000000000000000000000000000000000000d4";
const OTHER = "0x00000000000000000000000000000000000000e5";
const HASH = `0x${"ab".repeat(32)}`;
const CHAIN_ID = 2017;
const KEY = `tp-pending-tx:${CHAIN_ID}:${OWNER}`;
const MINUTE = 60_000;
const CALL = { to: "0x1111111111111111111111111111111111111111", data: "0x" } as const;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A wallet on the table chain whose receipt is whatever `receipt` holds at the time of the read. */
function wallet(receipt: { now: unknown }): Eip1193Provider {
  return {
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") return "0x6080";
      if (method === "eth_sendTransaction") return HASH;
      return receipt.now;
    },
  };
}

const mount = (provider: Eip1193Provider, onSettled: () => void = () => undefined, account: string = OWNER, chainId: number = CHAIN_ID) =>
  renderHook(() => useTxList(provider, account, onSettled, undefined, chainId, undefined, null, true));

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const entry = (over: object = {}) => ({ hash: HASH, label: "Add TEL", chainId: CHAIN_ID, account: OWNER, sentAt: Date.now(), ...over });

describe("the nonce of a transaction the site's reader does not serve", () => {
  /** A reader that has no such transaction, on a chain whose owner nonce has passed 5 without a receipt. */
  const blindReader = (byHash: () => Promise<unknown>): Eip1193Provider => ({
    request: async ({ method }) => {
      if (method === "eth_getTransactionByHash") return byHash();
      return method === "eth_getTransactionCount" ? "0x6" : null;
    },
  });
  const walletKnowing = (byHash: () => Promise<unknown>, receipt: { now: unknown } = { now: null }): Eip1193Provider => {
    const plain = wallet(receipt);
    return { request: (args) => (args.method === "eth_getTransactionByHash" ? byHash() : plain.request(args)) };
  };
  const send = (provider: Eip1193Provider, reader: Eip1193Provider) => {
    const page = renderHook(() => useTxList(provider, OWNER, () => undefined, undefined, CHAIN_ID, undefined, reader, true));
    act(() => void page.result.current.run("Add TEL", CALL));
    return page;
  };

  it.each([
    ["answers nothing", () => Promise.resolve(null)],
    ["fails", () => Promise.reject(new Error("not served"))],
  ])("is asked of the wallet when the reader %s", async (_name, byHash) => {
    const { result } = send(walletKnowing(async () => ({ nonce: "0x5" })), blindReader(byHash));
    await wait(1000);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toMatchObject([{ hash: HASH, nonce: 5 }]);
    await wait(35_000);
    expect(result.current.txs[0]).toMatchObject({ unwatched: true });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not stop the receipt polling when the wallet never answers", async () => {
    const receipt = { now: null as unknown };
    const provider = walletKnowing(() => new Promise(() => undefined), receipt);
    // The receipt is read through the reader: give it the wallet's answer for it.
    const blind = blindReader(async () => null);
    const { result } = send(provider, { request: (args) => (args.method === "eth_getTransactionReceipt" ? Promise.resolve(receipt.now) : blind.request(args)) });
    await wait(1000);
    receipt.now = { status: "0x1" };
    await wait(20_000);
    expect(result.current.txs[0]).toMatchObject({ status: "included" });
  });
});

describe("the callback run when a transaction settles", () => {
  it("is the one of the latest render, not the one the transaction was sent with", async () => {
    const receipt = { now: null as unknown };
    const provider = wallet(receipt);
    const whenSent = vi.fn();
    const latest = vi.fn();
    const page = renderHook(({ account, onSettled }) => useTxList(provider, account, onSettled, undefined, CHAIN_ID), { initialProps: { account: OWNER, onSettled: whenSent } });
    act(() => void page.result.current.run("Add TEL", CALL));
    await wait(1000);
    page.rerender({ account: OTHER, onSettled: latest });
    receipt.now = { status: "0x1" };
    await wait(5000);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(whenSent).not.toHaveBeenCalled();
  });
});

describe("a sent transaction across a page reload", () => {
  it("is restored as pending, settles, refreshes the balances and leaves storage", async () => {
    const first = mount(wallet({ now: null }));
    act(() => void first.result.current.run("Add TEL", CALL));
    await wait(1000);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toEqual([entry({ sentAt: expect.any(Number) })]);
    first.unmount();

    const receipt = { now: null as unknown };
    const onSettled = vi.fn();
    const second = mount(wallet(receipt), onSettled);
    await wait(0);
    expect(second.result.current.txs).toMatchObject([{ label: "Add TEL", hash: HASH, status: "sent" }]);
    receipt.now = { status: "0x1" };
    await wait(5000);
    expect(second.result.current.txs).toMatchObject([{ status: "included" }]);
    expect(onSettled).toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps a withdrawal's amount and nonce, and gives both back to the restored record", async () => {
    const provider: Eip1193Provider = { request: async (args) => (args.method === "eth_getTransactionByHash" ? { nonce: "0x5" } : wallet({ now: null }).request(args)) };
    const first = mount(provider);
    act(() => void first.result.current.runOutcome("Withdraw", CALL, 3_000_000_000_000_000_000n));
    await wait(1000);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toEqual([entry({ label: "Withdraw", sentAt: expect.any(Number), nonce: 5, amount: "3000000000000000000" })]);
    first.unmount();
    const second = mount(wallet({ now: null }));
    await wait(0);
    expect(second.result.current.txs).toMatchObject([{ label: "Withdraw", amount: 3_000_000_000_000_000_000n, sentAt: expect.any(Number) }]);
  });

  const good = (over: object = {}) => entry({ hash: `0x${"cd".repeat(32)}`, ...over });

  it.each<[string, unknown]>([
    ["not an object", 5],
    ["null", null],
    ["a hash that is not a string", entry({ hash: { toString: 1 } })],
    ["a hash that is not a transaction hash", entry({ hash: "0x12" })],
    ["a label that is not a string", entry({ label: 7 })],
    ["a chain id as text", entry({ chainId: String(CHAIN_ID) })],
    ["an account that is not a string", entry({ account: { toString: 1 } })],
    ["a time as text", entry({ sentAt: "1" })],
    ["a time days ahead", entry({ sentAt: Date.parse("2999-01-01") })],
    ["a nonce as text", entry({ nonce: "5" })],
    ["a negative nonce", entry({ nonce: -1 })],
    ["an amount that cannot become a string", entry({ label: "Withdraw", amount: { toString: 1, valueOf: 1 } })],
    ["an amount that is a number", entry({ label: "Withdraw", amount: 5 })],
    ["an amount with a fraction", entry({ label: "Withdraw", amount: "1.5" })],
  ])("drops a stored record with %s, and keeps the good one beside it", async (_name, bad) => {
    localStorage.setItem(KEY, JSON.stringify([bad, good()]));
    const { result } = mount(wallet({ now: null }));
    await wait(0);
    expect(result.current.txs.map((t) => t.hash)).toEqual([good().hash]);
  });

  it("takes a huge amount as an amount", async () => {
    const amount = "9".repeat(5000);
    localStorage.setItem(KEY, JSON.stringify([entry({ label: "Withdraw", amount })]));
    const { result } = mount(wallet({ now: null }));
    await wait(0);
    expect(result.current.txs[0]?.amount).toBe(BigInt(amount));
  });

  it("shows as failed when the chain rejected it", async () => {
    localStorage.setItem(KEY, JSON.stringify([entry()]));
    const { result } = mount(wallet({ now: { status: "0x0" } }));
    await wait(0);
    expect(result.current.txs).toMatchObject([{ status: "failed", message: "The chain rejected this transaction." }]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("is not restored for another account or another chain", async () => {
    localStorage.setItem(KEY, JSON.stringify([entry()]));
    const other = mount(wallet({ now: null }), undefined, OTHER);
    const elsewhere = mount(wallet({ now: null }), undefined, OWNER, 731);
    localStorage.setItem(`tp-pending-tx:${CHAIN_ID}:${OTHER}`, JSON.stringify([entry()]));
    const mislabeled = mount(wallet({ now: null }), undefined, OTHER);
    await wait(0);
    expect(other.result.current.txs).toEqual([]);
    expect(elsewhere.result.current.txs).toEqual([]);
    expect(mislabeled.result.current.txs).toEqual([]);
  });

  it("is dropped once it is older than the list tracks", async () => {
    localStorage.setItem(KEY, JSON.stringify([entry({ sentAt: Date.now() - 20 * MINUTE })]));
    const { result } = mount(wallet({ now: null }));
    await wait(0);
    expect(result.current.txs).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("is watched only for what is left of the 20 minutes, then leaves storage", async () => {
    localStorage.setItem(KEY, JSON.stringify([entry({ sentAt: Date.now() - 19 * MINUTE })]));
    const { result } = mount(wallet({ now: null }));
    await wait(2 * MINUTE);
    expect(result.current.txs[0]?.message).toBe("Still pending on the chain. Check the explorer link.");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("storage that throws does not break the list", async () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("blocked");
      });
    }
    const receipt = { now: null as unknown };
    const { result } = mount(wallet(receipt));
    act(() => void result.current.run("Add TEL", CALL));
    await wait(1000);
    receipt.now = { status: "0x1" };
    await wait(5000);
    expect(result.current.txs).toMatchObject([{ hash: HASH, status: "included" }]);
  });
});
