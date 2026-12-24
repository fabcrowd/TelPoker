import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { handLedgerAbi, playerVaultAbi, type MyAccount, type PublicTableState } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, zeroAddress, type Abi, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, LEDGER, tableState, VAULT } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import { setDisplayChain, showsChips } from "../../lib/unit";

const EARLIER = "0x00000000000000000000000000000000000000e5";
const mocks = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_EARLIER_VAULTS = "0x00000000000000000000000000000000000000e5";
  return { api: vi.fn(), socket: null as unknown };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const OWNER = "0x00000000000000000000000000000000000000d4";
const TEL = 10n ** 18n;
const ME = { address: OWNER, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as unknown as MyAccount;
const CAROL = { address: OWNER, profile: { username: "carol", country: "NL", memberSince: "2026-01-01" } } as unknown as MyAccount;
const abi = [...handLedgerAbi, ...playerVaultAbi] as Abi;
const LINE = "The table service is not answering. Your wallet exits and withdrawals still work.";

interface World {
  connected: boolean;
  chainId: string;
  code: string;
  seated: boolean;
  readsFail: boolean;
}
let world: World;
let sent: { to: string; fn: string; args: readonly unknown[] }[];

function answer(fn: string, to: string): unknown {
  if (fn === "openHandOf") return 0n;
  if (fn === "seatOfOwner") return [world.seated, 0];
  if (fn === "seatOf") return [world.seated ? OWNER : zeroAddress, 5n, false];
  if (fn === "sessionKeyOf") return [zeroAddress, 0n];
  if (fn === "lobbyBalance") return to === EARLIER ? 3n * TEL : 7n * TEL;
  throw new Error(`unexpected ${fn}`);
}

const wallet = {
  request: async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
    if (method === "eth_requestAccounts") world.connected = true;
    if (method === "eth_accounts" || method === "eth_requestAccounts") return world.connected ? [OWNER] : [];
    if (method === "eth_chainId") return world.chainId;
    if (method === "eth_getCode") return world.code;
    if (method === "eth_getBalance") return "0x5";
    if (method === "eth_getTransactionReceipt") return { status: "0x1" };
    if (method === "wallet_switchEthereumChain") return null;
    const call = params?.[0] as { to: string; data: Hex };
    if (method === "eth_sendTransaction") {
      const { functionName, args } = decodeFunctionData({ abi, data: call.data });
      sent.push({ to: call.to.toLowerCase(), fn: functionName, args: args ?? [] });
      return `0x${"ab".repeat(32)}`;
    }
    if (method === "eth_call") {
      if (world.readsFail) throw new Error("down");
      if (world.code === "0x") return "0x"; // An address with no contract answers a view with nothing.
      const { functionName } = decodeFunctionData({ abi, data: call.data });
      return encodeFunctionResult({ abi, functionName, result: answer(functionName, call.to.toLowerCase()) as never });
    }
    throw new Error(`unexpected ${method}`);
  },
};

const socketOf = (state: PublicTableState | null, connected: boolean): TableSocket => ({
  connected, attempts: connected ? 0 : 1, authed: false, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: () => connected, reconnect: () => undefined,
});

/** One good visit while the service is up, then the service goes down. */
async function visitThenServiceDown(): Promise<void> {
  mocks.api.mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  const { unmount } = render(<TablePage tableId={1} />);
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  unmount();
  mocks.api.mockImplementation(async () => Promise.reject(new Error("down")));
}

beforeEach(() => {
  localStorage.clear();
  sent = [];
  world = { connected: true, chainId: "0x7e1", code: "0x6080", seated: true, readsFail: false };
  mocks.api.mockReset();
  mocks.socket = socketOf(null, false);
  // The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
  setDisplayChain(731);
  vi.stubGlobal("ethereum", wallet);
  vi.stubGlobal("fetch", async () => Promise.reject(new Error("no network in tests")));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the display unit after a page load on which the server could not read the chain", () => {
  it("is taken from the table's config", async () => {
    setDisplayChain(null);
    mocks.api.mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
    render(<TablePage tableId={1} />);
    await waitFor(() => expect(showsChips()).toBe(true));
  });

  it("is not overwritten when the server did set it", async () => {
    setDisplayChain(731);
    mocks.api.mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
    render(<TablePage tableId={1} />);
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    expect(showsChips()).toBe(false);
  });
});

describe("the page opened while the table service is down", () => {
  // The page's own server asks the same service who is signed in, so a reload arrives with no account (getMe returns null).
  it.each([["with the signed-in account", ME], ["with no account, because the service could not say who is signed in", null]])("%s: leaves from the wallet", async (_name, me) => {
    await visitThenServiceDown();
    render(<TablePage tableId={1} initialMe={me} />);
    fireEvent.click(await screen.findByTestId("leave-direct"));
    await waitFor(() => expect(sent).toEqual([{ to: LEDGER, fn: "requestLeaveDirect", args: [1] }]));
    expect(screen.getByTestId("connection-card").textContent).toContain(LINE);
    expect(screen.queryByTestId("connect-button")).toBeNull();
  });

  it("withdraws from the lobby balance and from the earlier vault, and does not claim an empty stack", async () => {
    await visitThenServiceDown();
    render(<TablePage tableId={1} />);
    await waitFor(() => expect(screen.getByTestId("lobby-balance").textContent).toBe("7.0000"));
    expect(screen.getByTestId("at-table-balance").textContent).toBe("...");
    fireEvent.change(screen.getByTestId("withdraw-amount"), { target: { value: "7" } });
    fireEvent.click(screen.getByTestId("withdraw-button"));
    await waitFor(() => expect(sent).toEqual([{ to: VAULT, fn: "withdraw", args: [7n * TEL] }]));
    fireEvent.click(await screen.findByTestId("earlier-vault-withdraw-0"));
    await waitFor(() => expect(sent[1]).toEqual({ to: EARLIER, fn: "withdraw", args: [3n * TEL] }));
  });

  it("connects a wallet that is not connected yet, without the service's sign-in", async () => {
    await visitThenServiceDown();
    world.connected = false;
    render(<TablePage tableId={1} />);
    const button = await screen.findByRole("button", { name: "Connect your wallet" });
    await waitFor(() => expect(screen.getByTestId("connection-state").dataset.state).toBe("needs-sign-in"));
    expect(screen.queryByTestId("exits")).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByTestId("leave-direct")).toBeTruthy();
    expect(mocks.api.mock.calls.map((c) => c[0])).not.toContain("/api/auth/challenge");
  });

  it("shows the exits when the chain cannot be read either", async () => {
    await visitThenServiceDown();
    world.readsFail = true;
    render(<TablePage tableId={1} initialMe={ME} />);
    expect(((await screen.findByTestId("leave-direct")) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([["the wallet is on another chain", { chainId: "0x1" }], ["the remembered contract has no code", { code: "0x" }]])("sends nothing when %s", async (_name, wrong) => {
    await visitThenServiceDown();
    Object.assign(world, wrong);
    render(<TablePage tableId={1} initialMe={ME} />);
    fireEvent.click(await screen.findByTestId("leave-direct"));
    await waitFor(() => expect(screen.getByTestId("tx-row").textContent).toContain("Nothing was sent."));
    expect(sent).toEqual([]);
  });
});

describe("the exits and the two views of the seat", () => {
  const live = async (me: MyAccount): Promise<void> => {
    mocks.api.mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
    mocks.socket = socketOf(tableState(), true);
    render(<TablePage tableId={1} initialMe={me} />);
    await screen.findByTestId("cashier");
  };

  it("show when only the chain knows the seat", async () => {
    await live(CAROL);
    expect(await screen.findByTestId("exits")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("exits")).not.toBeNull();
  });

  it("hide once the table service and the chain both say there is no seat", async () => {
    world.seated = false;
    await live(CAROL);
    await waitFor(() => expect(screen.queryByTestId("exits")).toBeNull());
  });

  it("show when only the table service knows the seat", async () => {
    world.seated = false;
    await live(ME);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("exits")).not.toBeNull();
  });
});
