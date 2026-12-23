import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../lib/table/fixtures";
import { useTxList } from "../../lib/table/useTxList";
import type { WalletSession } from "../../lib/table/useWalletSession";
import { Cashier } from "./Cashier";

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

function Page() {
  const txs = useTxList(provider, ADDRESS, () => undefined, undefined, CONFIG.chainId, undefined, null, true);
  return <Cashier session={session} txs={txs} config={CONFIG} atTable={null} />;
}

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
