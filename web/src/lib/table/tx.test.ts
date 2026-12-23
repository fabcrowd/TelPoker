import { numberToHex, toFunctionSelector } from "viem";
import { describe, expect, it, vi } from "vitest";
import { UNPERMITTED_MESSAGE, WRONG_NETWORK_MESSAGE, type Eip1193Provider } from "../wallet";
import { forceExitCall, requestLeaveDirectCall, turnTimeoutCall, voidHandCall, type CallData, type ChainContext } from "./chain";
import { CONFIG } from "./fixtures";
import { gasLimitFor, sendAndTrack, sendFailureOutcome } from "./tx";

const HASH = `0x${"ab".repeat(32)}`;
const call = { to: "0x1111111111111111111111111111111111111111", data: "0x" } as const;
const noSleep = async (): Promise<void> => undefined;

function provider(receipt: () => unknown, send: () => unknown = () => HASH): Eip1193Provider {
  return {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_sendTransaction") return send();
      return receipt();
    }),
  } as unknown as Eip1193Provider;
}

describe("sendAndTrack and a wallet that has not permitted the account on this network (MetaMask mobile 8.18 and later)", () => {
  const REFUSAL = { code: -32602, message: "Invalid parameters: must provide an Ethereum address." };
  const FROM = "0x00000000000000000000000000000000000000d4";

  /** A new connection starts on Ethereum (0x1); `comesBack: false` is a wallet that will not switch back to the table's network. */
  function unpermitted(accountAfter: string, healed = true, comesBack = true) {
    const calls: string[] = [];
    let ok = false;
    let chain = "0x7e1";
    const request = vi.fn(async ({ method }: { method: string }) => {
      calls.push(method);
      if (method === "eth_chainId") return chain;
      if (method === "wallet_revokePermissions") {
        chain = "0x1";
        return null;
      }
      if (method === "wallet_switchEthereumChain") {
        if (!comesBack) throw { code: 4902, message: "Unrecognized chain ID" };
        chain = "0x7e1";
        return null;
      }
      if (method === "eth_requestAccounts") {
        ok = healed;
        return [accountAfter];
      }
      if (method === "eth_sendTransaction") {
        if (!ok) throw REFUSAL;
        expect(chain).toBe("0x7e1");
        return HASH;
      }
      return { status: "0x1" };
    });
    return { calls, provider: { request } as unknown as Eip1193Provider };
  }

  it("reconnects the site once and sends the same transaction again", async () => {
    const w = unpermitted(FROM.toUpperCase().replace("0X", "0x"));
    const reports: unknown[] = [];
    expect(await sendAndTrack(w.provider, FROM, call, (u) => reports.push(u), noSleep)).toBe("included");
    expect(w.calls.filter((m) => m === "eth_sendTransaction")).toHaveLength(2);
    expect(w.calls.filter((m) => m === "wallet_revokePermissions")).toHaveLength(1);
    expect(reports).toEqual([{ hash: HASH, status: "sent", message: null }, { hash: HASH, status: "included", message: null }]);
  });

  it("fails with the steps to take when the player reconnected another account, and sends nothing from it", async () => {
    const w = unpermitted("0x00000000000000000000000000000000000000e5");
    const reports: { message: string | null }[] = [];
    expect(await sendAndTrack(w.provider, FROM, call, (u) => reports.push(u), noSleep)).toBe("failed");
    expect(w.calls.filter((m) => m === "eth_sendTransaction")).toHaveLength(1);
    expect(reports.at(-1)?.message).toBe(UNPERMITTED_MESSAGE);
  });

  it("sends nothing when the wallet is not back on the table's network after reconnecting", async () => {
    const w = unpermitted(FROM, true, false);
    const reports: { message: string | null }[] = [];
    expect(await sendAndTrack(w.provider, FROM, call, (u) => reports.push(u), noSleep)).toBe("failed");
    expect(w.calls.filter((m) => m === "eth_sendTransaction")).toHaveLength(1);
    expect(reports.at(-1)?.message).toBe(WRONG_NETWORK_MESSAGE);
  });

  it("fails with the steps to take when reconnecting did not help", async () => {
    const w = unpermitted(FROM, false);
    const reports: { message: string | null }[] = [];
    expect(await sendAndTrack(w.provider, FROM, call, (u) => reports.push(u), noSleep)).toBe("failed");
    expect(w.calls.filter((m) => m === "eth_sendTransaction")).toHaveLength(2);
    expect(reports.at(-1)?.message).toBe(UNPERMITTED_MESSAGE);
  });
});

describe("sendAndTrack outcomes", () => {
  it("reports included for a status 1 receipt and failed for status 0", async () => {
    expect(await sendAndTrack(provider(() => ({ status: "0x1" })), "0xa", call, () => undefined, noSleep)).toBe("included");
    expect(await sendAndTrack(provider(() => ({ status: "0x0" })), "0xa", call, () => undefined, noSleep)).toBe("failed");
  });

  it("reports unknown when no receipt arrives in time, and when every receipt read throws", async () => {
    expect(await sendAndTrack(provider(() => null), "0xa", call, () => undefined, noSleep)).toBe("unknown");
    expect(
      await sendAndTrack(provider(() => { throw new Error("rpc down"); }), "0xa", call, () => undefined, noSleep),
    ).toBe("unknown");
  });

  it("reports rejected when the player refuses the prompt, and failed when the wallet cannot send", async () => {
    expect(await sendAndTrack(provider(() => null, () => { throw { code: 4001 }; }), "0xa", call, () => undefined, noSleep)).toBe("rejected");
    expect(await sendAndTrack(provider(() => null, () => { throw { code: 4100 }; }), "0xa", call, () => undefined, noSleep)).toBe("failed");
  });
});

describe("the gas limit of a sent call", () => {
  const ctx = { config: CONFIG } as ChainContext;
  const sentRequest = async (sentCall: CallData): Promise<Record<string, unknown>> => {
    const p = provider(() => ({ status: "0x1" }));
    await sendAndTrack(p, "0xa", sentCall, () => undefined, noSleep);
    const [{ params }] = vi.mocked(p.request).mock.calls[0] as unknown as [{ params: [Record<string, unknown>] }];
    return params[0];
  };
  it.each([
    ["timeout", turnTimeoutCall(ctx, 7n), 500_000n],
    ["voidHand", voidHandCall(ctx, 7n), 800_000n],
    ["forceExit", forceExitCall(ctx, 1), 800_000n],
  ])("%s carries its own limit as a hex quantity, so the wallet needs no estimate", async (_name, exitCall, gas) => {
    expect((await sentRequest(exitCall)).gas).toBe(numberToHex(gas));
  });
  it("leaves the limit to the wallet for a call without one, the leave request included", async () => {
    expect(await sentRequest(call)).not.toHaveProperty("gas");
    expect(await sentRequest(requestLeaveDirectCall(ctx, 1))).not.toHaveProperty("gas");
  });
});

describe("gasLimitFor, the limit the page names from an estimate", () => {
  const FROM = "0x00000000000000000000000000000000000000d4";
  const deposit: CallData = { to: "0x1111111111111111111111111111111111111111", data: "0x1234", value: 2_000_000_000_000_000n };
  const readerThat = (estimate: () => unknown) => ({ request: vi.fn(async (_call: { method: string; params?: unknown }): Promise<unknown> => estimate()) });

  it("asks for the call as it will be sent, and gives half as much again as the estimate", async () => {
    const reader = readerThat(() => "0x13336");
    expect(await gasLimitFor(reader as Eip1193Provider, FROM, deposit)).toBe(117_969n);
    expect(reader.request.mock.calls).toEqual([[{ method: "eth_estimateGas", params: [{ from: FROM, to: deposit.to, data: deposit.data, value: numberToHex(deposit.value!) }] }]]);
  });

  const unusable: [string, () => unknown][] = [
    ["throws", () => { throw new Error("execution reverted"); }],
    ["answers an error object", () => ({ error: { code: 3 } })],
    ["answers 0x", () => "0x"],
    ["answers zero", () => "0x0"],
    ["answers a number", () => 78646],
    ["answers a decimal string", () => "78646"],
    ["answers null", () => null],
  ];
  it.each(unusable)("gives null when the reader %s", async (_name, estimate) => {
    expect(await gasLimitFor(readerThat(estimate) as Eip1193Provider, FROM, deposit)).toBeNull();
  });

  it("gives null after 4 s of silence", async () => {
    vi.useFakeTimers();
    try {
      let limit: bigint | null | undefined;
      void gasLimitFor(readerThat(() => new Promise(() => undefined)) as Eip1193Provider, FROM, deposit).then((v) => void (limit = v));
      await vi.advanceTimersByTimeAsync(3999);
      expect(limit).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(limit).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sendFailureOutcome", () => {
  it("says the turn is over, not that the wallet is unsure, when the contract answers BadPhase", async () => {
    const report = vi.fn();
    const refused = { code: -32603, message: "execution reverted", data: toFunctionSelector("BadPhase()") };
    expect(await sendAndTrack(provider(() => null, () => { throw refused; }), "0xa", call, report, noSleep)).toBe("failed");
    expect(report.mock.calls).toEqual([[{ hash: null, status: "failed", message: "That turn is already over. Nothing was sent." }]]);
  });
  it("only 4001 is rejected; named pre-broadcast codes are failed; anything else may have been broadcast and is unknown", () => {
    expect(sendFailureOutcome({ code: 4001 })).toBe("rejected");
    for (const code of [4100, 4200, 4900, 4901, -32602]) expect(sendFailureOutcome({ code })).toBe("failed");
    expect(sendFailureOutcome({ code: -32603 })).toBe("unknown");
    expect(sendFailureOutcome(new Error("request timed out"))).toBe("unknown");
    expect(sendFailureOutcome(undefined)).toBe("unknown");
  });
  it("sendAndTrack reports unknown for a timeout thrown by the wallet", async () => {
    const p = { request: vi.fn(async () => { throw new Error("timeout"); }) } as unknown as Eip1193Provider;
    expect(await sendAndTrack(p, "0xa", call, () => undefined, noSleep)).toBe("unknown");
  });
  it.each([new Error("timeout"), { code: -32603, message: "Internal JSON-RPC error." }])("records a transaction that may have been broadcast as not confirmed, never as failed", async (cause) => {
    const report = vi.fn();
    await sendAndTrack(provider(() => null, () => { throw cause; }), "0xa", call, report, noSleep);
    expect(report.mock.calls).toEqual([[{ hash: null, status: "sent", message: "The wallet did not confirm. Check your wallet's activity." }]]);
  });
  it("still records a refusal and a wallet that cannot send as failed", async () => {
    for (const code of [4001, 4100]) {
      const report = vi.fn();
      await sendAndTrack(provider(() => null, () => { throw { code }; }), "0xa", call, report, noSleep);
      expect(report.mock.calls[0]![0]).toMatchObject({ status: "failed" });
    }
  });
});
