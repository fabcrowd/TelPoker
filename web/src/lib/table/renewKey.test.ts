import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chainMock = vi.hoisted(() => ({ sessionKeyOf: vi.fn(), authorizeCall: vi.fn() }));
vi.mock("./chain", () => chainMock);

import type { ChainContext } from "./chain";
import { KEY_BUSY_NOTICE, KEY_PENDING_NOTICE, KEY_REQUEST_TIMEOUT_MS, requestBusy, resetKeyRequestGuard, withCandidateKey } from "./renewKey";
import { loadSessionKey, sessionKeyStorageKey } from "./sessionKey";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const VAULT = "0x2222222222222222222222222222222222222222" as const;
const chain = { config: { chainId: 2017, contracts: { playerVault: VAULT } } } as unknown as ChainContext;
const oldKey = generatePrivateKey();
const oldAddress = privateKeyToAccount(oldKey).address;
const pending = (): string[] => Object.keys(localStorage).filter((k) => k.includes(":pending:"));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), oldKey);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("withCandidateKey", () => {
  it("included and shown by the chain: promotes the candidate", async () => {
    let candidate = "";
    chainMock.sessionKeyOf.mockImplementation(async () => ({ key: candidate, expiry: 1n }));
    const ok = await withCandidateKey(chain, OWNER, async (c) => { candidate = c; return "included"; });
    expect(ok).toBe(true);
    expect(loadSessionKey(localStorage, OWNER, 2017, VAULT) !== oldKey).toBe(true);
    expect(pending()).toHaveLength(0);
  });

  it("included but the chain read throws: keeps the candidate pending and tells the player", async () => {
    chainMock.sessionKeyOf.mockRejectedValue(new Error("rpc down"));
    const notify = vi.fn();
    await withCandidateKey(chain, OWNER, async () => "included", notify);
    expect(pending()).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith(KEY_PENDING_NOTICE);
    expect(loadSessionKey(localStorage, OWNER, 2017, VAULT)).toBe(oldKey);
  });

  it("run throws: keeps the candidate, rethrows nothing", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    await expect(withCandidateKey(chain, OWNER, async () => { throw new Error("boom"); })).resolves.toBe(false);
    expect(pending()).toHaveLength(1);
  });

  it("rejected: deletes the candidate and keeps the old key", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    await withCandidateKey(chain, OWNER, async () => "rejected");
    expect(pending()).toHaveLength(0);
    expect(loadSessionKey(localStorage, OWNER, 2017, VAULT)).toBe(oldKey);
  });

  it("a second request while one waits for the wallet makes no second candidate", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    let release: (o: "rejected") => void = () => undefined;
    const first = withCandidateKey(chain, OWNER, () => new Promise((r) => { release = r; }));
    const notify = vi.fn();
    expect(await withCandidateKey(chain, OWNER, async () => "included", notify)).toBe(false);
    expect(notify).toHaveBeenCalledWith(KEY_BUSY_NOTICE);
    expect(pending()).toHaveLength(1);
    release("rejected");
    await first;
    expect(pending()).toHaveLength(0);
  });

  it("included while the chain shows a different key: stays pending without a message", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    const notify = vi.fn();
    await withCandidateKey(chain, OWNER, async () => "included", notify);
    expect(notify).not.toHaveBeenCalled();
    expect(pending()).toHaveLength(1);
  });
});

describe("the key request guard", () => {
  it("is released after a normal finish and after a throw, without any reset", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    const notify = vi.fn();
    await withCandidateKey(chain, OWNER, async () => "rejected", notify);
    await withCandidateKey(chain, OWNER, async () => { throw new Error("boom"); }, notify);
    expect(await withCandidateKey(chain, OWNER, async () => "rejected", notify)).toBe(false);
    expect(notify).not.toHaveBeenCalledWith(KEY_BUSY_NOTICE);
  });

  it("a prompt that never resolves blocks a second request at 2 minutes and is taken over at 4 minutes; the deposit path shares the guard", async () => {
    chainMock.sessionKeyOf.mockResolvedValue({ key: oldAddress, expiry: 1n });
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z"));
    void withCandidateKey(chain, OWNER, () => new Promise(() => undefined));
    const notify = vi.fn();
    vi.setSystemTime(new Date("2026-12-21T12:02:00Z"));
    const deposit = vi.fn(async () => "rejected" as const);
    expect(await withCandidateKey(chain, OWNER, deposit, notify)).toBe(false);
    expect(notify).toHaveBeenCalledWith(KEY_BUSY_NOTICE);
    expect(deposit).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-21T12:04:00Z"));
    await withCandidateKey(chain, OWNER, deposit, notify);
    expect(deposit).toHaveBeenCalledTimes(1);
    // The abandoned request's candidate stays pending for the normal refresh; the new one rejected and is gone.
    expect(pending()).toHaveLength(1);
    resetKeyRequestGuard();
  });

  it("requestBusy follows the same 3 minute rule the cashier uses", () => {
    expect(requestBusy(null, 1000)).toBe(false);
    expect(requestBusy(0, KEY_REQUEST_TIMEOUT_MS - 1)).toBe(true);
    expect(requestBusy(0, KEY_REQUEST_TIMEOUT_MS + 1)).toBe(false);
  });
});
