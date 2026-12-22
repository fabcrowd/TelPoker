import { zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  createSessionKey,
  promotePendingKey,
  finishCandidate,
  hasFreshPendingKey,
  refreshStoredKey,
  PENDING_NOTICE_WINDOW_MS,
  pendingKeyStorageKey,
  PENDING_KEY_MAX_AGE_MS,
  decideSessionKey,
  loadSessionKey,
  needsRenewal,
  sessionKeyStorageKey,
  type KeyStore,
} from "./sessionKey";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const VAULT = "0x2222222222222222222222222222222222222222" as const;

function memoryStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k), get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null };
}

describe("session key storage", () => {
  it("is scoped by owner, chain and vault", () => {
    const store = memoryStore();
    const key = createSessionKey(store, OWNER, 2017, VAULT);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBeNull();
    expect(promotePendingKey(store, OWNER, 2017, VAULT, privateKeyToAccount(key).address)).toBe(key);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(key);
    expect(loadSessionKey(store, OWNER, 731, VAULT)).toBeNull();
    expect(loadSessionKey(store, OWNER, 2017, "0x3333333333333333333333333333333333333333")).toBeNull();
    expect(sessionKeyStorageKey(OWNER, 2017, VAULT)).toContain("2017");
  });

  it("ignores a corrupt stored value", () => {
    const store = memoryStore();
    store.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), "not a key");
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBeNull();
    expect(store.map.has(sessionKeyStorageKey(OWNER, 2017, VAULT))).toBe(false);
  });
});

describe("pending candidate keys", () => {
  const oldKey = generatePrivateKey();
  const oldAddress = privateKeyToAccount(oldKey).address;
  const seeded = () => {
    const store = memoryStore();
    store.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), oldKey);
    return store;
  };
  const pendingCount = (store: ReturnType<typeof memoryStore>) => [...store.map.keys()].filter((k) => k.includes(":pending:")).length;
  const addr = (k: `0x${string}`) => privateKeyToAccount(k).address;

  it("a rejected prompt deletes the candidate and keeps the old key", () => {
    const store = seeded();
    const candidate = createSessionKey(store, OWNER, 2017, VAULT);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(oldKey);
    expect(finishCandidate(store, OWNER, 2017, VAULT, candidate, "rejected", oldAddress)).toEqual({ pending: false, silent: false });
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(oldKey);
    expect(pendingCount(store)).toBe(0);
  });

  it("a receipt with status 0 deletes the candidate", () => {
    const store = seeded();
    const candidate = createSessionKey(store, OWNER, 2017, VAULT);
    finishCandidate(store, OWNER, 2017, VAULT, candidate, "failed", oldAddress);
    expect(pendingCount(store)).toBe(0);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(oldKey);
  });

  it("a confirmed authorization that the chain shows promotes the candidate", () => {
    const store = seeded();
    const candidate = createSessionKey(store, OWNER, 2017, VAULT);
    expect(finishCandidate(store, OWNER, 2017, VAULT, candidate, "included", addr(candidate))).toEqual({ pending: false, silent: false });
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(candidate);
    expect(pendingCount(store)).toBe(0);
  });

  it("a timeout keeps the candidate pending, and a later refresh promotes it once the chain shows it", () => {
    const store = seeded();
    const candidate = createSessionKey(store, OWNER, 2017, VAULT);
    expect(finishCandidate(store, OWNER, 2017, VAULT, candidate, "unknown", oldAddress)).toMatchObject({ pending: true });
    expect(finishCandidate(store, OWNER, 2017, VAULT, candidate, "unknown", null)).toMatchObject({ pending: true });
    expect(pendingCount(store)).toBe(1);
    expect(promotePendingKey(store, OWNER, 2017, VAULT, oldAddress)).toBe(oldKey);
    expect(pendingCount(store)).toBe(1);
    expect(promotePendingKey(store, OWNER, 2017, VAULT, addr(candidate))).toBe(candidate);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(candidate);
    expect(pendingCount(store)).toBe(0);
  });

  it("deletes a pending candidate older than 24 hours that the chain never showed, and keeps a younger one", () => {
    const store = seeded();
    const t0 = 1_800_000_000_000;
    const stale = createSessionKey(store, OWNER, 2017, VAULT, t0);
    const fresh = createSessionKey(store, OWNER, 2017, VAULT, t0 + PENDING_KEY_MAX_AGE_MS);
    promotePendingKey(store, OWNER, 2017, VAULT, oldAddress, t0 + PENDING_KEY_MAX_AGE_MS + 1);
    expect(store.map.has(pendingKeyStorageKey(OWNER, 2017, VAULT, addr(stale)))).toBe(false);
    expect(store.map.has(pendingKeyStorageKey(OWNER, 2017, VAULT, addr(fresh)))).toBe(true);
  });

  it("two tabs on one store: each settles only its own candidate, and the refresh promotes whichever the chain shows", () => {
    const store = seeded();
    const tabA = createSessionKey(store, OWNER, 2017, VAULT);
    const tabB = createSessionKey(store, OWNER, 2017, VAULT);
    expect(pendingCount(store)).toBe(2);
    // Tab A's prompt is rejected: only A's candidate goes.
    finishCandidate(store, OWNER, 2017, VAULT, tabA, "rejected", oldAddress);
    expect(pendingCount(store)).toBe(1);
    expect(store.map.has(pendingKeyStorageKey(OWNER, 2017, VAULT, addr(tabB)))).toBe(true);
    // Tab B's transaction landed: the chain shows B.
    expect(promotePendingKey(store, OWNER, 2017, VAULT, addr(tabB))).toBe(tabB);
    expect(pendingCount(store)).toBe(0);
  });
});

describe("decideSessionKey", () => {
  const stored = generatePrivateKey();
  const address = privateKeyToAccount(stored).address;
  const now = 1_000;

  it("first deposit when the chain knows no key", () => {
    expect(decideSessionKey({ stored: null, onChainKey: zeroAddress, onChainExpiry: 0n, nowSeconds: now })).toBe("first-time");
  });

  it("ready when the stored key is the chain's key and not expired", () => {
    const d = decideSessionKey({ stored, onChainKey: address, onChainExpiry: 2_000n, nowSeconds: now });
    expect(d).toBe("ready");
    expect(needsRenewal(d)).toBe(false);
  });

  it("asks for renewal when the key is missing, expired or different", () => {
    const missing = decideSessionKey({ stored: null, onChainKey: address, onChainExpiry: 2_000n, nowSeconds: now });
    const expired = decideSessionKey({ stored, onChainKey: address, onChainExpiry: 1_000n, nowSeconds: now });
    const other = privateKeyToAccount(generatePrivateKey()).address;
    const mismatch = decideSessionKey({ stored, onChainKey: other, onChainExpiry: 2_000n, nowSeconds: now });
    expect([missing, expired, mismatch]).toEqual(["missing", "expired", "mismatch"]);
    for (const d of [missing, expired, mismatch]) expect(needsRenewal(d)).toBe(true);
  });
});

describe("invalid stored keys never throw", () => {
  const ZERO = `0x${"00".repeat(32)}` as const;
  const ABOVE_ORDER = `0x${"ff".repeat(32)}` as const;
  const good = generatePrivateKey();
  const goodAddress = privateKeyToAccount(good).address;
  const pendingSlot = (key: string) => `tp-session-key:2017:${VAULT.toLowerCase()}:${OWNER.toLowerCase()}:pending:${"0x" + "ab".repeat(20)}`;

  it("deletes an all-zero or out-of-range pending key and a pending slot with bad JSON, and promotes nothing", () => {
    for (const raw of [JSON.stringify({ key: ZERO, at: 1 }), JSON.stringify({ key: ABOVE_ORDER, at: 1 }), "{not json"]) {
      const store = memoryStore();
      store.setItem(pendingSlot(raw), raw);
      expect(() => promotePendingKey(store, OWNER, 2017, VAULT, goodAddress)).not.toThrow();
      expect(promotePendingKey(store, OWNER, 2017, VAULT, goodAddress)).toBeNull();
      expect(store.map.has(pendingSlot(raw))).toBe(false);
    }
  });

  it("treats an all-zero or out-of-range real entry as missing and deletes it", () => {
    for (const bad of [ZERO, ABOVE_ORDER]) {
      const store = memoryStore();
      store.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), bad);
      expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBeNull();
      expect(store.map.has(sessionKeyStorageKey(OWNER, 2017, VAULT))).toBe(false);
      const decision = decideSessionKey({ stored: loadSessionKey(store, OWNER, 2017, VAULT), onChainKey: goodAddress, onChainExpiry: 9_999_999_999n, nowSeconds: 1 });
      expect(decision).toBe("missing");
    }
  });

  it("decideSessionKey itself reports mismatch for an invalid stored key instead of throwing", () => {
    expect(decideSessionKey({ stored: ZERO, onChainKey: goodAddress, onChainExpiry: 9_999_999_999n, nowSeconds: 1 })).toBe("mismatch");
  });
});

describe("pending entries with bad shapes, and the refresh step", () => {
  const good = generatePrivateKey();
  const goodAddress = privateKeyToAccount(good).address;
  const slot = (n: string) => `tp-session-key:2017:${VAULT.toLowerCase()}:${OWNER.toLowerCase()}:pending:0x${n.repeat(20)}`;

  it("removes a pending entry with a missing timestamp or a non-string key, and the valid real key survives next to them", () => {
    const store = memoryStore();
    store.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), good);
    store.setItem(slot("aa"), JSON.stringify({ key: good }));
    store.setItem(slot("bb"), JSON.stringify({ key: 12345, at: 1 }));
    expect(refreshStoredKey(store, OWNER, 2017, VAULT, goodAddress)).toBe(good);
    expect(loadSessionKey(store, OWNER, 2017, VAULT)).toBe(good);
    expect(store.map.has(slot("aa"))).toBe(false);
    expect(store.map.has(slot("bb"))).toBe(false);
  });

  it("falls back to the real entry loaded before the promote step when promoting throws", () => {
    const store = memoryStore();
    const candidate = createSessionKey(store, OWNER, 2017, VAULT);
    store.setItem(sessionKeyStorageKey(OWNER, 2017, VAULT), good);
    const failing: typeof store = Object.assign(Object.create(store), {
      map: store.map,
      getItem: store.getItem,
      removeItem: store.removeItem,
      key: store.key,
      setItem: (k: string, v: string) => {
        if (k === sessionKeyStorageKey(OWNER, 2017, VAULT)) throw new Error("quota");
        store.setItem(k, v);
      },
    });
    Object.defineProperty(failing, "length", { get: () => store.length });
    expect(refreshStoredKey(failing, OWNER, 2017, VAULT, privateKeyToAccount(candidate).address)).toBe(good);
  });

  it("reports a fresh pending candidate for 5 minutes only", () => {
    const store = memoryStore();
    const t0 = 1_800_000_000_000;
    createSessionKey(store, OWNER, 2017, VAULT, t0);
    expect(hasFreshPendingKey(store, OWNER, 2017, VAULT, t0 + 1000)).toBe(true);
    expect(hasFreshPendingKey(store, OWNER, 2017, VAULT, t0 + PENDING_NOTICE_WINDOW_MS + 1)).toBe(false);
    expect(hasFreshPendingKey(memoryStore(), OWNER, 2017, VAULT, t0)).toBe(false);
  });
});
