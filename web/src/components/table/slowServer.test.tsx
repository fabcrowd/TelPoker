import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MyAccount } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { CONFIG } from "../../lib/table/fixtures";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { TablePage } from "./TablePage";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: vi.fn(), ApiError: class extends Error {} }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("../../lib/table/readClient", async (original) => ({ ...(await original<object>()), watchPublicContracts: () => () => undefined }));
vi.mock("../../lib/table/useTableSocket", () => ({
  useTableSocket: () => ({ connected: true, attempts: 0, authed: false, proving: false, state: null, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn() }),
}));

const SILENT = "No request on your screen? Open your wallet app and look for it there.";
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ME = { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as unknown as MyAccount;
const never = (): Promise<never> => new Promise(() => undefined);

/**
 * A wallet that answers every prompt at once and goes on naming the other network. The first account list asked for after the switch, by
 * the refresh that follows it, never answers; the page's poll then finds the other network and shows the switch button again.
 */
const asked: string[] = [];
let hung = false;
const provider: Eip1193Provider = {
  request: ({ method }) => {
    asked.push(method);
    if (method === "eth_accounts") {
      if (hung || !asked.includes("wallet_switchEthereumChain")) return Promise.resolve([ADDRESS]);
      hung = true;
      return never();
    }
    return Promise.resolve(method === "eth_requestAccounts" ? [ADDRESS] : method === "eth_chainId" ? "0x1" : null);
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  asked.length = 0;
  hung = false;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  // The config is served; the sign-in challenge never is.
  vi.mocked(apiRequest).mockImplementation(((path: string) => (path.startsWith("/api/auth") ? never() : Promise.resolve({ data: CONFIG, meta: undefined }))) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the table's wallet buttons with a slow server", () => {
  it("do not blame the wallet on sign-in", async () => {
    render(<TablePage tableId={1} />);
    await wait(100);
    fireEvent.click(screen.getByTestId("connect-button"));
    await wait(60_000);
    expect(asked).toContain("wallet_switchEthereumChain");
    // The sign-in got as far as the server and is still there: a sign-in that failed early would show no hint either.
    expect(vi.mocked(apiRequest).mock.calls.map(([path]) => path)).toContain("/api/auth/challenge");
    expect(screen.getByTestId("connect-button").textContent).toBe("Waiting for your wallet…");
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it("end the switch's wait once the wallet has switched", async () => {
    render(<TablePage tableId={1} initialMe={ME} />);
    await wait(100);
    fireEvent.click(screen.getByTestId("switch-network"));
    await wait(60_000);
    expect(asked).toContain("wallet_switchEthereumChain");
    expect(screen.queryByText(SILENT)).toBeNull();
    expect(screen.queryByText("Waiting for your wallet…")).toBeNull();
  });
});
