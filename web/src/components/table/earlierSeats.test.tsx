import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { handLedgerAbi, Phase, playerVaultAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, getAddress, zeroAddress, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallData } from "../../lib/table/chain";
import type { TxRecord } from "../../lib/table/tx";
import { EarlierVaults } from "./EarlierVaults";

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

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

/** One earlier deployment: its vault's lobby balance and its ledger's two tables, the owner in seat 3 of `table` (0: nowhere). */
interface Deployment {
  ledger: Address;
  balance: bigint;
  table: number;
  stack: bigint;
  leaving: boolean;
  /** The hand open at the owner's table, when there is one. `age`: seconds since its last progress. */
  hand: { phase: number; age: number } | null;
  /** The ledger's reads fail. */
  broken: boolean;
}

const deployment = (ledger: Address, over: Partial<Deployment> = {}): Deployment => ({ ledger, balance: 0n, table: 2, stack: 4n * ONE, leaving: false, hand: null, broken: false, ...over });

function answer(d: Deployment, data: Hex): Hex {
  const abi = handLedgerAbi;
  const { functionName, args } = decodeFunctionData({ abi, data });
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

function setup(chains: Partial<Record<Address, Deployment>> = { [VAULT]: deployment(LEDGER) }, vaults: Address[] = VAULTS) {
  const all = Object.entries(chains) as [Address, Deployment][];
  const reader = {
    request: async ({ method, params }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
      if (method === "eth_getBlockByNumber") return { timestamp: `0x${NOW.toString(16)}` };
      const [{ to, data }] = params as [{ to: Address; data: Hex }];
      for (const [vault, d] of all) {
        if (to.toLowerCase() === vault.toLowerCase()) {
          const { functionName } = decodeFunctionData({ abi: playerVaultAbi, data });
          if (functionName === "lobbyBalance") return encodeFunctionResult({ abi: playerVaultAbi, functionName, result: d.balance });
          return encodeFunctionResult({ abi: playerVaultAbi, functionName: "tableVault", result: d.ledger });
        }
        if (to.toLowerCase() === d.ledger.toLowerCase()) {
          if (d.broken) throw new Error("node down");
          return answer(d, data);
        }
      }
      throw new Error(`No contract at ${to}`);
    },
  };
  let finish: (ok: boolean) => void = () => undefined;
  const run = vi.fn((_label: string, _call: CallData) => new Promise<boolean>((resolve) => (finish = resolve)));
  const at = (txs: TxRecord[]) => <EarlierVaults owner={OWNER} reader={reader} vaults={vaults} txs={{ txs, run, runOutcome: async () => "included" }} />;
  const { rerender } = render(at([]));
  return { run, show: (txs: TxRecord[]) => rerender(at(txs)), finish: (ok: boolean) => act(async () => finish(ok)) };
}

const leaveData = encodeFunctionData({ abi: handLedgerAbi, functionName: "requestLeaveDirect", args: [2] });
const gone = (testId: string): void => expect(screen.queryByTestId(testId)).toBeNull();

describe("a seat at a table of an earlier deployment", () => {
  it("shows the stack and leaves from the earlier ledger with the fixed gas limit", async () => {
    const t = setup();
    await found();
    const row = screen.getByTestId("earlier-seat-row-0");
    expect(row.textContent).toContain("Seat at table 2 of an earlier deployment");
    expect(screen.getByTestId("earlier-seat-stack-0").textContent).toBe("4.0000");
    gone("earlier-seat-hand-0");
    gone("earlier-vault-row-0");
    await press("earlier-seat-leave-0");
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.run.mock.calls[0]![1]).toEqual({ to: LEDGER, data: leaveData, gas: 150_000n });
  });

  it("sends once while pending, then the row goes and the vault row shows the stack", async () => {
    const d = deployment(LEDGER);
    const t = setup({ [VAULT]: d });
    await found();
    const button = (): HTMLButtonElement => screen.getByTestId("earlier-seat-leave-0") as HTMLButtonElement;
    fireEvent.click(button());
    fireEvent.click(button());
    await wait(0);
    expect(t.run).toHaveBeenCalledTimes(1);
    const call = t.run.mock.calls[0]![1];
    t.show([{ id: 1, label: t.run.mock.calls[0]![0], hash: `0x${"ab".repeat(32)}`, status: "sent", message: null, call }]);
    await wait(6 * 60_000);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe("Waiting for the chain");
    fireEvent.click(button());
    expect(t.run).toHaveBeenCalledTimes(1);
    Object.assign(d, { table: 0, balance: 4n * ONE });
    await t.finish(true);
    await wait(0);
    gone("earlier-seat-row-0");
    expect(screen.getByTestId("earlier-vault-balance-0").textContent).toBe("4.0000");
    expect(screen.getByTestId("earlier-vault-withdraw-0")).toBeTruthy();
  });

  it("with a hand open, says so and offers only the leave request before the contract's wait is over", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER, { hand: { phase: Phase.AwaitDeal, age: 5 } }) });
    await found();
    expect(screen.getByTestId("earlier-seat-hand-0").textContent).toContain("A hand is open at this table.");
    gone("earlier-seat-void-0");
    gone("earlier-seat-force-0");
    gone("earlier-seat-timeout-0");
    await press("earlier-seat-leave-0");
    expect(t.run.mock.calls[0]![1].data).toBe(leaveData);
  });

  it("offers no second leave request once the chain holds one", async () => {
    setup({ [VAULT]: deployment(LEDGER, { leaving: true, hand: { phase: Phase.AwaitDeal, age: 5 } }) });
    await found();
    expect(screen.getByTestId("earlier-seat-hand-0").textContent).toContain("You asked to leave.");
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
    expect(screen.getByTestId("earlier-seat-result-0").textContent).toContain("Nothing was sent.");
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

  it("shows a seat for each earlier vault that has one", async () => {
    const t = setup({ [VAULT]: deployment(LEDGER), [VAULT_2]: deployment(LEDGER_2, { table: 1 }) }, BOTH);
    await found();
    expect(screen.getByTestId("earlier-seat-row-0").textContent).toContain("table 2");
    expect(screen.getByTestId("earlier-seat-row-1").textContent).toContain("table 1");
    await press("earlier-seat-leave-1");
    expect(t.run.mock.calls[0]![1].to).toBe(LEDGER_2);
  });
});
