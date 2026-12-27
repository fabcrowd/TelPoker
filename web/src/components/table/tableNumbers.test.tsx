// A replacement table (ids 11 to 17) is known by the old number: people see the number, links and requests keep the id,
// and an old link to a table that is no longer in service leads to the one with that number.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { handLedgerAbi, Phase, type LobbyTableView, type PublicTableState } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, zeroAddress, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lobbyTable } from "../../lib/lobby/fixtures";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, tables: null as unknown[] | null, asked: [] as string[], replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => {
  class ApiError extends Error {}
  return {
    apiRequest: async (path: string) => {
      mocks.asked.push(path);
      if (path === "/api/tables" && mocks.tables === null) throw new ApiError("down");
      return { data: path === "/api/tables" ? mocks.tables : path === "/api/events" ? [] : CONFIG, meta: undefined };
    },
    ApiError,
    pageHead: async () => ({ headers: new Headers() }),
  };
});
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

setDisplayChain(731);

const noop = async (): Promise<void> => undefined;
const base: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null,
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

function setup(state: PublicTableState | null, extra: Partial<TableSocket> = {}): void {
  mocks.session = base;
  mocks.socket = { connected: true, attempts: 0, authed: false, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn(), ...extra } satisfies TableSocket;
}
const unknown = (): void => setup(null, { notice: "No such table.", noticeCode: "UNKNOWN_TABLE", noticeSeq: 1 });
const settle = async (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const listed = (id: number, number?: number): LobbyTableView => lobbyTable(id, 0, number === undefined ? {} : { number });

beforeEach(() => {
  mocks.tables = [];
  mocks.asked = [];
  mocks.replace.mockClear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a replacement table is known by its number", () => {
  it("shows the number in the top bar and the invite, and keeps the id in the link", async () => {
    setup(tableState({ table: 11, number: 1 }));
    render(<TablePage tableId={11} />);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Table 1");
    fireEvent.click(screen.getAllByTestId("invite-friend")[0]!);
    const panel = screen.getByTestId("invite-panel");
    expect(panel.getAttribute("aria-label")).toBe("Invite a friend to Table 1");
    expect(panel.innerHTML).toContain("/table/11");
  });

  it("takes the number the server read for the page until the table's state is there", async () => {
    setup(null);
    render(<TablePage tableId={11} initialNumber={1} />);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Table 1");
  });
});

const OWNER: Address = "0x00000000000000000000000000000000000000d4";

/** A chain where the owner sits in seat 3 of table `at` (0: nowhere) of the deployment the page plays on, with no hand open. */
function chainWith(at: number, broken = false): NonNullable<WalletSession["chain"]> {
  const abi = handLedgerAbi;
  const reader = {
    request: async ({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
      if (method === "eth_getBlockByNumber") return { timestamp: "0x6b49d200" };
      if (method !== "eth_call" || broken) throw new Error("node down");
      const [{ data }] = params as [{ data: Hex }];
      const { functionName, args } = decodeFunctionData({ abi, data });
      const mine = Number(args?.[0] ?? 0) === at;
      if (functionName === "seatOfOwner") return encodeFunctionResult({ abi, functionName, result: [mine, mine ? 3 : 0] });
      if (functionName === "seatOf") return encodeFunctionResult({ abi, functionName, result: [OWNER, 4n * 10n ** 18n, false] });
      if (functionName === "openHandOf") return encodeFunctionResult({ abi, functionName, result: 0n });
      throw new Error(`no ${functionName}`);
    },
  };
  return { provider: reader, reader, owner: OWNER, config: CONFIG } as unknown as NonNullable<WalletSession["chain"]>;
}

const onReplacement = async (at: number, broken = false): Promise<void> => {
  setup(tableState({ table: 11, number: 1 }));
  mocks.session = { ...base, account: OWNER, chainOk: true, chain: chainWith(at, broken) };
  render(<TablePage tableId={11} />);
  await settle();
  await settle();
};

describe("a seat left at the table that was replaced", () => {
  it("is shown on the replacement's page with the exit, for the old id", async () => {
    await onReplacement(1);
    expect(screen.getByTestId("earlier-seat-row-0").textContent).toContain("Your seat at the old table 1");
    expect(screen.getByTestId("earlier-seat-stack-0").textContent).toBe("4.0000");
    expect(screen.getByTestId("earlier-seat-leave-0")).toBeTruthy();
  });

  it("shows no notice without a seat there", async () => {
    await onReplacement(0);
    expect(screen.queryByTestId("earlier-seats")).toBeNull();
    expect(screen.queryByTestId("replaced-unread")).toBeNull();
  });

  it("says that it could not be checked when the chain cannot be read", async () => {
    await onReplacement(1, true);
    expect(screen.getByTestId("replaced-unread").textContent).toContain("could not check whether you still have a seat at the old table 1");
    expect(screen.queryByTestId("earlier-seats")).toBeNull();
  });
});

/** `chainWith(1)` as a wallet too, which keeps what it is asked to send. `stalled`: the owner has asked to leave and the hand is long past its wait. */
function walletWith(stalled: boolean) {
  const abi = handLedgerAbi;
  const base = chainWith(1).reader;
  const sends: { from: string; to: string; data: Hex }[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
    if (method === "eth_chainId") return `0x${CONFIG.chainId.toString(16)}`;
    if (method === "eth_getCode") return "0x60";
    if (method === "eth_estimateGas") return "0x10000";
    if (method === "eth_sendTransaction") {
      sends.push((params as [(typeof sends)[number]])[0]);
      return `0x${"ab".repeat(32)}`;
    }
    if (method === "eth_getTransactionByHash") return { nonce: "0x1" };
    if (method === "eth_getTransactionCount") return "0x1";
    if (method === "eth_getTransactionReceipt") return null;
    if (stalled && method === "eth_call") {
      const [{ data }] = params as [{ data: Hex }];
      const { functionName, args } = decodeFunctionData({ abi, data });
      const mine = Number(args?.[0] ?? 0) === 1;
      if (functionName === "seatOf") return encodeFunctionResult({ abi, functionName, result: [OWNER, 4n * 10n ** 18n, true] });
      if (functionName === "openHandOf") return encodeFunctionResult({ abi, functionName, result: mine ? 9n : 0n });
      if (functionName === "tableConfig")
        return encodeFunctionResult({ abi, functionName, result: { smallBlind: 1n, bigBlind: 2n, minBuyIn: 10n, maxBuyIn: 100n, maxSeats: 6, rakeBps: 0, rakeCap: 0n, actTimeout: 30, seedTimeout: 60, settleTimeout: 120, relayer: zeroAddress, handFee: 0n } });
      if (functionName === "handView") return encodeFunctionResult({ abi, functionName, result: [Phase.AwaitDeal, 1, 0, 0n, 4, [], [], 0, 0] });
      // Its last progress is one second after 1970: every wait is over.
      if (functionName === "handMeta") return encodeFunctionResult({ abi, functionName, result: [`0x${"00".repeat(32)}`, 1n, 0, 0, 0, 0n, 0, [1], [zeroAddress], [0n]] });
    }
    return base.request({ method, params } as Parameters<typeof base.request>[0]);
  };
  return { sends, provider: { request } };
}

describe("the ways out of a seat at the replaced table", () => {
  const open = async (stalled: boolean) => {
    const { provider, sends } = walletWith(stalled);
    setup(tableState({ table: 11, number: 1 }));
    mocks.session = { ...base, account: OWNER, chainOk: true, provider, chain: { ...chainWith(1), provider, reader: provider } };
    render(<TablePage tableId={11} />);
    await settle();
    await settle();
    return sends;
  };
  const press = async (testId: string): Promise<void> => {
    fireEvent.click(screen.getByTestId(testId));
    await settle();
  };
  const sent = (sends: { from: string; to: string; data: Hex }[]) =>
    sends.map(({ from, to, data }) => ({ from: from.toLowerCase(), to: to.toLowerCase(), ...decodeFunctionData({ abi: handLedgerAbi, data }) }));
  const ours = { from: OWNER.toLowerCase(), to: CONFIG.contracts.handLedger.toLowerCase(), args: [1] };

  it("sends the leave request for the old table from the player's own wallet", async () => {
    const sends = await open(false);
    await press("earlier-seat-leave-0");
    expect(sent(sends)).toEqual([{ ...ours, functionName: "requestLeaveDirect" }]);
  });

  it("sends the force exit for the old table once it is due", async () => {
    const sends = await open(true);
    await press("earlier-seat-force-0");
    expect(sent(sends)).toEqual([{ ...ours, functionName: "forceExit" }]);
  });
});

describe("an old link to a table that has been replaced", () => {
  it("leads to the table with that number, keeping the query string", async () => {
    window.history.replaceState(null, "", "/table/1?from=invite&x=2");
    mocks.tables = [listed(11, 1), listed(12, 2)];
    unknown();
    render(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace.mock.calls).toEqual([["/table/11?from=invite&x=2"]]);
  });

  it("stays where a table with that id is in service", async () => {
    mocks.tables = [listed(1), listed(11, 1)];
    unknown();
    render(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId("no-such-table")).toBeTruthy();
  });

  it("says what it says today while the list cannot be read, and asks once", async () => {
    mocks.tables = null;
    unknown();
    const view = render(<TablePage tableId={1} />);
    await settle();
    view.rerender(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId("no-such-table").textContent).toContain("There is no table 1");
    expect(mocks.asked.filter((p) => p === "/api/tables")).toHaveLength(1);
  });
});
