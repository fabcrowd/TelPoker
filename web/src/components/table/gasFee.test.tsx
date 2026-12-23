import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { playerVaultAbi } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import type { Eip1193Provider } from "../../lib/wallet";
import { ActionArea } from "./ActionArea";
import { EarlierVaults } from "./EarlierVaults";
import { Exits } from "./Exits";
import { ResultPanel } from "./ResultPanel";
import { SitPanel } from "./SitPanel";
import { TopBar } from "./TopBar";

afterEach(cleanup);

const FEE = "10000000000000";
const feeRules = { ...tableState().rules, handFee: FEE };

describe("hand fee on the page", () => {
  it("shows the fee in the top bar's table row, in the sit dialog with the plain sentence, and hides both when the fee is 0 or absent", () => {
    const withFee = { ...tableState(), rules: feeRules };
    const { unmount } = render(<TopBar tableId={1} state={withFee} lobby={null} seated={false} drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} />);
    expect(screen.getByTestId("hand-fee").textContent).toBe("Hand fee 0.00001 TEL per hand");
    unmount();
    const sit = render(<SitPanel seat={0} rules={feeRules} lobby={null} onConfirm={() => {}} onCancel={() => {}} onOpenCashier={() => {}} />);
    expect(screen.getByTestId("sit-hand-fee").textContent).toContain("Hand fee 0.00001 TEL per hand");
    expect(screen.getByTestId("sit-hand-fee").textContent).toContain("Each hand you are dealt into costs this fee. It repays the gas the table pays to put your hand on chain. A voided hand refunds it.");
    sit.unmount();
    for (const none of [{ ...tableState().rules }, { ...tableState().rules, handFee: "0" }]) {
      const bar = render(<TopBar tableId={1} state={{ ...tableState(), rules: none }} lobby={null} seated={false} drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} />);
      expect(screen.queryByTestId("hand-fee")).toBeNull();
      bar.unmount();
      const panel = render(<SitPanel seat={0} rules={none} lobby={null} onConfirm={() => {}} onCancel={() => {}} onOpenCashier={() => {}} />);
      expect(screen.queryByTestId("sit-hand-fee")).toBeNull();
      panel.unmount();
    }
  });

  it("renders a tiny fee exactly in the top bar", () => {
    render(<TopBar tableId={1} state={{ ...tableState(), rules: { ...tableState().rules, handFee: "1" } }} lobby={null} seated={false} drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} />);
    expect(screen.getByTestId("hand-fee").textContent).toBe("Hand fee 0.000000000000000001 TEL per hand");
  });

  it("the receipt shows the fee per seat and the total when the result carries them, and not otherwise", () => {
    const result: HandResultView = {
      handId: "4", voided: false, board: [], rake: "0", uncalled: "0", handFeeTotal: "20000000000000",
      seats: [
        { seat: 0, bot: false, username: "alice", folded: false, hole: null, committed: "1", payout: "2", handFee: FEE },
        { seat: 1, bot: false, username: "bob", folded: true, hole: null, committed: "1", payout: "0", handFee: FEE },
      ],
    };
    const { unmount } = render(<ResultPanel result={result} onVerify={null} />);
    expect(screen.getByTestId("result-fee-0").textContent).toBe("0.00001");
    expect(screen.getByTestId("result-fee-1").textContent).toBe("0.00001");
    expect(screen.getByTestId("result-fee-total").textContent).toBe("0.00002");
    expect(screen.getByTestId("result-payout-0").textContent).toBe("0.000000000000000002");
    unmount();
    render(<ResultPanel result={{ ...result, handFeeTotal: undefined, seats: result.seats.map(({ handFee: _fee, ...rest }) => rest) }} onVerify={null} />);
    expect(screen.queryByTestId("result-fee-total")).toBeNull();
    expect(screen.queryByTestId("result-fee-0")).toBeNull();
  });
});

describe("the status line", () => {
  const state = (stack: string): PublicTableState => ({ ...tableState(), rules: feeRules, seats: tableState().seats.map((s) => (s.seat === 0 ? { ...s, stack, inHand: false } : s)) });
  it("says the stack cannot cover the hand fee between hands, and not when the stack is enough", () => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    const { rerender } = render(<ActionArea state={state(FEE)} mySeat={0} nowMs={Date.now()} hint="" onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Your stack cannot cover the hand fee. Leave the table, then buy in again to be dealt in.");
    rerender(<ActionArea state={state("20000000000000")} mySeat={0} nowMs={Date.now()} hint="" onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Waiting for the next hand.");
    vi.unstubAllGlobals();
  });

  it("counts the turn clock down to deadlineMs, not to the chain time in deadlineAt", () => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    const now = 1_800_000_000_000;
    const legal = { fold: true, check: true, call: null, raiseMin: null, raiseMax: null };
    const live: PublicTableState = { ...tableState(), hand: { handId: "1", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: { seat: 1, seq: 1, legal, deadlineMs: now + 12_000, deadlineAt: (now + 90_000) / 1000 } } };
    render(<ActionArea state={live} mySeat={0} nowMs={now} hint="" onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toContain("12s left");
    vi.unstubAllGlobals();
  });
});

describe("the exits", () => {
  const noop = () => {};
  it("shows a countdown and holds the timed exits until they are due, and leaves the direct leave alone", () => {
    render(<Exits onLeaveDirect={noop} onVoid={noop} onForceExit={noop} status={{ state: "wait", seconds: 23 }} />);
    expect(screen.getByTestId("void-countdown").textContent).toBe("Available in 23s");
    expect(screen.getByTestId("force-exit-countdown").textContent).toBe("Available in 23s");
    expect((screen.getByTestId("void-hand") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("force-exit") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("leave-direct") as HTMLButtonElement).disabled).toBe(false);
  });

  it("enables the timed exits once due, and when the facts are unknown", () => {
    const { rerender } = render(<Exits onLeaveDirect={noop} onVoid={noop} onForceExit={noop} status={{ state: "due" }} />);
    expect((screen.getByTestId("void-hand") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId("void-countdown")).toBeNull();
    rerender(<Exits onLeaveDirect={noop} onVoid={noop} onForceExit={noop} status={{ state: "unknown" }} />);
    expect((screen.getByTestId("force-exit") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("earlier vaults", () => {
  const owner = privateKeyToAccount(generatePrivateKey()).address;
  const vaultA = privateKeyToAccount(generatePrivateKey()).address;
  const vaultB = privateKeyToAccount(generatePrivateKey()).address;

  function reader(balances: Record<string, bigint>): Eip1193Provider {
    return {
      async request({ method, params }) {
        if (method !== "eth_call") throw new Error(`unexpected ${method}`);
        const call = params?.[0] as { to: Address; data: `0x${string}` };
        const decoded = decodeFunctionData({ abi: playerVaultAbi, data: call.data });
        if (decoded.functionName !== "lobbyBalance") throw new Error("unexpected");
        return encodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", result: balances[call.to.toLowerCase()] ?? 0n });
      },
    };
  }

  it("hides a vault with no balance and shows one with a balance, with a withdraw that sends the full amount to that vault", async () => {
    const run = vi.fn(async () => true);
    render(<EarlierVaults owner={owner} reader={reader({ [vaultA.toLowerCase()]: 5n * 10n ** 18n })} vaults={[vaultA, vaultB]} txs={{ txs: [], run, runOutcome: async () => "included" }} />);
    await waitFor(() => expect(screen.queryByTestId("earlier-vault-row-0")).not.toBeNull());
    expect(screen.queryByTestId("earlier-vault-row-1")).toBeNull();
    expect(screen.getByTestId("earlier-vault-balance-0").textContent).toBe("5.0000");
    fireEvent.click(screen.getByTestId("earlier-vault-withdraw-0"));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const [label, call] = run.mock.calls[0] as unknown as [string, { to: Address; data: `0x${string}` }];
    expect(label).toContain("earlier vault");
    expect(call.to).toBe(vaultA);
    const decoded = decodeFunctionData({ abi: playerVaultAbi, data: call.data });
    expect(decoded.functionName).toBe("withdraw");
    expect(decoded.args).toEqual([5n * 10n ** 18n]);
  });

  it("renders nothing for no vaults and for balances of zero", async () => {
    const { container } = render(<EarlierVaults owner={owner} reader={reader({})} vaults={[]} txs={{ txs: [], run: async () => true, runOutcome: async () => "included" }} />);
    expect(container.textContent).toBe("");
    cleanup();
    render(<EarlierVaults owner={owner} reader={reader({ [vaultA.toLowerCase()]: 0n })} vaults={[vaultA]} txs={{ txs: [], run: async () => true, runOutcome: async () => "included" }} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("earlier-vault-row-0")).toBeNull();
  });
});

describe("top bar meta row and the drawer toggle", () => {
  const bar = (props: Partial<React.ComponentProps<typeof TopBar>> = {}) => (
    <TopBar tableId={1} state={{ ...tableState(), rules: feeRules }} lobby={null} seated={false} drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} {...props} />
  );

  it("puts the fee right after the blinds, in the part that never shrinks, and the hand number and status in the tail that truncates", () => {
    render(bar());
    const head = screen.getByTestId("table-meta-head");
    const tail = screen.getByTestId("table-meta-tail");
    expect(head.contains(screen.getByTestId("hand-fee"))).toBe(true);
    expect(screen.getByTestId("hand-fee").textContent).toBe("Hand fee 0.00001 TEL per hand");
    expect(head.textContent).toMatch(/TEL · Hand fee 0\.00001 TEL per hand$/);
    expect(tail.contains(screen.getByTestId("table-status"))).toBe(true);
    expect(tail.contains(screen.getByTestId("hand-number"))).toBe(true);
    expect(head.contains(screen.getByTestId("table-status"))).toBe(false);
  });

  it("one press on the toggle ends open from closed and closed from open, whatever an effect did between pointer down and click", () => {
    const onToggle = vi.fn();
    const { rerender } = render(bar({ drawerOpen: false, onToggleDrawer: onToggle }));
    fireEvent.pointerDown(screen.getByTestId("toggle-drawer"));
    // An effect (the player just left, so the cashier opens) flips the drawer before the click handler runs.
    rerender(bar({ drawerOpen: true, onToggleDrawer: onToggle }));
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    expect(onToggle).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(screen.getByTestId("toggle-drawer"), { key: "Enter" });
    rerender(bar({ drawerOpen: false, onToggleDrawer: onToggle }));
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    expect(onToggle).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    expect(onToggle).toHaveBeenLastCalledWith(true);
  });
});
