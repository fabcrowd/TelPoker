import { RPCInvokeMethodErr } from "@metamask/connect-multichain";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REJECTED_MESSAGE, walletErrorText, type Eip1193Provider } from "../wallet";
import { anyOpenSend, APP_TIMEOUT_TEXT, isAppTimeout, isConnectionError, readOpenSend } from "../walletWait";
import { MAYBE_OPEN_TEXT, OPEN_SENT_TEXT, STILL_OPEN_TEXT } from "./tx";
import { WRONG_TARGET_MESSAGE } from "./txGuard";
import { useTxList } from "./useTxList";

vi.mock("../remoteWallet", async (original) => ({ ...(await original<object>()), isRemoteProvider: () => true }));

const FROM = "0x00000000000000000000000000000000000000d4";
const CALL = { to: "0x1111111111111111111111111111111111111111", data: "0x" } as const;
const CHAIN_ID = 2017;
const HASH = `0x${"ab".repeat(32)}`;
/** What the library throws when the app has not answered within its 60 s. */
const TIMEOUT = new RPCInvokeMethodErr("Transport request timed out");

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A wallet in the app whose sends the test answers, and a chain whose nonce it moves. */
function app() {
  const chain = { latest: 5 };
  const sends: string[] = [];
  const answer: { send: () => Promise<unknown> } = { send: () => Promise.reject(TIMEOUT) };
  const provider: Eip1193Provider = {
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") return "0x6080";
      if (method === "eth_sendTransaction") {
        sends.push(method);
        return answer.send();
      }
      if (method === "eth_getTransactionCount") return `0x${(params![1] === "pending" ? 5 : chain.latest).toString(16)}`;
      return null;
    },
  };
  return { chain, sends, answer, provider };
}

const list = (provider: Eip1193Provider) => renderHook(() => useTxList(provider, FROM, () => undefined, undefined, CHAIN_ID, undefined, null, true));
type List = ReturnType<typeof list>;
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (page: List, label = "Add TEL"): Promise<void> => {
  act(() => void page.result.current.run(label, CALL));
  await wait(10);
};
const row = (page: List) => page.result.current.txs[0]!;

describe("the lock on money in over the app connection", () => {
  it("lets one of two presses at once through, in two tabs", async () => {
    const wallet = app();
    const a = list(wallet.provider);
    const b = list(wallet.provider);
    await act(async () => {
      void a.result.current.run("Add TEL", CALL);
      void b.result.current.run("Add TEL", CALL);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(wallet.sends).toHaveLength(1);
  });

  it("takes the record under the browser's lock where there is one", async () => {
    const request = vi.fn(async (_key: string, work: () => unknown) => work());
    vi.stubGlobal("navigator", { userAgent: "test", locks: { request } });
    await press(list(app().provider));
    expect(request).toHaveBeenCalledExactlyOnceWith(`tp-open-send:${CHAIN_ID}:${FROM}`, expect.any(Function));
  });

  it("holds after the library gave up, in this tab and another", async () => {
    const wallet = app();
    const a = list(wallet.provider);
    const b = list(wallet.provider);
    await press(a);
    expect(row(a)).toMatchObject({ open: true, hash: null, message: STILL_OPEN_TEXT });
    // The other tab is told by the storage event.
    act(() => void window.dispatchEvent(new StorageEvent("storage")));
    expect(row(b)).toMatchObject({ open: true, message: STILL_OPEN_TEXT });
    await press(b);
    await press(b, "Add TEL and authorize session key");
    await press(a);
    expect(wallet.sends).toHaveLength(1);
  });

  it("is let go when a check stops the deposit before it is sent", async () => {
    const wallet = app();
    const noContract: Eip1193Provider = { request: async (args) => (args.method === "eth_getCode" ? "0x" : wallet.provider.request(args)) };
    const page = list(noContract);
    await press(page);
    expect(wallet.sends).toHaveLength(0);
    expect(row(page).message).toBe(WRONG_TARGET_MESSAGE);
    expect(readOpenSend(CHAIN_ID, FROM)).toBeNull();
  });

  it("stays when the nonce rises, as a withdrawal would make it, and only says so", async () => {
    const wallet = app();
    const page = list(wallet.provider);
    await press(page);
    wallet.chain.latest = 6;
    await wait(10_000);
    expect(row(page)).toMatchObject({ open: true, message: OPEN_SENT_TEXT });
    await press(page);
    expect(wallet.sends).toHaveLength(1);
  });

  it("is still there after a reload, and ends 3 minutes from the press", async () => {
    const wallet = app();
    wallet.answer.send = () => new Promise(() => undefined);
    const first = list(wallet.provider);
    await press(first);
    first.unmount();
    await wait(60_000);
    const again = list(wallet.provider);
    expect(row(again)).toMatchObject({ open: true, message: STILL_OPEN_TEXT });
    await press(again);
    expect(wallet.sends).toHaveLength(1);
    await wait(2 * 60_000);
    expect(row(again)).toMatchObject({ open: false, message: MAYBE_OPEN_TEXT });
    expect(anyOpenSend()).toBe(false);
    await press(again);
    expect(wallet.sends).toHaveLength(2);
  });

  it.each([
    ["a hash came back", () => Promise.resolve(HASH)],
    ["the player refused", () => Promise.reject({ code: 4001 })],
    ["the wallet failed it before showing it", () => Promise.reject({ code: 4100 })],
  ])("ends when %s", async (name, send) => {
    const wallet = app();
    wallet.answer.send = send;
    const page = list(wallet.provider);
    await press(page);
    expect(readOpenSend(CHAIN_ID, FROM)).toBeNull();
    expect(page.result.current.txs.some((t) => t.open)).toBe(false);
    if (name === "the player refused") expect(row(page).message).toBe(REJECTED_MESSAGE);
  });
});

describe("what a player reads of the library's errors", () => {
  it("is plain words", () => {
    expect(isAppTimeout(TIMEOUT)).toBe(true);
    expect(walletErrorText(TIMEOUT, "Sign-in failed.")).toBe(APP_TIMEOUT_TEXT);
    expect(walletErrorText(new RPCInvokeMethodErr("socket closed"), "Sign-in failed.")).toBe("Sign-in failed.");
  });

  it("counts as the connection's own error only when it is one", () => {
    expect(isConnectionError(TIMEOUT)).toBe(true);
    expect(isConnectionError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isConnectionError({ code: 4001 })).toBe(false);
    expect(isConnectionError(new RPCInvokeMethodErr("refused", 4001, "User rejected the request."))).toBe(false);
  });
});
