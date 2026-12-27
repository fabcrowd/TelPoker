import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { playerVaultAbi } from "@telcoinpoker/shared";
import { encodeFunctionResult } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallData } from "../../lib/table/chain";
import { shortAddress } from "../../lib/table/amounts";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TxOutcome, TxRecord } from "../../lib/table/tx";
import type { TxList } from "../../lib/table/useTxList";
import type { WalletSession } from "../../lib/table/useWalletSession";
import { Cashier } from "./Cashier";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TEL = 10n ** 18n;
const HOUR = 60 * 60 * 1000;
const PROMPT_TIMEOUT = 3 * 60 * 1000;
const HASH = `0x${"ab".repeat(32)}` as const;
const provider = { request: async () => "0x0" };
const CHAIN = { provider, reader: provider, config: CONFIG, owner: "0x00000000000000000000000000000000000000d4" };
const sessionWith =(lobby: bigint): WalletSession =>
  ({
    account: "0x00000000000000000000000000000000000000d4", decision: "ready", networkName: "Telcoin Adiri Testnet", wallet: 1_000n * TEL, lobby, refresh: async () => undefined,
    chain: CHAIN,
  }) as unknown as WalletSession;

const withdrawButton = (): HTMLButtonElement => screen.getByTestId("withdraw-button") as HTMLButtonElement;
const type = (id: string, value: string): boolean => fireEvent.change(screen.getByTestId(id), { target: { value } });
const pendingLine = (): string | null => screen.queryByTestId("withdraw-pending")?.textContent ?? null;

function setup() {
  let records: TxRecord[] = [];
  let lobby = 10n * TEL;
  const ends: ((outcome: TxOutcome) => void)[] = [];
  const send = (label: string, call: CallData): Promise<TxOutcome> => {
    records = [{ id: records.length + 1, label, hash: null, status: "sent", message: null, call }, ...records];
    return new Promise<TxOutcome>((resolve) => ends.push(resolve));
  };
  const runOutcome = vi.fn(send);
  const run = vi.fn(async (label: string, call: CallData): Promise<boolean> => (await send(label, call)) === "included");
  const view = () => <Cashier session={sessionWith(lobby)} txs={{ txs: records, run, runOutcome } satisfies TxList} config={CONFIG} atTable={null} />;
  const { rerender } = render(view());
  const refresh = (): void => rerender(view());
  return {
    run,
    runOutcome,
    refresh,
    withdraw: (amount: string): void => {
      type("withdraw-amount", amount);
      fireEvent.click(withdrawButton());
      refresh();
    },
    /** The wallet answered: the nth transaction (from 0, in sending order) has a hash. */
    mine: (nth: number): void => {
      records = records.map((r) => (r.id === nth + 1 ? { ...r, hash: HASH } : r));
      refresh();
    },
    end: (nth: number, outcome: TxOutcome): Promise<void> => act(async () => ends[nth]!(outcome)),
    later: (ms: number): void => {
      vi.advanceTimersByTime(ms);
      refresh();
    },
    setLobby: (wei: bigint): void => {
      lobby = wei;
      refresh();
    },
  };
}

describe("the way from the wallet to a seat", () => {
  const show = (over: Partial<WalletSession>, records: TxRecord[] = [], onPickSeat = vi.fn(), atTable: bigint | null = null) => {
    const txs = { txs: records, run: vi.fn(), runOutcome: vi.fn(() => new Promise<TxOutcome>(() => undefined)) } as unknown as TxList;
    render(<Cashier session={{ ...sessionWith(50n * TEL), ...over }} txs={txs} config={CONFIG} atTable={atTable} rules={tableState().rules} onPickSeat={onPickSeat} />);
    return { onPickSeat };
  };

  it("says why a deposit did not go through, beside the Add button", () => {
    show({ decision: "first-time", lobby: 0n }, [{ id: 1, label: "Add TEL and authorize session key", hash: null, status: "failed", message: "You declined." }]);
    expect(screen.getByTestId("add-tx-message").textContent).toContain("You declined.");
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
  });

  it("shows a refused network switch, which on a phone would be hidden behind the sheet", () => {
    show({ decision: "first-time", error: "You declined switching your wallet." });
    expect(screen.getByTestId("cashier-wallet-error").textContent).toContain("You declined");
  });

  it.each(["Withdraw", "Withdraw from earlier vault", "Leave from my wallet", "Force exit"])("does not show the message of %s there", (label) => {
    show({}, [{ id: 1, label, hash: null, status: "failed", message: "You declined." }]);
    expect(screen.queryByTestId("add-tx-message")).toBeNull();
  });

  it("forgets the last try's message when a new one starts, and asks for the wallet again", () => {
    show({}, [{ id: 1, label: "Add TEL", hash: HASH, status: "failed", message: "The chain rejected this transaction." }]);
    expect(screen.getByTestId("add-tx-message")).toBeTruthy();
    fireEvent.click(screen.getByTestId("add-tel-button"));
    expect(screen.queryByTestId("add-tx-message")).toBeNull();
    expect(screen.getByTestId("add-wallet-wait")).toBeTruthy();
  });

  it("drops the unconfirmed warning once the chain shows the key", () => {
    const sent: TxRecord = { id: 1, label: "Add TEL and authorize session key", hash: null, status: "sent", message: "The wallet did not confirm." };
    show({ decision: "first-time", lobby: 0n }, [sent]);
    expect(screen.getByTestId("add-tx-message")).toBeTruthy();
    cleanup();
    show({}, [sent]);
    expect(screen.queryByTestId("add-tx-message")).toBeNull();
  });

  it("confirms the amount once the chain has the deposit, and not when it failed", async () => {
    const t = setup();
    type("add-tel-amount", "3");
    fireEvent.click(screen.getByTestId("add-tel-button"));
    t.refresh();
    expect(screen.queryByTestId("add-confirmed")).toBeNull();
    await t.end(0, "included");
    expect(screen.getByTestId("add-confirmed").textContent).toMatch(/^3(.00)? TEL added to your lobby balance/);
    fireEvent.click(screen.getByTestId("add-tel-button"));
    t.refresh();
    expect(screen.queryByTestId("add-confirmed")).toBeNull();
    await t.end(1, "failed");
    expect(screen.queryByTestId("add-confirmed")).toBeNull();
  });

  it("stops asking for the wallet once the deposit has a hash", () => {
    const t = setup();
    type("add-tel-amount", "3");
    fireEvent.click(screen.getByTestId("add-tel-button"));
    t.refresh();
    expect(screen.getByTestId("add-wallet-wait")).toBeTruthy();
    t.mine(0);
    expect(screen.queryByTestId("add-wallet-wait")).toBeNull();
  });

  it("points to the wallet app while it waits for the player to confirm", () => {
    show({ decision: "ready" });
    expect(screen.queryByTestId("add-wallet-wait")).toBeNull();
    fireEvent.click(screen.getByTestId("add-tel-button"));
    expect(screen.getByTestId("add-wallet-wait").textContent).toContain("Open your wallet app");
  });

  it("leads back to the seats once the balance covers a buy-in, and not for a seated player or a short balance", () => {
    const { onPickSeat } = show({});
    fireEvent.click(screen.getByTestId("pick-seat-button"));
    expect(onPickSeat).toHaveBeenCalledTimes(1);
    cleanup();
    show({}, [], vi.fn(), 5n);
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
    cleanup();
    show({ lobby: 0n });
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
  });
});

describe("the lock on adding TEL", () => {
  const addButton = (): HTMLButtonElement => screen.getByTestId("add-tel-button") as HTMLButtonElement;
  const press = (t: ReturnType<typeof setup>): void => {
    type("add-tel-amount", "3");
    fireEvent.click(addButton());
    t.refresh();
  };

  it("lasts as long as a deposit with a hash is pending", async () => {
    const t = setup();
    press(t);
    t.mine(0);
    t.later(HOUR);
    expect(addButton().disabled).toBe(true);
    expect(addButton().textContent).toBe("Waiting for the chain");
    fireEvent.click(addButton());
    expect(t.run).toHaveBeenCalledTimes(1);
  });

  it("opens after the prompt timeout while the deposit has no hash", () => {
    const t = setup();
    press(t);
    t.later(PROMPT_TIMEOUT);
    expect(addButton().disabled).toBe(false);
  });

  it("holds for a pending deposit this page did not send, restored after a reload, and opens once it settles", () => {
    const record: TxRecord = { id: 1, label: "Add TEL", hash: HASH, status: "sent", message: null };
    const view = (r: TxRecord) => <Cashier session={sessionWith(10n * TEL)} txs={{ txs: [r], run: vi.fn(), runOutcome: vi.fn() }} config={CONFIG} atTable={null} />;
    const { rerender } = render(view(record));
    expect(addButton().disabled).toBe(true);
    expect(addButton().textContent).toBe("Waiting for the chain");
    expect(withdrawButton().disabled).toBe(false);
    rerender(view({ ...record, status: "included" }));
    expect(addButton().disabled).toBe(false);
  });
});

describe("Withdraw in the cashier", () => {
  it("stays enabled and works while a deposit is pending", () => {
    const { run, runOutcome } = setup();
    type("add-tel-amount", "3");
    fireEvent.click(screen.getByTestId("add-tel-button"));
    expect((screen.getByTestId("add-tel-button") as HTMLButtonElement).disabled).toBe(true);
    expect(withdrawButton().disabled).toBe(false);
    type("withdraw-amount", "1");
    fireEvent.click(withdrawButton());
    expect(run.mock.calls.map((c) => c[0])).toEqual(["Add TEL"]);
    expect(runOutcome.mock.calls.map((c) => c[0])).toEqual(["Withdraw"]);
  });

  it("does not send the same withdrawal twice while it is pending, says so, and allows another amount", async () => {
    const t = setup();
    t.withdraw("1");
    fireEvent.click(withdrawButton());
    expect(t.runOutcome).toHaveBeenCalledTimes(1);
    expect(withdrawButton().disabled).toBe(false);
    expect(withdrawButton().textContent).toBe("Confirm in your wallet");
    expect(pendingLine()).toContain("1.00 TEL");
    type("withdraw-amount", "2");
    expect(withdrawButton().textContent).toBe("Withdraw");
    fireEvent.click(withdrawButton());
    expect(t.runOutcome).toHaveBeenCalledTimes(2);
    await t.end(0, "included");
    await t.end(1, "included");
    expect(pendingLine()).toBeNull();
    fireEvent.click(withdrawButton());
    expect(t.runOutcome).toHaveBeenCalledTimes(3);
  });
});

describe("the lock on a withdrawal the chain has not included yet", () => {
  it("lasts as long as there is no receipt, also after the page stopped watching while the chain cannot be read", async () => {
    const t = setup();
    t.withdraw("1");
    t.mine(0);
    t.later(HOUR);
    expect(withdrawButton().textContent).toBe("Waiting for the chain");
    await t.end(0, "unknown");
    t.later(HOUR);
    fireEvent.click(withdrawButton());
    expect(t.runOutcome).toHaveBeenCalledTimes(1);
    expect(withdrawButton().disabled).toBe(false);
    t.withdraw("2");
    expect(t.runOutcome).toHaveBeenCalledTimes(2);
  });

  /** The chain as the read client sees it: the owner's lobby balance, next nonce, and what it knows of the pending transaction. */
  function chainAnswers(chain: { lobby: bigint | null; nextNonce: number; txNonce: number | null; receipt: object | null }) {
    vi.spyOn(provider, "request").mockImplementation((async ({ method }: { method: string }) => {
      if (method === "eth_getTransactionCount") return `0x${chain.nextNonce.toString(16)}`;
      if (method === "eth_getTransactionByHash") return chain.txNonce === null ? null : { nonce: `0x${chain.txNonce.toString(16)}` };
      if (method === "eth_getTransactionReceipt") return chain.receipt;
      if (method === "eth_call" && chain.lobby !== null) return encodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", result: chain.lobby });
      throw new Error("unreadable");
    }) as never);
    return chain;
  }
  const polls = (n: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(n * 15_000)));

  it("ends after the page stopped watching, once a fresh read shows the lobby balance unchanged, and the amount can be sent again", async () => {
    const chain = chainAnswers({ lobby: null, nextNonce: 5, txNonce: null, receipt: null });
    const t = setup();
    t.withdraw("1");
    t.mine(0);
    await t.end(0, "unknown");
    await polls(2);
    expect(pendingLine()).not.toBeNull();
    chain.lobby = 10n * TEL;
    await polls(1);
    expect(pendingLine()).toBeNull();
    fireEvent.click(withdrawButton());
    expect(t.runOutcome).toHaveBeenCalledTimes(2);
  });

  it("ends soon after the player cancelled it in the wallet: another transaction took its nonce and it has no receipt", async () => {
    const chain = chainAnswers({ lobby: 10n * TEL, nextNonce: 5, txNonce: 5, receipt: null });
    const t = setup();
    t.withdraw("1");
    t.mine(0);
    await polls(4);
    expect(pendingLine()).not.toBeNull();
    Object.assign(chain, { nextNonce: 6, txNonce: null });
    await polls(2);
    expect(pendingLine()).toBeNull();
  });

  it("is not ended by the nonce when the withdrawal itself was mined, nor when its nonce was never seen", async () => {
    chainAnswers({ lobby: 10n * TEL, nextNonce: 6, txNonce: 5, receipt: { status: "0x1" } });
    const t = setup();
    t.withdraw("1");
    t.mine(0);
    await polls(4);
    expect(pendingLine()).not.toBeNull();
    chainAnswers({ lobby: 10n * TEL, nextNonce: 9, txNonce: null, receipt: null });
    t.withdraw("2");
    t.mine(1);
    await polls(4);
    expect(pendingLine()).toContain("2.00 TEL");
  });

  it("a wallet error with no hash keeps the lock for the prompt timeout: the withdrawal may have been broadcast", async () => {
    chainAnswers({ lobby: 10n * TEL, nextNonce: 5, txNonce: null, receipt: null });
    const t = setup();
    t.withdraw("1");
    await t.end(0, "unknown");
    await polls(4);
    t.refresh();
    expect(pendingLine()).not.toBeNull();
    t.later(PROMPT_TIMEOUT);
    expect(pendingLine()).toBeNull();
  });

  it("does not keep Add TEL off for longer than the prompt timeout", () => {
    const t = setup();
    t.withdraw("1");
    t.mine(0);
    expect((screen.getByTestId("add-tel-button") as HTMLButtonElement).disabled).toBe(true);
    t.later(PROMPT_TIMEOUT);
    expect((screen.getByTestId("add-tel-button") as HTMLButtonElement).disabled).toBe(false);
    expect(pendingLine()).not.toBeNull();
  });

  it.each(["included", "failed", "rejected"] as const)("ends when the transaction is %s", async (outcome) => {
    const t = setup();
    t.withdraw("1");
    await t.end(0, outcome);
    expect(pendingLine()).toBeNull();
  });

  it("ends when the lobby balance has dropped by the amount, and stays ended if the balance rises again", () => {
    const t = setup();
    t.withdraw("4");
    t.mine(0);
    t.setLobby(7n * TEL);
    expect(pendingLine()).not.toBeNull();
    t.setLobby(6n * TEL);
    expect(pendingLine()).toBeNull();
    t.setLobby(10n * TEL);
    expect(pendingLine()).toBeNull();
  });

  it("is not ended by the drop of an earlier withdrawal that was still pending", () => {
    const t = setup();
    t.withdraw("3");
    t.mine(0);
    t.withdraw("2");
    t.mine(1);
    t.setLobby(7n * TEL);
    expect(pendingLine()).toContain("2.00 TEL");
    expect(pendingLine()).not.toContain("3.00 TEL");
    t.setLobby(5n * TEL);
    expect(pendingLine()).toBeNull();
  });

  it("ends after three minutes only while the wallet prompt was never answered", () => {
    const t = setup();
    t.withdraw("1");
    t.later(PROMPT_TIMEOUT - 1000);
    expect(pendingLine()).not.toBeNull();
    t.later(1000);
    expect(pendingLine()).toBeNull();
    // The late answer: the transaction exists after all, so the lock is back.
    t.mine(0);
    expect(withdrawButton().textContent).toBe("Waiting for the chain");
  });
});

describe("the cashier's fold", () => {
  const show = (over: Partial<WalletSession> = {}, records: TxRecord[] = []) => {
    const txs = { txs: records, run: vi.fn(), runOutcome: vi.fn(() => new Promise<TxOutcome>(() => undefined)) } as unknown as TxList;
    render(<Cashier session={{ ...sessionWith(50n * TEL), ...over }} txs={txs} config={CONFIG} atTable={3n * TEL} rules={{ ...tableState().rules, handFee: TEL.toString() }} />);
  };
  const fold = (): HTMLDetailsElement => screen.getByTestId("cashier").querySelector("details")!;
  const folded = (id: string): boolean => screen.getByTestId(id).closest("details") !== null;

  it("is the one fold, closed, after the controls, with a link to the about page at its end", () => {
    show();
    expect(screen.getByTestId("cashier").querySelectorAll("details")).toHaveLength(1);
    expect(fold().open).toBe(false);
    expect(fold().querySelector("summary")?.textContent).toBe("How the cashier works");
    for (const id of ["add-tel-button", "withdraw-button"]) expect(screen.getByTestId(id).compareDocumentPosition(fold()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const link = screen.getByRole("link", { name: "How it works", hidden: true });
    expect(link.getAttribute("href")).toBe("/about");
    expect(fold().lastElementChild?.lastElementChild?.contains(link)).toBe(true);
  });

  // A seated player who is away from the table page for 60 seconds loses the seat.
  it("opens that link in a new tab, so the table page stays", () => {
    show();
    const link = screen.getByRole("link", { name: "How it works", hidden: true });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("holds the explanations, and not the sentence that only repeats the about page", () => {
    show();
    const inside = fold().textContent ?? "";
    for (const text of [
      "In your own wallet, 0x0000…00d4. Only you move it.",
      "You can withdraw it any time.",
      "Your stack in the table contract. It returns to your lobby balance when you leave.",
      "Withdrawals go only to the wallet that owns this balance. Nothing here can block one.",
      "Your session key lets you play without a wallet pop-up on every action.",
      "It is active.",
    ]) expect(inside.replace(/\s+/g, " ")).toContain(text.replace("0x0000…00d4", shortAddress("0x00000000000000000000000000000000000000d4")));
    expect(screen.getByTestId("cashier").textContent).not.toContain("Held by the vault contract");
    expect(folded("session-key-note")).toBe(true);
  });

  it("leaves balances, the fee, the range, the network, inputs and buttons outside it", () => {
    show({ decision: "first-time" });
    for (const id of ["wallet-balance", "lobby-balance", "at-table-balance", "hand-fee-drawer", "buy-in-range", "add-tel-amount", "add-tel-button", "withdraw-amount", "withdraw-button", "renew-session-key"]) {
      if (screen.queryByTestId(id) !== null) expect(folded(id), id).toBe(false);
    }
    expect(screen.getByTestId("hand-fee-drawer")).toBeTruthy();
    expect(screen.getByTestId("buy-in-range")).toBeTruthy();
    expect(screen.getByText(/This room uses TEL on/).closest("details")).toBeNull();
    expect(screen.getByText(/The first deposit also registers your session key/).closest("details")).toBeNull();
  });

  it("leaves every warning and error of an action outside it", () => {
    show({ error: "You declined switching your wallet." }, [{ id: 1, label: "Add TEL", hash: HASH, status: "failed", message: "The chain rejected this transaction." }]);
    fireEvent.change(screen.getByTestId("add-tel-amount"), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("add-tel-button"));
    fireEvent.change(screen.getByTestId("withdraw-amount"), { target: { value: "1" } });
    fireEvent.click(screen.getByTestId("withdraw-button"));
    for (const id of ["cashier-wallet-error", "withdraw-pending"]) expect(folded(id), id).toBe(false);
    fireEvent.change(screen.getByTestId("withdraw-amount"), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("withdraw-button"));
    expect(folded("cashier-error")).toBe(false);
  });

  it("leaves what is missing for this table outside it", () => {
    render(<Cashier session={{ ...sessionWith(0n), wallet: 0n }} txs={{ txs: [], run: vi.fn(), runOutcome: vi.fn() } as unknown as TxList} config={CONFIG} atTable={null} rules={tableState().rules} />);
    expect(folded("cashier-missing")).toBe(false);
    expect(screen.getByRole("link", { name: "See the other tables" }).getAttribute("href")).toBe("/#tables");
  });
});
