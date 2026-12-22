// A local JSON-RPC server that counts what the real transport and adapter ask for. Test-only; single calls and batches.
import { createServer, type Server } from "node:http";
import { keccak256, type Hex } from "viem";

export type RpcAnswer = { result: unknown } | { error: { code: number; message: string; data?: Hex } } | { http: number };

export interface RpcCall {
  method: string;
  params: readonly unknown[];
}

export const BLOCK_TIMESTAMP = 1_800_000_000;
const quantity = (n: number | bigint): Hex => `0x${n.toString(16)}`;
const HASH: Hex = `0x${"cd".repeat(32)}`;
const ADDRESS: Hex = "0x00000000000000000000000000000000000000a1";

export class FakeRpc {
  readonly calls: RpcCall[] = [];
  /** The methods of each HTTP request, in order: a batch is one entry with several methods. */
  readonly requests: string[][] = [];
  readonly raw: Hex[] = [];
  /** Answers a call instead of the default; undefined falls through to the default. */
  override: (call: RpcCall) => RpcAnswer | undefined = () => undefined;
  logs: unknown[] = [];
  #server: Server | null = null;
  url = "";

  async start(): Promise<this> {
    this.#server = createServer((req, res) => {
      let text = "";
      req.on("data", (chunk) => (text += chunk));
      req.on("end", () => {
        const body = JSON.parse(text) as { id: number; method: string; params?: unknown[] } | { id: number; method: string; params?: unknown[] }[];
        const list = Array.isArray(body) ? body : [body];
        this.requests.push(list.map((c) => c.method));
        const answers = list.map((c) => {
          const call = { method: c.method, params: c.params ?? [] };
          this.calls.push(call);
          return { id: c.id, answer: this.override(call) ?? this.#default(call) };
        });
        const failed = answers.map((a) => a.answer).find((a) => "http" in a);
        if (failed !== undefined && "http" in failed) {
          res.writeHead(failed.http).end("refused");
          return;
        }
        const out = answers.map(({ id, answer }) => ({ jsonrpc: "2.0", id, ...answer }));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(body) ? out : out[0]));
      });
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, "127.0.0.1", resolve));
    const address = this.#server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    this.url = `http://127.0.0.1:${address.port}`;
    return this;
  }

  stop(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
  }

  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  receipt(hash: unknown): object {
    return {
      transactionHash: hash, transactionIndex: "0x0", blockHash: HASH, blockNumber: "0x10", from: ADDRESS, to: ADDRESS, contractAddress: null,
      cumulativeGasUsed: "0x5208", gasUsed: "0x5208", effectiveGasPrice: "0x7", logs: this.logs, logsBloom: `0x${"00".repeat(256)}`, status: "0x1", type: "0x2",
    };
  }

  #default(call: RpcCall): RpcAnswer {
    switch (call.method) {
      case "eth_chainId":
        return { result: quantity(2017) };
      case "eth_getTransactionCount":
        return { result: "0x0" };
      case "eth_blockNumber":
        return { result: "0x10" };
      case "eth_maxPriorityFeePerGas":
        return { result: "0x1" };
      case "eth_call":
        return { result: "0x" };
      case "eth_getBlockByNumber":
        return { result: { number: "0x10", hash: HASH, parentHash: HASH, timestamp: quantity(BLOCK_TIMESTAMP), baseFeePerGas: "0x7", gasLimit: "0x1c9c380", gasUsed: "0x0", transactions: [] } };
      case "eth_sendRawTransaction": {
        const raw = call.params[0] as Hex;
        this.raw.push(raw);
        return { result: keccak256(raw) };
      }
      case "eth_getTransactionReceipt":
        return { result: this.receipt(call.params[0]) };
      default:
        return { error: { code: -32601, message: `no ${call.method}` } };
    }
  }
}
