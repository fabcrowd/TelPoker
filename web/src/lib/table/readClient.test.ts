import { handLedgerAbi } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, numberToHex, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { postedCommitments } from "./chain";
import { CONFIG, LEDGER } from "./fixtures";
import { chooseReader, networkForChain, publicChain, publicHasContracts, rpcReader } from "./readClient";

const wallet: Eip1193Provider = { request: async () => null };

describe("networkForChain", () => {
  it("finds the Adiri preset by the chain id the table service reports and nothing for an unknown id", () => {
    expect(networkForChain(2017)?.chainId).toBe(2017);
    expect(networkForChain(1)).toBeNull();
  });
});

describe("chooseReader", () => {
  it("real chain with the wallet on the table chain: the public reader, not the wallet's stale block tracker", () => {
    const reader = chooseReader(wallet, true, 2017, true);
    expect(reader).not.toBe(wallet);
    expect(reader).not.toBeNull();
  });

  it("local fork (the public RPC has no table contracts) with the wallet on the table chain: the wallet", () => {
    expect(chooseReader(wallet, true, 2017, false)).toBe(wallet);
  });

  it("not yet known whether the chain is public: the wallet serves while it is on the table chain", () => {
    expect(chooseReader(wallet, true, 2017, null)).toBe(wallet);
  });

  it("wallet on another chain: the public reader, on a real chain or a fork", () => {
    for (const known of [true, false, null]) {
      const reader = chooseReader(wallet, false, 2017, known);
      expect(reader).not.toBe(wallet);
      expect(reader).not.toBeNull();
    }
  });

  it("uses the public reader with no wallet at all", () => {
    expect(chooseReader(null, false, 2017)).not.toBeNull();
  });

  it("falls back to the wallet for a chain that has no preset", () => {
    expect(chooseReader(wallet, false, 1)).toBe(wallet);
    expect(chooseReader(wallet, true, 1, true)).toBe(wallet);
    expect(chooseReader(null, false, 1)).toBeNull();
  });

  it("builds a public chain context for pages with no wallet", () => {
    expect(publicChain(CONFIG)?.config).toBe(CONFIG);
    expect(publicChain({ ...CONFIG, chainId: 1 })).toBeNull();
  });
});

describe("publicHasContracts", () => {
  const answer = (code: string) => (async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: code }))) as unknown as typeof fetch;

  it("is true when the public endpoint has code at the hand ledger, false when it has none (a local fork)", async () => {
    expect(await publicHasContracts(CONFIG, answer("0x6080"))).toBe(true);
    expect(await publicHasContracts(CONFIG, answer("0x"))).toBe(false);
  });

  it("is unknown when the endpoint cannot be read or the chain has no preset", async () => {
    expect(await publicHasContracts(CONFIG, (async () => new Response("no", { status: 503 })) as unknown as typeof fetch)).toBeNull();
    expect(await publicHasContracts({ ...CONFIG, chainId: 1 })).toBeNull();
  });
});

describe("rpcReader", () => {
  it("posts JSON-RPC and returns the result", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x7e1" })));
    const reader = rpcReader("https://rpc.example", fetcher as unknown as typeof fetch);
    await expect(reader.request({ method: "eth_chainId" })).resolves.toBe("0x7e1");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses to send transactions, signatures or wallet calls", async () => {
    const fetcher = vi.fn();
    const reader = rpcReader("https://rpc.example", fetcher as unknown as typeof fetch);
    for (const method of ["eth_sendTransaction", "personal_sign", "wallet_switchEthereumChain"]) {
      await expect(reader.request({ method })).rejects.toThrow(/read-only/);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("surfaces an error reply and an HTTP failure", async () => {
    const bad = rpcReader("https://rpc.example", (async () => new Response(JSON.stringify({ error: { message: "range too large" } }))) as unknown as typeof fetch);
    await expect(bad.request({ method: "eth_getLogs" })).rejects.toThrow("range too large");
    const down = rpcReader("https://rpc.example", (async () => new Response("no", { status: 503 })) as unknown as typeof fetch);
    await expect(down.request({ method: "eth_chainId" })).rejects.toThrow("503");
  });
});

describe("the bounded log window", () => {
  function reader(head: bigint, failOn?: string) {
    const logs: { fromBlock: string; toBlock: string }[] = [];
    const methods: string[] = [];
    const provider: Eip1193Provider = {
      async request({ method, params }) {
        methods.push(method);
        if (method === failOn) throw new Error("rpc down");
        if (method === "eth_blockNumber") return numberToHex(head);
        if (method === "eth_getLogs") {
          logs.push((params as [{ fromBlock: string; toBlock: string }])[0]);
          return [];
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    return { provider, logs, methods };
  }

  it("reads the window just behind the head with one call to the head and one to the logs, and nothing per block", async () => {
    const { provider, logs, methods } = reader(900_000n);
    expect(await postedCommitments({ provider, reader: provider, config: CONFIG }, 7n)).toBeNull();
    expect(logs).toEqual([{ address: LEDGER, topics: expect.any(Array), fromBlock: numberToHex(895_000n), toBlock: numberToHex(900_000n) }]);
    expect(methods).toEqual(["eth_blockNumber", "eth_getLogs"]);
  });

  it("clamps the start at block zero on a young chain", async () => {
    const { provider, logs } = reader(1_200n);
    await postedCommitments({ provider, reader: provider, config: CONFIG }, 1n);
    expect(logs[0]).toMatchObject({ fromBlock: "0x0", toBlock: numberToHex(1_200n) });
  });

  it("a read that throws is an error for the caller to report as unreadable, not an empty result", async () => {
    const { provider } = reader(900_000n, "eth_getLogs");
    await expect(postedCommitments({ provider, reader: provider, config: CONFIG }, 7n)).rejects.toThrow("rpc down");
  });
});

describe("read-only reader allow-list", () => {
  it("refuses signing and sending methods, and passes the read methods the page uses", async () => {
    const { rpcReader, READ_METHODS } = await import("./readClient");
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ result: "0x1" }), { status: 200 })) as unknown as typeof fetch;
    const reader = rpcReader("http://rpc.example", fetcher);
    for (const method of ["eth_sendRawTransaction", "eth_sign", "eth_signTypedData_v4", "eth_sendTransaction", "personal_sign", "wallet_switchEthereumChain", "eth_accounts"]) {
      await expect(reader.request({ method })).rejects.toThrow(/does not send/);
    }
    expect(fetcher).not.toHaveBeenCalled();
    for (const method of READ_METHODS) await expect(reader.request({ method })).resolves.toBe("0x1");
  });

  it("passes a gas estimate, which signs and sends nothing, and still refuses to send", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ result: "0x13336" }), { status: 200 }));
    const reader = rpcReader("http://rpc.example", fetcher as unknown as typeof fetch);
    await expect(reader.request({ method: "eth_estimateGas", params: [{}] })).resolves.toBe("0x13336");
    await expect(reader.request({ method: "eth_sendTransaction" })).rejects.toThrow(/does not send/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
