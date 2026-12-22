import { describe, expect, it, vi } from "vitest";
import type { PublicClient, WalletClient } from "viem";
import { ArrivalTimeoutError, bridgeToTelcoin, waitForArrival } from "../src/bridge/bridgeToTelcoin.js";
import { A, testConfig } from "./helpers.js";

const E18 = 10n ** 18n;
const NATIVE_FEE = 123_456n;
const GUID = `0x${"ab".repeat(32)}` as const;

const NOW = 1_800_000_000n;
const OPEN_MIGRATION = { closed: false, paused: false, expiry: NOW + 1000n };

function setup(
  balances: { legacy: bigint; tel3: bigint } = { legacy: 100n, tel3: 0n },
  migration: { closed: boolean; paused: boolean; expiry: bigint } = OPEN_MIGRATION,
) {
  const log: string[] = [];
  const writes: Record<string, unknown>[] = [];
  let n = 0;
  const publicClient = {
    getBlock: vi.fn(async () => ({ timestamp: NOW })),
    readContract: vi.fn(async (a: { address: string; functionName: string; args?: unknown[] }) => {
      if (a.functionName === "migrationClosed") return migration.closed;
      if (a.functionName === "migrationExpiry") return migration.expiry;
      if (a.functionName === "paused") return migration.paused;
      if (a.functionName === "balanceOf") return a.address === A.legacy ? balances.legacy : balances.tel3;
      if (a.functionName === "allowance") return 0n;
      if (a.functionName === "quoteSend") {
        log.push("quote");
        return { nativeFee: NATIVE_FEE, lzTokenFee: 0n };
      }
      throw new Error(`unexpected read ${a.functionName}`);
    }),
    simulateContract: vi.fn(async (a: Record<string, unknown>) => ({
      request: a,
      result: [{ guid: GUID }, { amountSentLD: (a.args as { amountLD?: bigint }[])?.[0]?.amountLD ?? 0n }],
    })),
    waitForTransactionReceipt: vi.fn(async () => ({ status: "success" })),
  };
  const walletClient = {
    account: { address: A.user },
    switchChain: vi.fn(async () => {
      log.push("switchChain");
    }),
    writeContract: vi.fn(async (r: Record<string, unknown>) => {
      log.push(String(r.functionName));
      writes.push(r);
      return `0x${(++n).toString(16).padStart(64, "0")}` as `0x${string}`;
    }),
  };
  return {
    log,
    writes,
    publicClient,
    walletClient,
    deps: {
      publicClient: publicClient as unknown as PublicClient,
      walletClient: walletClient as unknown as WalletClient,
      config: testConfig,
    },
  };
}

describe("bridgeToTelcoin", () => {
  it("runs the legacy upgrade then bridge in order with correct params", async () => {
    const s = setup();
    const steps: string[] = [];
    const result = await bridgeToTelcoin(
      s.deps,
      { source: "base", amountWei: "max", recipient: A.recipient, upgradeLegacy: true },
      (step, status) => steps.push(`${step}:${status}`),
    );

    expect(s.log).toEqual([
      "switchChain",
      "switchChain",
      "approve",
      "switchChain",
      "migrate",
      "switchChain",
      "approve",
      "quote",
      "switchChain",
      "send",
    ]);
    expect(s.walletClient.switchChain).toHaveBeenCalledTimes(1 + s.writes.length);
    expect(s.walletClient.switchChain).toHaveBeenCalledWith({ id: 8453 });

    const [approveLegacy, migrate, approveWrapper, send] = s.writes as Record<string, any>[];
    expect(approveLegacy!.address).toBe(A.legacy);
    expect(approveLegacy!.args).toEqual([A.migration, 100n]);
    expect(migrate!.address).toBe(A.migration);
    expect(approveWrapper!.address).toBe(A.tel3);
    expect(approveWrapper!.args[0]).toBe(A.wrapper);
    expect(approveWrapper!.args[0]).not.toBe(A.bridge);
    expect(approveWrapper!.args[1]).toBe(100n * 10n ** 16n);

    expect(send!.address).toBe(A.bridge);
    expect(send!.value).toBe(NATIVE_FEE);
    const [param, fee, refund] = send!.args;
    expect(param.dstEid).toBe(30999);
    expect(param.to).toBe("0x0000000000000000000000007777777777777777777777777777777777777777");
    expect(param.amountLD).toBe(E18);
    expect(param.minAmountLD).toBe(E18);
    expect(fee).toEqual({ nativeFee: NATIVE_FEE, lzTokenFee: 0n });
    expect(refund).toBe(A.user);

    expect(steps).toContain("send:confirmed");
    expect(result.guid).toBe(GUID);
    expect(result.amountSentLD).toBe(E18);
    expect(result.layerZeroScanUrl).toBe(`https://layerzeroscan.com/tx/${result.sendTxHash}`);
  });

  it("sends nothing and throws when the balance is empty", async () => {
    const s = setup({ legacy: 0n, tel3: 0n });
    await expect(
      bridgeToTelcoin(s.deps, { source: "base", amountWei: "max", recipient: A.recipient, upgradeLegacy: true }),
    ).rejects.toMatchObject({ code: "ZERO_BALANCE" });
    expect(s.writes).toHaveLength(0);
  });

  it.each([
    ["closed", { closed: true, paused: false, expiry: NOW + 1000n }],
    ["paused", { closed: false, paused: true, expiry: NOW + 1000n }],
    ["expired by timestamp", { closed: false, paused: false, expiry: NOW }],
  ])("throws MIGRATION_UNAVAILABLE with no writes when migration is %s", async (_label, migration) => {
    const s = setup({ legacy: 100n, tel3: 0n }, migration);
    await expect(
      bridgeToTelcoin(s.deps, { source: "base", amountWei: "max", recipient: A.recipient, upgradeLegacy: true }),
    ).rejects.toMatchObject({ code: "MIGRATION_UNAVAILABLE", message: expect.stringContaining("upgradeLegacy=false") });
    expect(s.walletClient.writeContract).not.toHaveBeenCalled();
    expect(s.writes).toHaveLength(0);
  });

  it("rejects an unconfigured source chain", async () => {
    const s = setup();
    await expect(
      bridgeToTelcoin(s.deps, { source: "polygon", amountWei: "max", recipient: A.recipient, upgradeLegacy: false }),
    ).rejects.toMatchObject({ code: "CONFIG" });
  });
});

describe("waitForArrival", () => {
  it("resolves once the balance rises enough", async () => {
    const getBalance = vi.fn().mockResolvedValueOnce(10n).mockResolvedValueOnce(10n).mockResolvedValue(15n);
    const ms = await waitForArrival({ getBalance }, A.recipient, 10n, 5n, { timeoutMs: 1000, pollMs: 5 });
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(getBalance).toHaveBeenCalledTimes(3);
  });

  it("times out", async () => {
    const getBalance = vi.fn().mockResolvedValue(10n);
    await expect(waitForArrival({ getBalance }, A.recipient, 10n, 5n, { timeoutMs: 30, pollMs: 10 })).rejects.toBeInstanceOf(
      ArrivalTimeoutError,
    );
  });

  it("carries the guid and scan URL on timeout", async () => {
    const getBalance = vi.fn().mockResolvedValue(10n);
    const layerZeroScanUrl = "https://layerzeroscan.com/tx/0xabc";
    const err = await waitForArrival({ getBalance }, A.recipient, 10n, 5n, {
      timeoutMs: 30,
      pollMs: 10,
      context: { guid: GUID, layerZeroScanUrl },
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ArrivalTimeoutError);
    const timeout = err as ArrivalTimeoutError;
    expect(timeout.guid).toBe(GUID);
    expect(timeout.layerZeroScanUrl).toBe(layerZeroScanUrl);
    expect(timeout.message).toContain(GUID);
    expect(timeout.message).toContain(layerZeroScanUrl);
    expect(timeout.message).toContain("in flight");
  });
});
