import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { handLedgerAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, numberToHex, toFunctionSelector, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainContext } from "../../lib/table/chain";
import { TOO_EARLY_MESSAGE, TURN_TIMEOUT_GRACE_S } from "../../lib/table/exits";
import { CONFIG, LEDGER } from "../../lib/table/fixtures";
import { LiveExits } from "./Exits";

// The table service does not exist in this file: every fact comes from the chain and the press goes to the wallet.
const OWNER: Address = "0x00000000000000000000000000000000000000d4";
const NOW_S = 1_800_000_000;
const ACT_TIMEOUT = 30;
const DUE_S = ACT_TIMEOUT + TURN_TIMEOUT_GRACE_S;
const BETTING = 4;
const AWAIT_SETTLE = 5;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const UNREADABLE = "The chain could not be read. Nothing was sent. Try again.";

interface World {
  hand: bigint;
  phase: number;
  lastProgress: number;
  seq: number;
  /** Snapshot position to act; the snapshot's seats are 2, 4 and 5. */
  toAct: number;
  leavingSeats: number[];
  configFails: boolean;
  readsFail: boolean;
  /** The latest block's timestamp: it stands still while nobody sends a transaction. Null: the reader does not serve blocks. */
  blockTime: number | null;
  /** The owner's mined transactions; the page's own transaction has nonce 5. */
  mined: number;
  chainId: string;
  receipt: { status: string } | null;
  send: () => Promise<Hex>;
}
let world: World;
let sent: { to: string; from: string; fn: string; args: readonly unknown[] }[];
const abi = handLedgerAbi;

function view(data: Hex): Hex {
  const { functionName, args } = decodeFunctionData({ abi, data });
  if (functionName === "openHandOf") return encodeFunctionResult({ abi, functionName, result: world.hand });
  if (functionName === "seatOfOwner") return encodeFunctionResult({ abi, functionName, result: [true, 2] });
  if (functionName === "seatOf") return encodeFunctionResult({ abi, functionName, result: [OWNER, 5n, world.leavingSeats.includes(Number(args[1]))] });
  if (functionName === "handView") return encodeFunctionResult({ abi, functionName, result: [world.phase, 1, world.phase === BETTING ? world.toAct : 255, 0n, world.seq, [], [], 0, 0] });
  if (functionName === "handMeta") return encodeFunctionResult({ abi, functionName, result: [zeroHash, BigInt(world.lastProgress), 0, 0, 0, 0n, 0, [2, 4, 5], [], []] });
  if (functionName === "tableConfig" && !world.configFails) {
    return encodeFunctionResult({
      abi, functionName,
      result: { smallBlind: 1n, bigBlind: 2n, minBuyIn: 1n, maxBuyIn: 2n, maxSeats: 6, rakeBps: 0, rakeCap: 0n, actTimeout: ACT_TIMEOUT, seedTimeout: 40, settleTimeout: 45, relayer: zeroAddress, handFee: 0n },
    });
  }
  throw new Error(`unexpected ${functionName}`);
}

const reader = {
  request: async ({ method, params }: { method: string; params?: unknown }) => {
    if (world.readsFail) throw new Error("down");
    if (method === "eth_call") return view((params as [{ data: Hex }])[0].data);
    if (method === "eth_getTransactionReceipt") return world.receipt;
    if (method === "eth_getBlockByNumber") return world.blockTime === null ? null : { timestamp: numberToHex(world.blockTime) };
    if (method === "eth_getTransactionByHash") return { nonce: "0x5" };
    if (method === "eth_getTransactionCount") return numberToHex(world.mined);
    throw new Error(`unexpected read ${method}`);
  },
};
const wallet = {
  request: async ({ method, params }: { method: string; params?: unknown }) => {
    if (method === "eth_chainId") return world.chainId;
    if (method === "eth_getCode") return "0x6080";
    if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("declined"), { code: 4001 });
    if (method === "eth_sendTransaction") {
      const [tx] = params as [{ from: string; to: string; data: Hex }];
      const { functionName, args } = decodeFunctionData({ abi, data: tx.data });
      sent.push({ to: tx.to, from: tx.from, fn: functionName, args: args ?? [] });
      return world.send();
    }
    throw new Error(`unexpected wallet call ${method}`);
  },
};
const chain: ChainContext = { provider: wallet, reader, config: CONFIG, owner: OWNER };

const noop = (): void => undefined;
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (id = "time-out-turn"): HTMLButtonElement => screen.getByTestId(id) as HTMLButtonElement;
const textOf = (id: string): string | null => screen.queryByTestId(id)?.textContent ?? null;
const press = async (): Promise<void> => {
  fireEvent.click(button());
  await wait(0);
};
async function open(on: ChainContext | null = chain): Promise<void> {
  // The table's timeouts are null, as on a page opened from the remembered config while the service is down.
  render(<LiveExits chain={on} tableId={1} seedTimeout={null} settleTimeout={null} onLeaveDirect={noop} onVoid={noop} onForceExit={noop} />);
  await wait(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW_S * 1000);
  sent = [];
  world = { hand: 7n, phase: BETTING, lastProgress: NOW_S - DUE_S, seq: 3, toAct: 1, leavingSeats: [], configFails: false, readsFail: false, blockTime: NOW_S, mined: 5, chainId: "0x7e1", receipt: null, send: async () => HASH };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Time out this turn: when it is offered", () => {
  it("counts down from the chain's own act timeout plus the grace, then unlocks", async () => {
    world.lastProgress = NOW_S;
    await open();
    expect(button().disabled).toBe(true);
    expect(textOf("time-out-turn-countdown")).toBe(`Available in ${DUE_S}s`);
    await wait((DUE_S - 1) * 1000);
    expect(button().disabled).toBe(true);
    await wait(1000);
    expect(button().disabled).toBe(false);
    expect(textOf("time-out-turn-countdown")).toBeNull();
  });

  it("waits only for the grace when the seat to act is leaving, and no less when another seat is", async () => {
    world.lastProgress = NOW_S;
    world.leavingSeats = [4];
    await open();
    expect(textOf("time-out-turn-countdown")).toBe(`Available in ${TURN_TIMEOUT_GRACE_S}s`);
    cleanup();
    world.leavingSeats = [5];
    await open();
    expect(textOf("time-out-turn-countdown")).toBe(`Available in ${DUE_S}s`);
  });

  it("is off outside betting, where void and force exit take over", async () => {
    world.phase = AWAIT_SETTLE;
    await open();
    expect(button().disabled).toBe(true);
    expect(textOf("time-out-turn-unavailable")).toBe("Not available now: no player is on the clock.");
    expect(button("void-hand").disabled).toBe(false);
  });

  it("stays usable when the chain or the table's timeout cannot be read, but a press then sends nothing", async () => {
    world.configFails = true;
    world.lastProgress = NOW_S;
    await open();
    expect(button().disabled).toBe(false);
    await press();
    expect(textOf("time-out-turn-result")).toBe(UNREADABLE);
    cleanup();
    world.readsFail = true;
    await open();
    expect(button().disabled).toBe(false);
    await press();
    expect(textOf("time-out-turn-result")).toBe(UNREADABLE);
    expect(sent).toEqual([]);
  });

  it.each([["an hour fast", 3600], ["an hour slow", -3600]])("counts the same with a computer clock that is %s", async (_name, wrongBy) => {
    vi.setSystemTime((NOW_S + wrongBy) * 1000);
    world.lastProgress = NOW_S;
    await open();
    expect(textOf("time-out-turn-countdown")).toBe(`Available in ${DUE_S}s`);
    await wait((DUE_S - 1) * 1000);
    expect(button().disabled).toBe(true);
    await wait(1000);
    expect(button().disabled).toBe(false);
  });

  it("counts from the last progress when the reader serves no blocks, and is not moved by a clock set forward meanwhile", async () => {
    Object.assign(world, { lastProgress: NOW_S, blockTime: null });
    await open();
    await wait(8000);
    vi.setSystemTime((NOW_S + 7200) * 1000);
    await wait(1000);
    expect(textOf("time-out-turn-countdown")).toBe(`Available in ${DUE_S - 9}s`);
  });
});

describe("Time out this turn: the copy", () => {
  it("says what it does, who may do it and when, and promises no chips", async () => {
    await open();
    const text = screen.getByTestId("time-out-turn-about").textContent ?? "";
    expect(text).toMatch(/table service has stopped answering/);
    expect(text).toMatch(/anyone may/);
    expect(text).toMatch(/checks if a check is free and folds if not/);
    expect(text).toMatch(/even if it is you/);
    expect(text).toMatch(/pays out nothing by itself/);
    expect(text).toMatch(/Reloading the page restarts the wait/);
    expect(text).not.toMatch(/refund/i);
  });
});

describe("Time out this turn: the press", () => {
  it("sends timeout(handId) from the player's own wallet and locks until the next turn's clock has run out", async () => {
    await open();
    await press();
    expect(sent).toEqual([{ to: LEDGER, from: OWNER, fn: "timeout", args: [7n] }]);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe("Waiting for the chain");
    await press();
    await wait(10_000);
    expect(sent).toHaveLength(1);

    // Included, but the facts on the page still show the old turn: still locked.
    world.receipt = { status: "0x1" };
    await wait(1500);
    expect(textOf("time-out-turn-result")).toMatch(/ended a turn/);
    expect(button().disabled).toBe(true);

    Object.assign(world, { seq: 4, toAct: 2, lastProgress: Math.floor(Date.now() / 1000) });
    await wait(4000);
    expect(textOf("time-out-turn-countdown")).toMatch(/^Available in \d+s$/);
    await wait(DUE_S * 1000);
    expect(button().disabled).toBe(false);
    await press();
    expect(sent).toHaveLength(2);
  });

  it("words the contract's TooEarly like the other exits and unlocks", async () => {
    world.send = async () => Promise.reject(new Error("execution reverted: TooEarly()"));
    await open();
    await press();
    expect(textOf("time-out-turn-result")).toBe(TOO_EARLY_MESSAGE);
    expect(button().disabled).toBe(false);
  });

  it("unlocks after a transaction the chain refused", async () => {
    world.receipt = { status: "0x0" };
    await open();
    await press();
    expect(textOf("time-out-turn-result")).toBe("The chain rejected this transaction.");
    expect(button().disabled).toBe(false);
  });

  it("does not stay locked behind a wallet prompt that never answers", async () => {
    world.send = () => new Promise<Hex>(() => undefined);
    await open();
    await press();
    expect(button().textContent).toBe("Confirm in your wallet");
    expect(button().disabled).toBe(true);
    await wait(3 * 60 * 1000 + 1000);
    expect(button().disabled).toBe(false);
  });

  it("sends nothing when no hand is open, the chain cannot be read, or the wallet stays on another network", async () => {
    await open();
    world.hand = 0n;
    await press();
    expect(textOf("time-out-turn-result")).toBe("The chain shows no open hand.");
    // The press read the chain for the page as well, so the button is off until a hand is open again.
    expect(button().disabled).toBe(true);
    world.hand = 7n;
    await wait(4000);
    world.readsFail = true;
    await press();
    expect(textOf("time-out-turn-result")).toBe(UNREADABLE);
    Object.assign(world, { readsFail: false, chainId: "0x1" });
    await press();
    expect(textOf("time-out-turn-result")).toMatch(/network.*Nothing was sent/);
    expect(sent).toEqual([]);
    expect(button().disabled).toBe(false);
  });

  it("reads the chain again at the press and refuses when the turn changed since the player looked", async () => {
    await open();
    // The new turn is long due as well, so only the change itself can stop the press.
    Object.assign(world, { seq: 4, toAct: 2 });
    await press();
    expect(textOf("time-out-turn-result")).toBe("The turn changed before your press. Nothing was sent.");
    expect(sent).toEqual([]);
    // The page shows the new turn now, so the next press is for that one.
    await press();
    expect(sent).toHaveLength(1);
  });

  it("refuses at the press when the hand has left betting", async () => {
    await open();
    world.phase = AWAIT_SETTLE;
    await press();
    expect(textOf("time-out-turn-result")).toBe("No player is on the clock now. Nothing was sent.");
    expect(sent).toEqual([]);
  });

  it("does not let unknown facts through: after a failed reading the press still waits for the clock plus the grace", async () => {
    world.lastProgress = NOW_S;
    await open();
    world.readsFail = true;
    await wait(4000);
    expect(button().disabled).toBe(false);
    world.readsFail = false;
    await press();
    expect(textOf("time-out-turn-result")).toBe(`It is too early to time out this turn. Nothing was sent. Try again in ${DUE_S - 4}s.`);
    expect(sent).toEqual([]);
  });

  it("unlocks when the turn ends by another transaction, as after a speed-up in the wallet", async () => {
    await open();
    await press();
    expect(button().textContent).toBe("Waiting for the chain");
    // The replacement has another hash, so the page's own hash never gets a receipt.
    const now = Math.floor(Date.now() / 1000);
    Object.assign(world, { seq: 4, toAct: 2, lastProgress: now, blockTime: now, mined: 6 });
    await wait(4000);
    expect(button().textContent).toBe("Time out this turn");
    expect(textOf("time-out-turn-result")).toBe("That turn is over. Your own transaction has no receipt: it was replaced in your wallet or is still waiting.");
    await wait(DUE_S * 1000);
    expect(button().disabled).toBe(false);
    await press();
    expect(sent).toHaveLength(2);
  });

  it("stays unlocked after the turn ended when a later reading fails", async () => {
    await open();
    await press();
    world.phase = AWAIT_SETTLE;
    await wait(4000);
    world.readsFail = true;
    await wait(4000);
    expect(button().textContent).toBe("Time out this turn");
  });

  it("unlocks when the transaction was canceled in the wallet and the turn still stands", async () => {
    await open();
    await press();
    world.mined = 6;
    await wait(10_000);
    expect(button().textContent).toBe("Waiting for the chain");
    await wait(25_000);
    expect(button().disabled).toBe(false);
    expect(textOf("time-out-turn-result")).toBe("Your transaction was canceled or replaced in your wallet.");
  });

  it("says the turn is over when the wallet reports the contract's BadPhase", async () => {
    world.send = async () => Promise.reject(Object.assign(new Error("execution reverted"), { code: -32603, data: toFunctionSelector("BadPhase()") }));
    await open();
    await press();
    expect(textOf("time-out-turn-result")).toBe("That turn is already over. Nothing was sent.");
    expect(button().disabled).toBe(false);
  });

  it("says the turn is over when the transaction was mined too late", async () => {
    await open();
    await press();
    Object.assign(world, { seq: 4, toAct: 2, receipt: { status: "0x0" } });
    await wait(1500);
    expect(textOf("time-out-turn-result")).toBe("The chain rejected this transaction. That turn is already over.");
  });

  it("asks for a wallet when there is none", async () => {
    await open(null);
    await press();
    expect(textOf("time-out-turn-result")).toBe("Connect your wallet first.");
  });
});
