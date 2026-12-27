import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { handLedgerAbi, Phase, playerVaultAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, getAddress, zeroAddress, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortAddress } from "../../lib/table/amounts";
import type { CallData } from "../../lib/table/chain";
import { rememberPending } from "../../lib/table/pendingStore";
import type { TxOutcome, TxRecord } from "../../lib/table/tx";
import { useTxList } from "../../lib/table/useTxList";
import { EarlierVaults } from "./EarlierVaults";

const lobby = vi.hoisted(() => ({ tables: [] as { id: number; number?: number }[] }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: async () => lobby.tables }));
afterEach(() => void (lobby.tables = []));

const OWNER: Address = "0x00000000000000000000000000000000000000d4";
const VAULT: Address = "0x00000000000000000000000000000000000000e5";
// Checksummed, as a decoded address comes back.
const LEDGER: Address = getAddress("0x00000000000000000000000000000000000000f6");
const VAULT_2: Address = "0x00000000000000000000000000000000000000a7";
const LEDGER_2: Address = getAddress("0x00000000000000000000000000000000000000b8");
const ONE = 10n ** 18n;
const NOW = 1_800_000_000;
const VAULTS = [VAULT];
const BOTH = [VAULT, VAULT_2];
const HAND = 9n;
const CHAIN_ID = 2017;
const HASH: Hex = `0x${"ab".repeat(32)}`;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The seats are found first; each row that then mounts makes its own reading of the hand. */
const found = async (): Promise<void> => {
  await wait(0);
  await wait(1);
};
const press = async (testId: string): Promise<void> => {
  fireEvent.click(screen.getByTestId(testId));
  await wait(0);
};
/** Two presses before the page can draw the button disabled. */
const pressTwice = async (testId: string): Promise<void> => {
  const button = screen.getByTestId(testId);
  act(() => {
    button.click();
    button.click();
  });
  await wait(0);
};

/** One earlier deployment: its vault's lobby balance and its ledger's two tables, the owner in seat 3 of `table` (0: nowhere). */
interface Deployment {
  ledger: Address;
  balance: bigint;
  table: number;
  stack: bigint;
  leaving: boolean;
  /** The hand open at the owner's table, when there is one. `age`: seconds since its last progress. */
  hand: { phase: number; age: number } | null;
  /** All of the ledger's reads fail. */
  broken: boolean;
  /** Names of ledger reads that fail. */
  fails: string[];
}

const deployment = (ledger: Address, over: Partial<Deployment> = {}): Deployment => ({ ledger, balance: 0n, table: 2, stack: 4n * ONE, leaving: false, hand: null, broken: false, fails: [], ...over });

function answer(d: Deployment, data: Hex): Hex {
  const abi = handLedgerAbi;
  const { functionName, args } = decodeFunctionData({ abi, data });
  if (d.broken || d.fails.includes(functionName)) throw new Error("node down");
  const table = Number(args?.[0] ?? 0);
  const mine = table === d.table;
  switch (functionName) {
    case "tableCount":
      return encodeFunctionResult({ abi, functionName, result: 2 });
    case "seatOfOwner":
      return encodeFunctionResult({ abi, functionName, result: [mine, mine ? 3 : 0] });
    case "seatOf":
      return encodeFunctionResult({ abi, functionName, result: [OWNER, d.stack, d.leaving] });
    case "openHandOf":
      return encodeFunctionResult({ abi, functionName, result: mine && d.hand ? HAND : 0n });
    case "tableConfig":
      return encodeFunctionResult({
        abi,
        functionName,
        result: { smallBlind: 1n, bigBlind: 2n, minBuyIn: 10n, maxBuyIn: 100n, maxSeats: 6, rakeBps: 0, rakeCap: 0n, actTimeout: 30, seedTimeout: 60, settleTimeout: 120, relayer: zeroAddress, handFee: 0n },
      });
    case "handView":
      return encodeFunctionResult({ abi, functionName, result: [d.hand!.phase, d.table, 0, 0n, 4, [], [], 0, 0] });
    case "handMeta":
      return encodeFunctionResult({ abi, functionName, result: [`0x${"00".repeat(32)}`, BigInt(NOW - d.hand!.age), 0, 0, 0, 0n, 0, [1], [zeroAddress], [0n]] });
    default:
      throw new Error(`Unexpected ledger read ${functionName}`);
  }
}

/** The reader, which also serves as the wallet where the real transaction list is used. */
function fakeChain(chains: Partial<Record<Address, Deployment>>) {
  const all = Object.entries(chains) as [Address, Deployment][];
  const clock = { now: NOW };
  const sends: unknown[] = [];
  /** The account's mined transaction count: past the sent one's nonce (1), and with no receipt, it was replaced. */
  const wallet = { mined: 1 };
  /** From when this is set, no contract read ever answers. */
  const node = { hung: false };
  const reader = {
    request: async ({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
      if (method === "eth_call" && node.hung) return new Promise(() => undefined);
      if (method === "eth_getBlockByNumber") return { timestamp: `0x${clock.now.toString(16)}` };
      if (method === "eth_chainId") return `0x${CHAIN_ID.toString(16)}`;
      if (method === "eth_getCode") return "0x60";
      if (method === "eth_estimateGas") return "0x10000";
      if (method === "eth_sendTransaction") {
        sends.push(params);
        return HASH;
      }
      if (method === "eth_getTransactionByHash") return { nonce: "0x1" };
      if (method === "eth_getTransactionCount") return `0x${wallet.mined.toString(16)}`;
      if (method === "eth_getTransactionReceipt") return null;
      const [{ to, data }] = params as [{ to: Address; data: Hex }];
      for (const [vault, d] of all) {
        if (to.toLowerCase() === vault.toLowerCase()) {
          const { functionName } = decodeFunctionData({ abi: playerVaultAbi, data });
          if (functionName === "lobbyBalance") return encodeFunctionResult({ abi: playerVaultAbi, functionName, result: d.balance });
          return encodeFunctionResult({ abi: playerVaultAbi, functionName: "tableVault", result: d.ledger });
        }
        if (to.toLowerCase() === d.ledger.toLowerCase()) return answer(d, data);
      }
      throw new Error(`No contract at ${to}`);
    },
  };
  return { reader, clock, sends, wallet, node };
}

function setup(chains: Partial<Record<Address, Deployment>> = { [VAULT]: deployment(LEDGER) }, vaults: Address[] = VAULTS, listed: TxRecord[] = []) {
  const chain = fakeChain(chains);
  let finish: (outcome: TxOutcome) => void = () => undefined;
  const run = vi.fn((_label: string, _call: CallData) => new Promise<TxOutcome>((resolve) => (finish = resolve)));
  const at = (txs: TxRecord[], owner: Address = OWNER) => (
    <EarlierVaults owner={owner} reader={chain.reader} vaults={vaults} txs={{ txs, run: async (label, call) => (await run(label, call)) === "included", runOutcome: run }} />
  );
  const { rerender } = render(at(listed));
  return { ...chain, run, show: (txs: TxRecord[], owner?: Address) => rerender(at(txs, owner)), finish: (outcome: TxOutcome = "included") => act(async () => finish(outcome)) };
}

/** The panel with the page's own transaction list, so that sending and watching are the real ones. */
function Live({ reader, remember }: { reader: ReturnType<typeof fakeChain>["reader"]; remember: boolean }) {
  const txs = useTxList(reader, OWNER, () => undefined, undefined, CHAIN_ID, undefined, reader, remember);
  return <EarlierVaults owner={OWNER} reader={reader} vaults={VAULTS} txs={txs} />;
}

const leaveData = encodeFunctionData({ abi: handLedgerAbi, functionName: "requestLeaveDirect", args: [2] });
const gone = (testId: string): void => expect(screen.queryByTestId(testId)).toBeNull();
const button = (testId: string): HTMLButtonElement => screen.getByTestId(testId) as HTMLButtonElement;
const text = (testId: string): string => screen.getByTestId(testId).textContent ?? "";

describe("a seat at a table of an earlier deployment", () => {
  it("shows the stack and leaves from the earlier ledger with the fixed gas limit", async () => {
    const t = setup();
    await found();
    expect(text("earlier-seat-row-0")).toContain("Seat at table 2 of an earlier deployment");
    expect(text("earlier-seat-stack-0")).toBe("4.0000");
    gone("earlier-seat-hand-0");
    gone("earlier-vault-row-0");
    await press("earlier-seat-leave-0");
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.run.mock.calls[0]![1]).toEqual({ to: LEDGER, data: leaveData, gas: 150_000n });
  });

  it("names a replacement table by its number, in the row and the transaction", async () => {
    lobby.tables = [{ id: 2, number: 7 }];
    const t = setup();
    await found();
    expect(text("earlier-seat-row-0")).toContain("Seat at table 7 of an earlier deployment");
    await press("earlier-seat-leave-0");
    expect(t.run.mock.calls[0]![0]).toContain(": table 7, vault ");
    expect(t.run.mock.calls[0]![1]).toEqual({ to: LEDGER, data: leaveData, gas: 150_000n });
  });

  it("sends once while pending, then the row goes and the vault row shows the stack", async () => {
    const d = deployment(LEDGER);
    const t = setup({ [VAULT]: d });
    await found();
    await pressTwice("earlier-seat-leave-0");
    expect(t.run).toHaveBeenCalledTimes(1);
    const call = t.run.mock.calls[0]![1];
    t.show([{ id: 1, label: t.run.mock.calls[0]![0], hash: HASH, status: "sent", message: null, call }]);
    await wait(6 * 60_000);
    expect(button("earlier-seat-leave-0").disabled).toBe(true);
    expect(text("earlier-seat-leave-0")).toBe("Waiting for the chain");
    await press("earlier-seat-leave-0");
    expect(t.run).toHaveBeenCalledTimes(1);
    Object.assign(d, { table: 0, balance: 4n * ONE });
    await t.finish();
    await wait(0);
    gone("earlier-seat-row-0");
    expect(text("earlier-vault-balance-0")).toBe("4.0000");
    expect(screen.getByTestId("earlier-vault-withdraw-0")).toBeTruthy();
  });

  it.each([
    ["rejected", "You declined the request in your wallet. Nothing was signed."],
    ["failed", "That did not go through. Try again."],
  ] as const)("unlocks the row and says so after a %s transaction", async (outcome, message) => {
    const t = setup();
    await found();
    await press("earlier-seat-leave-0");
    await t.finish(outcome);
    await wait(0);
    expect(text("earlier-seat-result-0")).toBe(message);
    expect(button("earlier-seat-leave-0").disabled).toBe(false);
    gone("earlier-seat-pending-0");
  });

  it("with a hand open, offers only the leave request until the contract's wait is over", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.AwaitDeal, age: 5 } }) });
    await found();
    expect(text("earlier-seat-hand-0")).toContain("A hand is open at this table.");
    expect(text("earlier-seat-hand-0")).toContain("a button to end it shows here once the contract's wait is over");
    gone("earlier-seat-void-0");
    gone("earlier-seat-force-0");
    gone("earlier-seat-timeout-0");
    await press("earlier-seat-leave-0");
    expect(t.run.mock.calls[0]![1].data).toBe(leaveData);
    t.clock.now += 200;
    await wait(4_000);
    expect(screen.getByTestId("earlier-seat-void-0")).toBeTruthy();
  });

  it("offers no second leave request once the chain holds one", async () => {
    setup({ [VAULT]: deployment(LEDGER, { leaving: true, hand: { phase: Phase.AwaitDeal, age: 5 } }) });
    await found();
    expect(text("earlier-seat-hand-0")).toContain("You asked to leave.");
    gone("earlier-seat-leave-0");
    gone("earlier-seat-force-0");
  });

  it("offers void and force exit for a stalled hand, on the earlier ledger", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { leaving: true, hand: { phase: Phase.AwaitDeal, age: 600 } }) });
    await found();
    expect(screen.getByTestId("earlier-seat-force-0")).toBeTruthy();
    gone("earlier-seat-timeout-0");
    await press("earlier-seat-void-0");
    expect(t.run.mock.calls[0]![1]).toEqual({ to: LEDGER, data: encodeFunctionData({ abi: handLedgerAbi, functionName: "voidHand", args: [HAND] }), gas: 800_000n });
  });

  it("offers no force exit before the leave request", async () => {
    setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.AwaitSettle, age: 600 } }) });
    await found();
    expect(screen.getByTestId("earlier-seat-void-0")).toBeTruthy();
    gone("earlier-seat-force-0");
  });

  it("offers only the turn timeout while players are betting and the clock has run out", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.Betting, age: 600 } }) });
    await found();
    gone("earlier-seat-void-0");
    gone("earlier-seat-force-0");
    await press("earlier-seat-timeout-0");
    expect(t.run.mock.calls[0]![1]).toEqual({ to: LEDGER, data: encodeFunctionData({ abi: handLedgerAbi, functionName: "timeout", args: [HAND] }), gas: 500_000n });
  });

  it("sends nothing when the hand moved on before the press", async () => {
    const d = deployment(LEDGER, { hand: { phase: Phase.AwaitDeal, age: 600 } });
    const t = setup({ [VAULT]: d });
    await found();
    d.hand = { phase: Phase.Betting, age: 0 };
    await press("earlier-seat-void-0");
    expect(t.run).not.toHaveBeenCalled();
    expect(text("earlier-seat-result-0")).toContain("Nothing was sent.");
  });

  it("says it cannot read the table's waits, instead of promising a button, when the table's config cannot be read", async () => {
    setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.AwaitDeal, age: 600 }, fails: ["tableConfig"] }) });
    await found();
    expect(text("earlier-seat-hand-0")).toContain("The page cannot read this table's waits");
    expect(text("earlier-seat-hand-0")).not.toContain("once the contract's wait is over");
    expect(screen.getByTestId("earlier-seat-leave-0")).toBeTruthy();
  });

  it("draws nothing for an owner with no seat there", async () => {
    setup({ [VAULT]: deployment(LEDGER, { table: 0 }) });
    await found();
    gone("earlier-seats");
    gone("earlier-vaults");
  });

  it("keeps the balance row and its Withdraw when the ledger cannot be read", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { balance: ONE, broken: true }) });
    await found();
    gone("earlier-seats");
    await press("earlier-vault-withdraw-0");
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.run.mock.calls[0]![1].to).toBe(VAULT);
  });

  it.each(["tableCount", "seatOfOwner", "seatOf"])("keeps a shown row, and Leave still sends, when %s can no longer be read", async (read) => {
    const d = deployment(LEDGER);
    const t = setup({ [VAULT]: d });
    await found();
    d.fails = [read];
    await wait(10_000);
    expect(text("earlier-seat-stack-0")).toBe("4.0000");
    await press("earlier-seat-leave-0");
    expect(t.run.mock.calls[0]![1].data).toBe(leaveData);
  });

  it("shows a seat whose open hand cannot be read, with Leave and no timed exit", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.AwaitDeal, age: 600 }, fails: ["openHandOf"] }) });
    await found();
    await wait(10_000);
    expect(text("earlier-seat-hand-0")).toContain("The page cannot read whether a hand is open at this table.");
    gone("earlier-seat-void-0");
    gone("earlier-seat-timeout-0");
    await press("earlier-seat-leave-0");
    expect(t.run.mock.calls[0]![1].data).toBe(leaveData);
  });

  it("keeps a row's message through a failed read, and removes the row once a read says the seat is gone", async () => {
    const d = deployment(LEDGER);
    const t = setup({ [VAULT]: d });
    await found();
    await press("earlier-seat-leave-0");
    await t.finish("rejected");
    d.broken = true;
    await wait(10_000);
    expect(text("earlier-seat-result-0")).toContain("Nothing was signed.");
    Object.assign(d, { broken: false, table: 0 });
    await wait(10_000);
    gone("earlier-seat-row-0");
  });

  it("is locked by the pending record of a leave restored after a reload, and only by its own seat's", async () => {
    const record = (table: number): TxRecord => ({ id: 1, label: `Leave seat at earlier table: table ${table}, vault ${shortAddress(VAULT)}`, hash: HASH, status: "sent", message: null });
    const t = setup(undefined, undefined, [record(1)]);
    await found();
    expect(button("earlier-seat-leave-0").disabled).toBe(false);
    t.show([record(2)]);
    expect(button("earlier-seat-leave-0").disabled).toBe(true);
    expect(text("earlier-seat-leave-0")).toBe("Waiting for the chain");
    t.show([{ ...record(2), unwatched: true }]);
    expect(button("earlier-seat-leave-0").disabled).toBe(false);
  });

  it("stays locked by its pending leave after the wallet switched to another account and back", async () => {
    const t = setup();
    await found();
    await press("earlier-seat-leave-0");
    const [label, call] = t.run.mock.calls[0]!;
    const record: TxRecord = { id: 1, label, hash: HASH, status: "sent", message: null, call };
    t.show([record]);
    // The list is per account: the other account's holds no record.
    t.show([], "0x00000000000000000000000000000000000000c9");
    await found();
    t.show([record]);
    await found();
    expect(button("earlier-seat-leave-0").disabled).toBe(true);
    expect(text("earlier-seat-leave-0")).toBe("Waiting for the chain");
  });

  it.each(["rejected", "failed"] as const)("unlocks at once after a %s transaction, even when the chain then never answers", async (outcome) => {
    const t = setup();
    await found();
    await press("earlier-seat-leave-0");
    t.node.hung = true;
    await t.finish(outcome);
    await wait(0);
    expect(screen.getByTestId("earlier-seat-result-0")).toBeTruthy();
    expect(button("earlier-seat-leave-0").disabled).toBe(false);
  });

  it("says a row kept through a failed read is not updated, until a read works again", async () => {
    const d = deployment(LEDGER);
    setup({ [VAULT]: d });
    await found();
    gone("earlier-seat-stale-0");
    d.broken = true;
    await wait(10_000);
    expect(text("earlier-seat-stale-0")).toBe("Not updated: the last read failed.");
    d.broken = false;
    await wait(10_000);
    gone("earlier-seat-stale-0");
  });

  it("locks an earlier vault's Withdraw for a pending withdrawal that this panel did not send", async () => {
    const record: TxRecord = { id: 1, label: "Withdraw from earlier vault", hash: HASH, status: "sent", message: null };
    const t = setup({ [VAULT]: deployment(LEDGER, { table: 0, balance: ONE }) }, VAULTS, [record]);
    await found();
    expect(button("earlier-vault-withdraw-0").disabled).toBe(true);
    expect(text("earlier-vault-pending-0")).toContain("A withdrawal from an earlier vault is pending.");
    t.show([{ ...record, unwatched: true }]);
    expect(button("earlier-vault-withdraw-0").disabled).toBe(false);
  });

  it("shows a seat for each earlier vault that has one", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER), [VAULT_2]: deployment(LEDGER_2, { table: 1 }) }, BOTH);
    await found();
    expect(text("earlier-seat-row-0")).toContain("table 2");
    expect(text("earlier-seat-row-1")).toContain("table 1");
    await press("earlier-seat-leave-1");
    expect(t.run.mock.calls[0]![1].to).toBe(LEDGER_2);
  });
});

describe("a transaction of an earlier deployment that the wallet cancels or replaces", () => {
  it.each([
    ["leave", "earlier-seat-leave-0", {}],
    ["withdrawal from the earlier vault", "earlier-vault-withdraw-0", { table: 0, balance: ONE }],
  ])("unlocks a replaced %s, which can then be sent again", async (_name, testId, over) => {
    const chain = fakeChain({ [VAULT]: deployment(LEDGER, over) });
    render(<Live reader={chain.reader} remember={false} />);
    await found();
    await press(testId);
    expect(chain.sends).toHaveLength(1);
    expect(button(testId).disabled).toBe(true);
    chain.wallet.mined = 2;
    await wait(40_000);
    expect(button(testId).disabled).toBe(false);
    await press(testId);
    expect(chain.sends).toHaveLength(2);
  });

  it("unlocks a leave restored after a reload once it is found replaced", async () => {
    const chain = fakeChain({ [VAULT]: deployment(LEDGER) });
    rememberPending({ hash: HASH, label: `Leave seat at earlier table: table 2, vault ${shortAddress(VAULT)}`, chainId: CHAIN_ID, account: OWNER, sentAt: Date.now() });
    render(<Live reader={chain.reader} remember />);
    await found();
    expect(button("earlier-seat-leave-0").disabled).toBe(true);
    chain.wallet.mined = 2;
    await wait(40_000);
    expect(button("earlier-seat-leave-0").disabled).toBe(false);
  });
});
