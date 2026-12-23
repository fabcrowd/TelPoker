import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableInfo } from "../../src/table/browser/newcomer/context.js";
import { hostedClaim, hostedFunding } from "../../src/table/browser/newcomer/hosted.js";
import { recover, STEP_LIMIT_MS } from "../../src/table/browser/newcomer/recovery.js";
import type { RunKeys } from "../../src/table/keys.js";
import { RunLog } from "../../src/table/chain.js";

const state = vi.hoisted(() => ({ configMissing: false, seatReads: 0 }));

vi.mock("../../src/launch/config.js", async (original) => {
  const real = await original<typeof import("../../src/launch/config.js")>();
  const loadLaunchConfig: typeof real.loadLaunchConfig = (file) => {
    const config = real.loadLaunchConfig(file);
    return state.configMissing ? { ...config, funding: { ...config.funding, faucetClaimWei: undefined } } : config;
  };
  return { ...real, loadLaunchConfig };
});
vi.mock("../../src/table/browser/chainView.js", async (original) => ({
  ...(await original<object>()),
  seatedAt: async () => {
    state.seatReads += 1;
    return { seated: true, seat: 3 };
  },
  seatLeaving: async () => true,
  lobbyOf: async () => 0n,
}));
vi.mock("../../src/table/chain.js", async (original) => ({
  ...(await original<object>()),
  makeActor: async () => ({
    signer: { address: `0x${"ab".repeat(20)}`, guard: (fn: () => unknown) => fn(), publicClient: { getTransactionCount: async () => 0, getBalance: async () => 0n } },
    rig: { refreshFees: async () => undefined, feeFields: () => ({ maxFeePerGas: 1n }) },
  }),
}));
vi.mock("../../src/table/fund.js", async (original) => ({ ...(await original<object>()), sweepBack: async () => [{ sweptWei: 0n }] }));

/** The launch config's claim is 1 test TEL. */
const CONFIGURED = 10n ** 18n;

beforeEach(() => {
  state.configMissing = false;
  state.seatReads = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function faucetNames(amountWei: bigint): void {
  const data = { enabled: true, amountWei: String(amountWei), available: true, claim: null };
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ success: true, data }) }));
}

describe.each([
  ["a walk without a claim", async () => (await hostedFunding("https://api.example")).wei],
  ["a --claim walk, whose refused claim is funded from the test wallet", () => hostedClaim("https://api.example")],
])("the site's claim amount for %s", (_, amount) => {
  it("is taken up to twice the launch config's", async () => {
    faucetNames(2n * CONFIGURED);
    expect(await amount()).toBe(2n * CONFIGURED);
  });

  it("is refused above that, naming both numbers", async () => {
    faucetNames(2n * CONFIGURED + 1n);
    await expect(amount()).rejects.toThrow(`the site names a claim of ${2n * CONFIGURED + 1n} wei, more than the ${2n * CONFIGURED} wei`);
  });

  it("has a fixed bound of 2 test TEL when the launch config names no amount", async () => {
    state.configMissing = true;
    faucetNames(2n * CONFIGURED);
    expect(await amount()).toBe(2n * CONFIGURED);
    faucetNames(2n * CONFIGURED + 1n);
    await expect(amount()).rejects.toThrow(`more than the ${2n * CONFIGURED} wei`);
  });
});

describe("the recovery of a seat that never frees", () => {
  it("ends the step at its deadline, names the table and the seat, and stops reading", async () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const keys = { players: [{ wallet: "0x1" }] } as unknown as RunKeys;
    const tables = [{ id: 2, reader: {} } as unknown as TableInfo];
    const done = recover({ mode: "fork", keys, wallets: [0], tables, returnTo: `0x${"cd".repeat(20)}`, log: new RunLog(), print: (line) => void lines.push(line) });
    await vi.advanceTimersByTimeAsync(STEP_LIMIT_MS.leave);
    expect(await done).toBe(false);
    expect(lines).toContainEqual(expect.stringMatching(/^recovery step failed: leave table 2 \(wallet 0\): .*seat 3 of table 2/));
    const reads = state.seatReads;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.seatReads).toBe(reads);
  });
});
