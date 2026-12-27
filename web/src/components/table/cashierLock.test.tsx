import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../lib/table/fixtures";
import { MAYBE_OPEN_TEXT, STILL_OPEN_TEXT } from "../../lib/table/tx";
import { useTxList } from "../../lib/table/useTxList";
import type { WalletSession } from "../../lib/table/useWalletSession";
import type { Eip1193Provider } from "../../lib/wallet";
import { Cashier } from "./Cashier";
import { TxList } from "./TxList";

const TEL = 10n ** 18n;
const MINUTE = 60_000;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const HASH = `0x${"ab".repeat(32)}`;
const GAVE_UP = "Add TEL: Still pending on the chain. Check the explorer link.";

/** A wallet whose deposit was replaced: the hash it gave never gets a receipt. */
const provider = {
  request: async ({ method }: { method: string }) => {
    if (method === "eth_chainId") return "0x7e1";
    if (method === "eth_getCode") return "0x6080";
    if (method === "eth_sendTransaction") return HASH;
    return null;
  },
};
const session = {
  account: ADDRESS, decision: "ready", networkName: "Telcoin Adiri Testnet", wallet: 1_000n * TEL, lobby: 10n * TEL, refresh: async () => undefined,
  chain: { provider, reader: provider, config: CONFIG, owner: ADDRESS },
} as unknown as WalletSession;

const OTHER = "0x00000000000000000000000000000000000000e5";
const REPLACED = "Add TEL: Your transaction was canceled or replaced in your wallet. Check your lobby balance before you send it again.";

function Page({ wallet = provider, account = ADDRESS }: { wallet?: Eip1193Provider; account?: string }) {
  const txs = useTxList(wallet, account, () => undefined, undefined, CONFIG.chainId, undefined, null, true);
  return (
    <>
      <Cashier session={{ ...session, account: account as `0x${string}` }} txs={txs} config={CONFIG} atTable={null} />
      <TxList txs={txs.txs} explorerUrl={null} />
    </>
  );
}

/** A chain where the owner's nonce can move past the deposit's, and the node then forgets the deposit's hash. */
function replaceable() {
  const chain = { replaced: false };
  const wallet: Eip1193Provider = {
    request: async (args) => {
      if (args.method === "eth_getTransactionByHash") return chain.replaced ? null : { nonce: "0x5" };
      if (args.method === "eth_getTransactionCount") return chain.replaced ? "0x6" : "0x5";
      return provider.request(args);
    },
  };
  return { chain, wallet };
}

const sendThree = (): void => {
  fireEvent.change(screen.getByTestId("add-tel-amount"), { target: { value: "3" } });
  fireEvent.click(addButton());
};
const stored = (): string | null => localStorage.getItem(`tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`);

describe("a deposit the wallet canceled or replaced", () => {
  function expectReleased(): void {
    expect(addButton().disabled).toBe(false);
    expect(screen.getByTestId("add-tx-message").textContent).toBe(REPLACED);
    expect(stored()).toBeNull();
  }

  it("frees Add within a detection cycle when this page sent it", async () => {
    const { chain, wallet } = replaceable();
    render(<Page wallet={wallet} />);
    sendThree();
    await wait(MINUTE);
    expect(addButton().disabled).toBe(true);
    chain.replaced = true;
    await wait(35_000);
    expectReleased();
  });

  it("frees Add within a detection cycle when it was restored after a reload", async () => {
    const { chain, wallet } = replaceable();
    const first = render(<Page wallet={wallet} />);
    sendThree();
    await wait(1000);
    const kept = stored()!;
    first.unmount();
    cleanup();
    // The reloaded page: the node no longer knows the hash, so only the stored record can tell its nonce.
    chain.replaced = true;
    localStorage.setItem(`tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`, kept);
    render(<Page wallet={{ request: wallet.request }} />);
    await wait(20_000);
    expectReleased();
  });
});

describe("another account on the same page", () => {
  it("sees neither the first account's deposit nor its lock, and the first gets both back", async () => {
    const page = render(<Page />);
    sendThree();
    await wait(1000);
    expect(addButton().disabled).toBe(true);
    page.rerender(<Page account={OTHER} />);
    expect(screen.queryAllByTestId("tx-row")).toEqual([]);
    expect(addButton().disabled).toBe(false);
    page.rerender(<Page />);
    expect(screen.getAllByTestId("tx-row")).toHaveLength(1);
    expect(addButton().disabled).toBe(true);
  });
});

describe("a deposit still open in the MetaMask app when the page is loaded again", () => {
  it("keeps Add off until 3 minutes from the press, and never sends it again", async () => {
    localStorage.setItem(`tp-open-send:${CONFIG.chainId}:${ADDRESS}`, JSON.stringify({ id: "a", label: "Add TEL", nonce: 5, since: Date.now() - MINUTE }));
    const request = vi.fn(async ({ method }: { method: string }) => (method === "eth_getTransactionCount" ? "0x5" : provider.request({ method })));
    render(<Page wallet={{ request }} />);
    await wait(1000);
    expect(addButton().disabled).toBe(true);
    expect(screen.getByTestId("add-tx-message").textContent).toBe(`Add TEL: ${STILL_OPEN_TEXT}`);
    await wait(2 * MINUTE);
    expect(addButton().disabled).toBe(false);
    expect(screen.getByTestId("add-tx-message").textContent).toBe(`Add TEL: ${MAYBE_OPEN_TEXT}`);
    expect(request.mock.calls.filter(([a]) => a.method === "eth_sendTransaction")).toEqual([]);
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const addButton = (): HTMLButtonElement => screen.getByTestId("add-tel-button") as HTMLButtonElement;

function expectUnlocked(): void {
  expect(addButton().disabled).toBe(false);
  expect(addButton().textContent).toBe("Add TEL");
  expect(screen.getByTestId("add-tx-message").textContent).toBe(GAVE_UP);
}

describe("the lock on adding TEL while a deposit is watched", () => {
  it("ends when the page stops watching a deposit it sent", async () => {
    render(<Page />);
    fireEvent.change(screen.getByTestId("add-tel-amount"), { target: { value: "3" } });
    fireEvent.click(addButton());
    await wait(19 * MINUTE);
    expect(addButton().disabled).toBe(true);
    await wait(2 * MINUTE);
    expectUnlocked();
  });

  it("ends after what is left of the 20 minutes for a restored one", async () => {
    localStorage.setItem(`tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`, JSON.stringify([{ hash: HASH, label: "Add TEL", chainId: CONFIG.chainId, account: ADDRESS, sentAt: Date.now() - 5 * MINUTE }]));
    render(<Page />);
    await wait(14 * MINUTE);
    expect(addButton().disabled).toBe(true);
    await wait(2 * MINUTE);
    expectUnlocked();
  });
});
