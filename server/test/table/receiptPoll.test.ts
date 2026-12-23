import { afterEach, describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, parseTransaction, recoverTransactionAddress, type Hex } from "viem";
import { loadConfig } from "../../src/config";
import { createChainAdapter } from "../../src/table/chain";
import { pollReceipt } from "../../src/table/receiptPoll";
import { Relayer, type TxFields } from "../../src/table/relayer";
import { HaltedError, type ActCall } from "../../src/table/types";
import { chainFor, createViemTransport } from "../../src/table/viemTransport";
import { BLOCK_TIMESTAMP, FakeRpc, type RpcAnswer } from "./fakeRpc";

const TO = "0x00000000000000000000000000000000000000a1" as const;

/** A poll on a clock that only sleeping moves. `answers` are used up in order; the last one repeats. */
function scripted(answers: (string | null | Error)[], timeoutMs = 60_000): { done: Promise<string>; slept: number[] } {
  let clock = 0;
  let at = 0;
  const slept: number[] = [];
  const done = pollReceipt<string>({
    read: async () => {
      const answer = answers[Math.min(at++, answers.length - 1)] as string | null | Error;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    pollMs: 250,
    timeoutMs,
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
  });
  return { done, slept };
}

describe("pollReceipt", () => {
  it("asks at once and then every pollMs", async () => {
    const { done, slept } = scripted([null, null, null, "receipt"]);
    await expect(done).resolves.toBe("receipt");
    expect(slept).toEqual([250, 250, 250]);
  });

  it("goes on after errors, doubling the interval up to 2 s, and recovers at the next good answer", async () => {
    const limited = new Error("429 Too Many Requests");
    const { done, slept } = scripted([limited, limited, limited, limited, limited, null, null, "receipt"]);
    await expect(done).resolves.toBe("receipt");
    expect(slept).toEqual([500, 1_000, 2_000, 2_000, 2_000, 250, 250]);
  });

  it("rejects at the timeout and not later, naming the last error", async () => {
    const { done, slept } = scripted([null, new Error("socket hang up")], 3_000);
    await expect(done).rejects.toThrow("no receipt after 3000 ms; the last poll failed: socket hang up");
    expect(slept.reduce((a, b) => a + b, 0)).toBe(3_000);
  });
});

describe("the real transport", () => {
  let rpc: FakeRpc | null = null;
  afterEach(() => rpc?.stop());

  const open = async (options: { receiptTimeoutMs?: number } = {}): Promise<{ node: FakeRpc; relayer: Relayer; address: string }> => {
    const node = (rpc = await new FakeRpc().start());
    const key = generatePrivateKey();
    const { transport } = createViemTransport({ chain: chainFor({ chainId: 2017, chainName: "fake" } as never, node.url), rpcUrl: node.url, privateKey: key, pollMs: 100 });
    return { node, relayer: await Relayer.create({ transport, expectedChainId: 2017, ...options }), address: privateKeyToAccount(key).address };
  };
  /** The first polls get these answers, one each. */
  const receiptAnswers = (node: FakeRpc, answers: RpcAnswer[]): void => {
    node.override = (call) => (call.method === "eth_getTransactionReceipt" ? answers.shift() : undefined);
  };

  it("does not halt on a rate limit, a server error or a missing receipt while polling", async () => {
    const { node, relayer } = await open();
    receiptAnswers(node, [{ result: null }, { http: 429 }, { error: { code: -32005, message: "limit exceeded" } }, { http: 503 }]);
    const receipt = await relayer.submit("act", TO, "0x01");
    expect(receipt).toMatchObject({ status: "success", blockTimestamp: BLOCK_TIMESTAMP });
    expect(relayer.halted).toBeNull();
    expect(node.count("eth_getTransactionReceipt")).toBe(5);
  }, 15_000);

  it("still halts when the receipt never comes", async () => {
    const { node, relayer } = await open({ receiptTimeoutMs: 400 });
    node.override = (call) => (call.method === "eth_getTransactionReceipt" ? { http: 429 } : undefined);
    await expect(relayer.submit("act", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(relayer.halted).toContain("no receipt after 400 ms");
  });

  it("returns the receipt without a timestamp when its block cannot be read", async () => {
    const { node, relayer } = await open();
    node.override = (call) => (call.method === "eth_getBlockByNumber" ? { result: null } : undefined);
    // Fees come from the block too, and the first reading was taken before the override.
    expect((await relayer.submit("act", TO, "0x01")).blockTimestamp).toBeNull();
    expect(relayer.halted).toBeNull();
  });

  it("sends a burst one request at a time, each signed for the configured chain with the next nonce", async () => {
    const { node, relayer, address } = await open();
    const from = node.requests.length;
    await relayer.submitBurst([
      { kind: "sweepRake", to: TO, data: "0x01", handId: null },
      { kind: "claimHandFees", to: TO, data: "0x02", handId: null },
    ]);
    expect(node.requests.slice(from).filter((r) => r.includes("eth_sendRawTransaction"))).toEqual([["eth_sendRawTransaction"], ["eth_sendRawTransaction"]]);
    const parsed = node.raw.map((raw) => parseTransaction(raw));
    expect(parsed.map((p) => [p.chainId, p.nonce ?? 0, p.data])).toEqual([[2017, 0, "0x01"], [2017, 1, "0x02"]]);
    expect(await recoverTransactionAddress({ serializedTransaction: node.raw[0] as never })).toBe(address);
    // Both receipts name the same block: it is read once.
    expect(node.requests.slice(from).filter((r) => r[0] === "eth_getBlockByNumber")).toHaveLength(1);
  });

  /** The real transport against the fake node, with the read client's backoff shortened. */
  const quick = async (): Promise<{ node: FakeRpc } & ReturnType<typeof createViemTransport>> => {
    const node = (rpc = await new FakeRpc().start());
    const chain = chainFor({ chainId: 2017, chainName: "fake" } as never, node.url);
    return { node, ...createViemTransport({ chain, rpcUrl: node.url, privateKey: generatePrivateKey(), readRetryDelayMs: 10 }) };
  };

  it("retries a read through an outage longer than viem's default retries", async () => {
    const { node, publicClient } = await quick();
    let failures = 6;
    node.override = () => (failures-- > 0 ? { http: 503 } : undefined);
    await expect(publicClient.getChainId()).resolves.toBe(2017);
    expect(node.count("eth_chainId")).toBe(7);
  });

  it("gives up on a read after six retries, and never retries a send or a revert", async () => {
    const { node, publicClient, transport } = await quick();
    node.override = () => ({ http: 503 });
    await expect(publicClient.getChainId()).rejects.toThrow();
    expect(node.count("eth_chainId")).toBe(7);
    await expect(transport.send("0x01")).rejects.toThrow();
    expect(node.count("eth_sendRawTransaction")).toBe(1);
    node.override = () => ({ error: { code: 3, message: "execution reverted" } });
    await expect(publicClient.call({ to: TO, data: "0x01" })).rejects.toThrow();
    expect(node.count("eth_call")).toBe(1);
  });

  it("simulates a player's call with viem's default retries, while the table loop's reads keep the long ones", async () => {
    const { node, publicClient } = await quick();
    const chain = createChainAdapter({ publicClient, relayer: {} as never, relayerAddress: TO, handLedger: TO, playerVault: TO, chainId: 2017 });
    node.override = () => ({ http: 503 });
    const call: ActCall = { kind: "act", handId: 5n, seq: 0, action: 2, amount: 0n, deadline: 2_000_000_000n, signature: `0x${"11".repeat(65)}` };
    await expect(chain.simulate(call)).rejects.toThrow();
    expect(node.count("eth_call")).toBe(4);
    await expect(chain.blockNumber()).rejects.toThrow();
    expect(node.count("eth_blockNumber")).toBe(7);
  });

  it("hands viem the production retry values: six from 1 s for the table loop, its defaults for players", () => {
    const url = "http://127.0.0.1:1";
    const chain = chainFor({ chainId: 2017, chainName: "fake" } as never, url);
    const { publicClient } = createViemTransport({ chain, rpcUrl: url, privateKey: generatePrivateKey() });
    expect(publicClient.transport).toMatchObject({ retryCount: 6, retryDelay: 1_000 });
    expect(publicClient.forPlayers?.transport).toMatchObject({ retryCount: 3, retryDelay: 150 });
  });

  it("reads the latest and the pending nonce of its own key", async () => {
    const node = (rpc = await new FakeRpc().start());
    const key = generatePrivateKey();
    const { transport } = createViemTransport({ chain: chainFor({ chainId: 2017, chainName: "fake" } as never, node.url), rpcUrl: node.url, privateKey: key });
    node.override = (call) => (call.method === "eth_getTransactionCount" ? { result: call.params[1] === "pending" ? "0x7" : "0x5" } : undefined);
    expect(await transport.nonceState()).toEqual({ latest: 5, pending: 7 });
    expect(node.calls.map((c) => (c.params[0] as string).toLowerCase())).toEqual(Array(2).fill(privateKeyToAccount(key).address.toLowerCase()));
  });

  it("rejects a send the node refused, and never sends one twice", async () => {
    const node = (rpc = await new FakeRpc().start());
    const { transport } = createViemTransport({ chain: chainFor({ chainId: 2017, chainName: "fake" } as never, node.url), rpcUrl: node.url, privateKey: generatePrivateKey() });
    const tx = (nonce: number): TxFields => ({ to: TO, data: "0x01", gas: 21_000n, nonce, maxFeePerGas: 9n, maxPriorityFeePerGas: 1n });
    const raws: Hex[] = [await transport.sign(tx(0)), await transport.sign(tx(1))];
    node.override = (call) => (call.params[0] === raws[1] ? { error: { code: -32000, message: "nonce too low" } } : undefined);
    expect(await transport.send(raws[0] as Hex)).toBe(keccak256(raws[0] as Hex));
    await expect(transport.send(raws[1] as Hex)).rejects.toThrow("nonce too low");
    expect(node.count("eth_sendRawTransaction")).toBe(2);
  });
});

describe("TABLE_POLL_SECONDS", () => {
  const load = (seconds?: string): number | undefined =>
    loadConfig({
      DATABASE_URL: "pglite:memory", WEB_ORIGIN: "http://localhost:3000", TELCOIN_NETWORK: "adiri", TABLE_IDS: "1",
      HAND_LEDGER_ADDRESS: TO, PLAYER_VAULT_ADDRESS: TO, COMPLIANCE_REGISTRY_ADDRESS: TO, RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
      TABLE_POLL_SECONDS: seconds,
    }).table?.pollMs;

  it("defaults to a quarter second, takes fractions and refuses less than 0.1", () => {
    expect(load()).toBe(250);
    expect(load("0.1")).toBe(100);
    expect(load("2")).toBe(2_000);
    expect(() => load("0.05")).toThrow("TABLE_POLL_SECONDS");
  });
});
