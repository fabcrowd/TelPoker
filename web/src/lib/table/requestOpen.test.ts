import { act, cleanup, renderHook } from "@testing-library/react";
import { WalletRequestPendingError } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveWallet, type Eip1193Provider } from "../wallet";
import { CONFIG } from "./fixtures";
import { sendAndTrack, type TxRecord } from "./tx";
import { useWalletSession } from "./useWalletSession";

vi.mock("../wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("./readClient", async (original) => ({ ...(await original<object>()), watchPublicContracts: () => () => undefined }));

const OPEN = "Your wallet already has a request open. Open your wallet app and answer it.";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const pending = { code: -32002, message: "Request of type 'x' already pending." };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a send while the wallet already has a request open", () => {
  it.each([
    ["the wallet's own error", pending],
    ["the typed error", new WalletRequestPendingError()],
  ])("sends nothing and says so (%s)", async (_name, cause) => {
    const reports: Pick<TxRecord, "hash" | "status" | "message">[] = [];
    const provider: Eip1193Provider = { request: () => Promise.reject(cause) };
    const outcome = await sendAndTrack(provider, ADDRESS, { to: ADDRESS, data: "0x" }, (u) => reports.push(u));
    expect(reports).toEqual([{ hash: null, status: "failed", message: OPEN }]);
    expect(outcome).toBe("failed");
  });

  it("does not claim that nothing was sent for another -32002", async () => {
    const reports: Pick<TxRecord, "hash" | "status" | "message">[] = [];
    const provider: Eip1193Provider = { request: () => Promise.reject({ code: -32002, message: "Resource unavailable." }) };
    const outcome = await sendAndTrack(provider, ADDRESS, { to: ADDRESS, data: "0x" }, (u) => reports.push(u));
    expect(reports).toEqual([{ hash: null, status: "sent", message: "The wallet did not confirm. Check your wallet's activity." }]);
    expect(outcome).toBe("unknown");
  });
});

/** A wallet on another network that answers one method with "already pending". */
const busyAt = (busy: string): Eip1193Provider => ({
  request: ({ method }) => {
    if (method === busy) return Promise.reject(pending);
    if (method === "eth_requestAccounts") return Promise.resolve([ADDRESS]);
    if (method === "eth_chainId") return Promise.resolve(busy === "personal_sign" ? `0x${CONFIG.chainId.toString(16)}` : "0x1");
    return Promise.resolve(null);
  },
});

describe("sign-in and network switch while the wallet already has a request open", () => {
  it.each(["eth_requestAccounts", "wallet_switchEthereumChain", "personal_sign"])("says so at %s", async (busy) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { message: "sign me" } }))));
    vi.mocked(resolveWallet).mockResolvedValue({ provider: busyAt(busy), wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, null));
    await act(() => result.current.signIn());
    expect(result.current.error).toBe(OPEN);
    expect(result.current.me).toBeNull();
  });
});
