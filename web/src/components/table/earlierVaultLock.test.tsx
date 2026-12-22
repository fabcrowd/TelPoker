import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { playerVaultAbi } from "@telcoinpoker/shared";
import { encodeFunctionResult, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TxRecord } from "../../lib/table/tx";
import { EarlierVaults } from "./EarlierVaults";

const OWNER: Address = "0x00000000000000000000000000000000000000d4";
const VAULT: Address = "0x00000000000000000000000000000000000000e5";
const VAULTS = [VAULT];
const FIVE = 5n * 10n ** 18n;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (): HTMLButtonElement => screen.getByTestId("earlier-vault-withdraw-0") as HTMLButtonElement;

function setup() {
  const chain = { balance: FIVE };
  const reader = { request: async () => encodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", result: chain.balance }) };
  let finish: (ok: boolean) => void = () => undefined;
  const run = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const at = (txs: TxRecord[]) => <EarlierVaults owner={OWNER} reader={reader} vaults={VAULTS} txs={{ txs, run, runOutcome: async () => "included" }} />;
  const { rerender } = render(at([]));
  return { chain, run, show: (txs: TxRecord[]) => rerender(at(txs)), finish: (ok: boolean) => act(async () => finish(ok)) };
}
const sent: TxRecord = { id: 1, label: "Withdraw from earlier vault", hash: `0x${"ab".repeat(32)}`, status: "sent", message: null };

describe("a withdrawal from an earlier vault", () => {
  it("is sent once on a double click, says it is pending, and the row goes once the chain shows zero", async () => {
    const t = setup();
    await wait(0);
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    fireEvent.click(button());
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("earlier-vault-pending-0").textContent).toContain("5.00 TEL");
    t.show([sent]);
    await wait(6 * 60_000);
    fireEvent.click(button());
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(button().textContent).toBe("Waiting for the chain");
    t.chain.balance = 0n;
    await t.finish(true);
    await wait(0);
    expect(screen.queryByTestId("earlier-vault-row-0")).toBeNull();
  });

  it("can be sent again after it ended without moving the balance", async () => {
    const t = setup();
    await wait(0);
    fireEvent.click(button());
    await t.finish(false);
    await wait(0);
    expect(screen.queryByTestId("earlier-vault-pending-0")).toBeNull();
    fireEvent.click(button());
    expect(t.run).toHaveBeenCalledTimes(2);
  });

  it("does not stay locked by a wallet prompt that never answers", async () => {
    const t = setup();
    await wait(0);
    fireEvent.click(button());
    await wait(4 * 60_000);
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    expect(t.run).toHaveBeenCalledTimes(2);
  });
});
