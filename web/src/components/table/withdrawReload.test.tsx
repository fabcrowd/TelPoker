import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../lib/table/fixtures";
import { useTxList } from "../../lib/table/useTxList";
import type { WalletSession } from "../../lib/table/useWalletSession";
import type { Eip1193Provider } from "../../lib/wallet";
import { Cashier } from "./Cashier";

const TEL = 10n ** 18n;
const MINUTE = 60_000;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const OTHER = "0x00000000000000000000000000000000000000e5";
const HASH = `0x${"ab".repeat(32)}`;
const KEY = `tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`;

/** A wallet and node in one: the receipt and the fate of the transaction are whatever `chain` holds at the time of the read. */
function fake() {
  const chain = { receipt: null as object | null, replaced: false, sends: 0 };
  const wallet: Eip1193Provider = {
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") return "0x6080";
      if (method === "eth_sendTransaction") {
        chain.sends += 1;
        return HASH;
      }
      if (method === "eth_getTransactionReceipt") return chain.receipt;
      if (method === "eth_getTransactionByHash") return chain.replaced ? null : { nonce: "0x5" };
      if (method === "eth_getTransactionCount") return chain.replaced ? "0x6" : "0x5";
      return null;
    },
  };
  return { chain, wallet };
}

function Page({ wallet, account = ADDRESS, lobby = 10n * TEL }: { wallet: Eip1193Provider; account?: string; lobby?: bigint }) {
  const txs = useTxList(wallet, account, () => undefined, undefined, CONFIG.chainId, undefined, null, true);
  const session = {
    account, decision: "ready", networkName: "Telcoin Adiri Testnet", wallet: 1_000n * TEL, lobby, refresh: async () => undefined,
    chain: { provider: wallet, reader: wallet, config: CONFIG, owner: account },
  } as unknown as WalletSession;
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
const button = (id: string): HTMLButtonElement => screen.getByTestId(id) as HTMLButtonElement;
const type = (value: string): boolean => fireEvent.change(screen.getByTestId("withdraw-amount"), { target: { value } });
const press = async (amount: string): Promise<void> => {
  type(amount);
  fireEvent.click(button("withdraw-button"));
  await wait(1000);
};
const pendingLine = (): string | null => screen.queryByTestId("withdraw-pending")?.textContent ?? null;
const stored = (over: object = {}): void =>
  localStorage.setItem(KEY, JSON.stringify([{ hash: HASH, label: "Withdraw", chainId: CONFIG.chainId, account: ADDRESS, sentAt: Date.now(), nonce: 5, amount: String(TEL), ...over }]));

/** The guard on 1 TEL: the line says it is pending, and another press sends nothing. */
async function expectLocked(chain: { sends: number }): Promise<void> {
  const before = chain.sends;
  await press("1");
  expect(pendingLine()).toContain("1.00 TEL");
  expect(button("withdraw-button").textContent).toBe("Waiting for the chain");
  expect(chain.sends).toBe(before);
}

async function expectFree(chain: { sends: number }): Promise<void> {
  const before = chain.sends;
  type("1");
  expect(pendingLine()).toBeNull();
  expect(button("withdraw-button").textContent).toBe("Withdraw");
  await press("1");
  expect(chain.sends).toBe(before + 1);
}

describe("a live withdrawal", () => {
  it("is not sent twice, keeps Add off for the prompt timeout only, and is free again on its receipt", async () => {
    const { chain, wallet } = fake();
    render(<Page wallet={wallet} />);
    await press("1");
    await expectLocked(chain);
    expect(button("withdraw-button").disabled).toBe(false);
    expect(button("add-tel-button").disabled).toBe(true);
    await wait(3 * MINUTE);
    expect(button("add-tel-button").disabled).toBe(false);
    await expectLocked(chain);
    chain.receipt = { status: "0x1" };
    await wait(5000);
    await expectFree(chain);
  });

  it("is free again once the chain shows it replaced, and the cashier says nothing about it", async () => {
    const { chain, wallet } = fake();
    render(<Page wallet={wallet} />);
    await press("1");
    chain.replaced = true;
    await wait(35_000);
    expect(screen.getByTestId("cashier").textContent).not.toContain("replaced");
    await expectFree(chain);
  });
});

describe("a withdrawal across a reload", () => {
  it("is not sent again until the receipt arrives", async () => {
    const { chain, wallet } = fake();
    const first = render(<Page wallet={wallet} />);
    await press("1");
    first.unmount();
    render(<Page wallet={{ request: wallet.request }} />);
    await wait(0);
    await expectLocked(chain);
    expect(button("add-tel-button").disabled).toBe(true);
    await wait(3 * MINUTE);
    expect(button("add-tel-button").disabled).toBe(false);
    await expectLocked(chain);
    // The same amount only, as before a reload.
    type("2");
    expect(button("withdraw-button").textContent).toBe("Withdraw");
    chain.receipt = { status: "0x1" };
    await wait(5000);
    await expectFree(chain);
  });

  it("is free again once the chain shows it replaced, told by the stored nonce", async () => {
    const { chain, wallet } = fake();
    stored();
    render(<Page wallet={wallet} />);
    await wait(0);
    await expectLocked(chain);
    // The node no longer knows the hash, so only the stored record can tell its nonce.
    chain.replaced = true;
    await wait(35_000);
    expect(screen.getByTestId("cashier").textContent).not.toContain("replaced");
    await expectFree(chain);
  });

  it.each(["sent here", "restored"])("does not lock again on the next reload once found replaced (%s)", async (from) => {
    const { chain, wallet } = fake();
    if (from === "restored") stored();
    const first = render(<Page wallet={wallet} />);
    await wait(0);
    if (from === "sent here") await press("1");
    chain.replaced = true;
    // Past the "still pending" report too, which must not store the record again.
    await wait(3 * MINUTE);
    first.unmount();
    render(<Page wallet={wallet} />);
    await wait(0);
    expect(button("add-tel-button").disabled).toBe(false);
    await expectFree(chain);
  });

  it("counts the 3 minutes from the reload when the clock was set back since it was sent", async () => {
    const { chain, wallet } = fake();
    stored({ sentAt: Date.now() + 10 * MINUTE });
    render(<Page wallet={wallet} />);
    await wait(0);
    expect(button("add-tel-button").disabled).toBe(true);
    await wait(3 * MINUTE);
    await expectLocked(chain);
    expect(button("add-tel-button").disabled).toBe(false);
  });

  it("is free again when the page stops watching it", async () => {
    const { chain, wallet } = fake();
    stored({ sentAt: Date.now() - 19 * MINUTE });
    render(<Page wallet={wallet} />);
    await wait(0);
    await expectLocked(chain);
    await wait(2 * MINUTE);
    await expectFree(chain);
  });

  it("locks nothing for a record stored without an amount", async () => {
    const { chain, wallet } = fake();
    stored({ amount: undefined });
    render(<Page wallet={wallet} />);
    await wait(0);
    expect(button("add-tel-button").disabled).toBe(false);
    await expectFree(chain);
  });

  it.each(["Withdraw from earlier vault", "Leave from my wallet", "Force exit"])("locks nothing for the record of %s", async (label) => {
    const { chain, wallet } = fake();
    stored({ label });
    render(<Page wallet={wallet} />);
    await wait(0);
    expect(button("add-tel-button").disabled).toBe(false);
    await expectFree(chain);
  });
});

describe("another account on the same page", () => {
  it("is not locked by the first one's restored withdrawal, and the first gets its lock back", async () => {
    const { chain, wallet } = fake();
    stored();
    const page = render(<Page wallet={wallet} />);
    await wait(0);
    await expectLocked(chain);
    page.rerender(<Page wallet={wallet} account={OTHER} />);
    type("1");
    expect(pendingLine()).toBeNull();
    expect(button("add-tel-button").disabled).toBe(false);
    page.rerender(<Page wallet={wallet} />);
    await expectLocked(chain);
  });

  it("is not locked by the first one's live withdrawal, and the first gets its lock back", async () => {
    const { chain, wallet } = fake();
    const page = render(<Page wallet={wallet} />);
    await press("1");
    // The other account's low balance says nothing about the first one's withdrawal.
    page.rerender(<Page wallet={wallet} account={OTHER} lobby={0n} />);
    type("1");
    expect(pendingLine()).toBeNull();
    expect(button("withdraw-button").textContent).toBe("Withdraw");
    expect(button("add-tel-button").disabled).toBe(false);
    page.rerender(<Page wallet={wallet} />);
    await expectLocked(chain);
  });
});
