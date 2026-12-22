import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { handLedgerAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, zeroAddress, zeroHash, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainContext } from "../../lib/table/chain";
import { CONFIG } from "../../lib/table/fixtures";
import { LiveExits } from "./Exits";

const OWNER: Address = "0x00000000000000000000000000000000000000d4";
const NOW_S = 1_800_000_000;
const SEED_TIMEOUT = 60;
const SETTLE_TIMEOUT = 90;
const OPENED = 1;
const AWAIT_DEAL = 3;
const BETTING = 4;

interface Ledger {
  seated: boolean;
  leaving: boolean;
  hand: bigint;
  phase: number;
  lastProgress: number;
  /** The latest block's timestamp; absent: the endpoint does not serve blocks. */
  blockTime?: number;
  /** The seed and settle timeouts of the table's config on the chain; absent: that read fails. */
  timeouts?: [number, number];
  /** Every read fails. */
  down?: boolean;
}

/** The chain alone: no table server exists in this file. `rounds` counts groups of reads made together (one request each). */
function ledger(state: Ledger): { chain: ChainContext; rounds: () => number } {
  let rounds = 0;
  let open = false;
  const abi = handLedgerAbi;
  const reader = {
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      if (state.down) throw new Error("down");
      if (method === "eth_getBlockByNumber" && state.blockTime !== undefined) return { timestamp: `0x${state.blockTime.toString(16)}` };
      if (method !== "eth_call") throw new Error(`unexpected ${method}`);
      if (!open) {
        open = true;
        rounds += 1;
        queueMicrotask(() => void (open = false));
      }
      const { functionName } = decodeFunctionData({ abi, data: (params as [{ data: `0x${string}` }])[0].data });
      if (functionName === "openHandOf") return encodeFunctionResult({ abi, functionName, result: state.hand });
      if (functionName === "seatOfOwner") return encodeFunctionResult({ abi, functionName, result: [state.seated, 0] });
      if (functionName === "seatOf") return encodeFunctionResult({ abi, functionName, result: [state.seated ? OWNER : zeroAddress, 5n, state.leaving] });
      if (functionName === "handView") return encodeFunctionResult({ abi, functionName, result: [state.phase, 1, 255, 0n, 0, [], [], 0, 0] });
      if (functionName === "handMeta") return encodeFunctionResult({ abi, functionName, result: [zeroHash, BigInt(state.lastProgress), 0, 0, 0, 0n, 0, [], [], []] });
      if (functionName === "tableConfig" && state.timeouts) {
        const [seedTimeout, settleTimeout] = state.timeouts;
        return encodeFunctionResult({
          abi, functionName,
          result: { smallBlind: 1n, bigBlind: 2n, minBuyIn: 1n, maxBuyIn: 2n, maxSeats: 6, rakeBps: 0, rakeCap: 0n, actTimeout: 30, seedTimeout, settleTimeout, relayer: zeroAddress, handFee: 0n },
        });
      }
      throw new Error(`unexpected ${functionName}`);
    },
  };
  const wallet = { request: async () => Promise.reject(new Error("the wallet is never asked for a chain read")) };
  return { chain: { provider: wallet, reader, config: CONFIG, owner: OWNER }, rounds: () => rounds };
}

const stalled: Ledger = { seated: true, leaving: true, hand: 7n, phase: OPENED, lastProgress: NOW_S - 1000, blockTime: NOW_S };
const noop = (): void => undefined;
const exits = (chain: ChainContext, activity?: unknown) => (
  <LiveExits chain={chain} tableId={1} seedTimeout={SEED_TIMEOUT} settleTimeout={SETTLE_TIMEOUT} activity={activity} onLeaveDirect={noop} onVoid={noop} onForceExit={noop} />
);
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (id: string): HTMLButtonElement => screen.getByTestId(id) as HTMLButtonElement;
const reason = (): string | null => screen.queryByTestId("force-exit-reason")?.textContent ?? null;

/** Stands in for the browser's observer: the exits panel is on the screen or not. */
function panel(visible: boolean): (next: boolean) => void {
  let tell: (next: boolean) => void = noop;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      tell = (next) => callback([{ isIntersecting: next }]);
    }
    observe(): void {
      tell(visible);
    }
    disconnect(): void {}
  });
  return (next) => act(() => tell(next));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_S * 1000);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("force exit follows the contract's conditions, in the contract's order", () => {
  const cases: { name: string; state: Partial<Ledger>; enabled: boolean; says: RegExp | null }[] = [
    { name: "NotSeated comes first", state: { seated: false, leaving: false, hand: 0n }, enabled: false, says: /no seat/ },
    { name: "NotLeaving comes before the hand", state: { leaving: false, hand: 0n }, enabled: false, says: /Leave from my wallet/ },
    { name: "NotLeaving, even when the hand is stalled long enough", state: { leaving: false }, enabled: false, says: /Leave from my wallet/ },
    { name: "NotInHand", state: { hand: 0n }, enabled: false, says: /no open hand/ },
    { name: "NotVoidable while players bet", state: { phase: BETTING }, enabled: false, says: /betting/ },
    { name: "NotVoidable before the timeout", state: { lastProgress: NOW_S }, enabled: false, says: /full timeout/ },
    { name: "every condition met", state: {}, enabled: true, says: null },
  ];
  it.each(cases)("$name", async ({ state, enabled, says }) => {
    render(exits(ledger({ ...stalled, ...state }).chain));
    await wait(0);
    expect(button("force-exit").disabled).toBe(!enabled);
    expect(button("force-exit").dataset.exit).toBe(enabled ? "enabled" : "waiting");
    if (says === null) expect(reason()).toBeNull();
    else expect(reason()).toMatch(says);
    expect(button("leave-direct").disabled).toBe(false);
  });

  it("leaves Void to its own rule: anyone may void a stalled hand without asking to leave", async () => {
    render(exits(ledger({ ...stalled, leaving: false }).chain));
    await wait(0);
    expect(button("void-hand").disabled).toBe(false);
  });

  it("stays usable when the chain cannot be read", async () => {
    const { chain } = ledger(stalled);
    render(exits({ ...chain, reader: { request: async () => Promise.reject(new Error("down")) } }));
    await wait(0);
    for (const id of ["leave-direct", "void-hand", "force-exit"]) expect(button(id).disabled).toBe(false);
  });
});

describe("a computer clock that is 20 minutes slow", () => {
  const SLOW = 20 * 60;
  const chainNow = NOW_S + SLOW;

  it("does not hold back Void and Force exit once the chain's own time has passed the timeout", async () => {
    render(exits(ledger({ ...stalled, lastProgress: chainNow - 1000, blockTime: chainNow }).chain));
    await wait(0);
    expect(button("void-hand").disabled).toBe(false);
    expect(button("force-exit").disabled).toBe(false);
    expect(screen.queryByTestId("void-countdown")).toBeNull();
  });

  it("counts down from the chain's time, also while no new block is made", async () => {
    render(exits(ledger({ ...stalled, lastProgress: chainNow, blockTime: chainNow }).chain));
    await wait(0);
    expect(screen.getByTestId("void-countdown").textContent).toBe(`Available in ${SEED_TIMEOUT + 3}s`);
    await wait(20_000);
    expect(screen.getByTestId("void-countdown").textContent).toBe(`Available in ${SEED_TIMEOUT + 3 - 20}s`);
    await wait((SEED_TIMEOUT + 3 - 20) * 1000);
    expect(button("void-hand").disabled).toBe(false);
  });

  it("counts from the time a page first read an old block, whatever the computer's date says", async () => {
    render(exits(ledger({ ...stalled, lastProgress: NOW_S - 100, blockTime: NOW_S - 100 }).chain));
    await wait(0);
    expect(screen.getByTestId("force-exit-countdown").textContent).toBe(`Available in ${SEED_TIMEOUT + 3}s`);
    await wait((SEED_TIMEOUT + 3) * 1000);
    expect(button("force-exit").disabled).toBe(false);
  });
});

describe("a reload with the table service dead", () => {
  const fresh: Ledger = { ...stalled, phase: AWAIT_DEAL, lastProgress: NOW_S, timeouts: [40, 45] };
  const calls = { onVoid: vi.fn(), onForceExit: vi.fn() };
  const reloaded = (chain: ChainContext) => <LiveExits chain={chain} tableId={1} seedTimeout={null} settleTimeout={null} onLeaveDirect={noop} {...calls} />;
  const press = async (id: string): Promise<void> => {
    fireEvent.click(button(id));
    await wait(0);
  };
  beforeEach(() => {
    calls.onVoid.mockReset();
    calls.onForceExit.mockReset();
  });

  it("holds Void and Force exit with a countdown from the chain's own timeouts", async () => {
    render(reloaded(ledger(fresh).chain));
    await wait(0);
    for (const id of ["void", "force-exit"]) expect(screen.getByTestId(`${id}-countdown`).textContent).toBe("Available in 48s");
    expect(button("void-hand").disabled).toBe(true);
    expect(button("force-exit").disabled).toBe(true);
    await wait(47_000);
    expect(button("force-exit").disabled).toBe(true);
    await wait(1000);
    expect(button("void-hand").disabled).toBe(false);
    await press("void-hand");
    await press("force-exit");
    // The hand the press read from the chain, not one the page remembers from the service.
    expect(calls.onVoid.mock.calls).toEqual([[7n]]);
    expect(calls.onForceExit).toHaveBeenCalledTimes(1);
  });

  it("uses the chain's seed timeout while the hand waits for seeds, and the chain's values before the service's", async () => {
    render(exits(ledger({ ...fresh, phase: OPENED }).chain));
    await wait(0);
    expect(screen.getByTestId("void-countdown").textContent).toBe("Available in 43s");
  });

  it("is not unlocked early by a computer clock that is an hour fast", async () => {
    vi.setSystemTime((NOW_S + 3600) * 1000);
    render(reloaded(ledger(fresh).chain));
    await wait(0);
    expect(screen.getByTestId("force-exit-countdown").textContent).toBe("Available in 48s");
  });

  it.each([
    ["the hand moved on and its wait started again", { phase: AWAIT_DEAL, lastProgress: NOW_S }, "It is too early to void this hand. Nothing was sent.", /full timeout.*Nothing was sent/],
    ["players are betting", { phase: BETTING }, "This hand cannot be voided now. Nothing was sent.", /betting.*Nothing was sent/],
    ["the hand is over", { hand: 0n }, "The chain shows no open hand. Nothing was sent.", /no open hand.*Nothing was sent/],
  ])("sends nothing at the press when %s", async (_name, change, voidSays, forceSays) => {
    for (const id of ["void-hand", "force-exit"]) {
      const state = { ...fresh, phase: OPENED, lastProgress: NOW_S - 1000 };
      render(reloaded(ledger(state).chain));
      await wait(0);
      expect(button(id).disabled).toBe(false);
      Object.assign(state, change);
      await press(id);
      if (id === "void-hand") expect(screen.getByTestId("void-result").textContent).toBe(voidSays);
      else expect(screen.getByTestId("force-exit-result").textContent).toMatch(forceSays);
      cleanup();
    }
    expect(calls.onVoid).not.toHaveBeenCalled();
    expect(calls.onForceExit).not.toHaveBeenCalled();
  });

  it("leaves both usable, with a warning about the fee, when the chain cannot be read", async () => {
    render(reloaded(ledger({ ...fresh, down: true }).chain));
    await wait(0);
    for (const id of ["void", "force-exit"]) expect(screen.getByTestId(`${id}-unread`).textContent).toMatch(/could not read the wait from the chain.*the chain decides.*costs a fee/);
    await press("void-hand");
    await press("force-exit");
    expect(calls.onVoid.mock.calls).toEqual([[null]]);
    expect(calls.onForceExit).toHaveBeenCalledTimes(1);
  });

  it("warns the same way when only the timeouts cannot be read", async () => {
    render(reloaded(ledger({ ...fresh, timeouts: undefined }).chain));
    await wait(0);
    expect(screen.getByTestId("void-unread")).toBeTruthy();
    await press("void-hand");
    expect(calls.onVoid.mock.calls).toEqual([[7n]]);
  });

  it("remembers the hand it last read when the chain stops answering", async () => {
    const state: Ledger = { ...fresh };
    render(reloaded(ledger(state).chain));
    await wait(0);
    state.down = true;
    await wait(4000);
    await press("void-hand");
    expect(calls.onVoid.mock.calls).toEqual([[7n]]);
  });

  it("does not wait for ever for a chain that never answers a press", async () => {
    const { chain } = ledger(fresh);
    render(reloaded({ ...chain, reader: { request: () => new Promise<never>(() => undefined) } }));
    await wait(0);
    await press("force-exit");
    expect(calls.onForceExit).not.toHaveBeenCalled();
    await wait(10_000);
    expect(calls.onForceExit).toHaveBeenCalledTimes(1);
  });

  it("keeps counting when the reader or the wallet changes, and starts again for another contract", async () => {
    const { chain } = ledger(fresh);
    const { rerender } = render(reloaded(chain));
    await wait(20_000);
    expect(screen.getByTestId("void-countdown").textContent).toBe("Available in 28s");
    rerender(reloaded(ledger(fresh).chain));
    await wait(0);
    expect(screen.getByTestId("void-countdown").textContent).toBe("Available in 28s");
    const other = { ...CONFIG, contracts: { ...CONFIG.contracts, handLedger: OWNER } };
    rerender(reloaded({ ...ledger(fresh).chain, config: other }));
    await wait(0);
    expect(screen.getByTestId("void-countdown").textContent).toBe("Available in 48s");
  });
});

describe("the exit facts' chain reads", () => {
  it("with a silent server: a leave from the wallet unlocks the force exit from the chain alone", async () => {
    panel(true);
    const state = { ...stalled, leaving: false, lastProgress: NOW_S };
    render(exits(ledger(state).chain));
    await wait(0);
    expect(button("force-exit").disabled).toBe(true);
    state.leaving = true;
    await wait(4000);
    expect(screen.getByTestId("force-exit-countdown").textContent).toMatch(/^Available in \d+s$/);
    await wait(SEED_TIMEOUT * 1000);
    expect(button("force-exit").disabled).toBe(false);
  });

  it("makes one request per poll once the hand and seat are known", async () => {
    panel(true);
    const { chain, rounds } = ledger(stalled);
    render(exits(chain));
    await wait(0);
    const first = rounds();
    expect(first).toBeLessThanOrEqual(2);
    await wait(60_000);
    expect(rounds() - first).toBe(15);
  });

  it("reads every 15 s while the panel is out of sight and the table talks, at once when it comes into sight, then every 4 s", async () => {
    const show = panel(false);
    const { chain, rounds } = ledger(stalled);
    const { rerender } = render(exits(chain, 0));
    await wait(0);
    const first = rounds();
    for (let i = 1; i <= 10; i++) {
      await wait(6000);
      rerender(exits(chain, i));
    }
    expect(rounds() - first).toBe(4);
    await wait(5000);
    const before = rounds();
    show(true);
    await wait(0);
    expect(rounds()).toBe(before + 1);
    await wait(8000);
    expect(rounds()).toBe(before + 3);
  });

  it("goes back to every 4 s when no table message has arrived for 10 s", async () => {
    panel(false);
    const { chain, rounds } = ledger(stalled);
    render(exits(chain, "last message"));
    await wait(9_900);
    const talking = rounds();
    await wait(200);
    await wait(0);
    const quiet = rounds();
    expect(quiet).toBe(talking + 1);
    await wait(12_000);
    expect(rounds() - quiet).toBe(3);
  });
});
