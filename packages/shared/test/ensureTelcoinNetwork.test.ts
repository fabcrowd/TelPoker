import { describe, expect, it } from "vitest";
import type { EIP1193Provider } from "viem";
import { ensureTelcoinNetwork, UserRejectedError, WalletRequestPendingError } from "../src/wallet/ensureTelcoinNetwork.js";
import { testConfig } from "./helpers.js";

type Call = { method: string; params?: unknown[] };

function fakeProvider(chainId: string, handlers: Record<string, (n: number) => unknown> = {}) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const provider = {
    request: async (args: Call) => {
      calls.push(args);
      counts[args.method] = (counts[args.method] ?? 0) + 1;
      if (args.method === "eth_chainId") return chainId;
      const h = handlers[args.method];
      if (h) return h(counts[args.method]!);
      return null;
    },
  } as unknown as EIP1193Provider;
  return { provider, calls };
}

const net = testConfig.network;

describe("ensureTelcoinNetwork", () => {
  it("returns already when on the chain", async () => {
    const { provider, calls } = fakeProvider("0x7e1");
    expect(await ensureTelcoinNetwork(provider, net)).toBe("already");
    expect(calls.map((c) => c.method)).toEqual(["eth_chainId"]);
  });

  it("switches when the chain is known", async () => {
    const { provider, calls } = fakeProvider("0x1");
    expect(await ensureTelcoinNetwork(provider, net)).toBe("switched");
    expect(calls[1]).toEqual({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7e1" }] });
  });

  it("adds then switches on 4902", async () => {
    const { provider, calls } = fakeProvider("0x1", {
      wallet_switchEthereumChain: (n) => {
        if (n === 1) throw Object.assign(new Error("unrecognized"), { code: 4902 });
        return null;
      },
    });
    expect(await ensureTelcoinNetwork(provider, net)).toBe("added");
    expect(calls.map((c) => c.method)).toEqual([
      "eth_chainId",
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
      "wallet_switchEthereumChain",
    ]);
    const add = (calls[2]!.params as Record<string, unknown>[])[0]!;
    expect(add.chainId).toBe("0x7e1");
    expect((add.nativeCurrency as { decimals: number }).decimals).toBe(18);
    expect(add.rpcUrls).toEqual(["https://rpc.adiri.tel"]);
    expect(add.chainName).toBe(net.chainName);
  });

  it("handles the nested MetaMask mobile 4902 code", async () => {
    const { provider } = fakeProvider("0x1", {
      wallet_switchEthereumChain: (n) => {
        if (n === 1) throw { code: -32603, data: { originalError: { code: 4902 } } };
        return null;
      },
    });
    expect(await ensureTelcoinNetwork(provider, net)).toBe("added");
  });

  it("throws a typed error on user rejection", async () => {
    const { provider } = fakeProvider("0x1", {
      wallet_switchEthereumChain: () => {
        throw Object.assign(new Error("rejected"), { code: 4001 });
      },
    });
    await expect(ensureTelcoinNetwork(provider, net)).rejects.toBeInstanceOf(UserRejectedError);
  });

  it("treats a nested 4001 as a user rejection", async () => {
    const { provider } = fakeProvider("0x1", {
      wallet_switchEthereumChain: () => {
        throw { code: -32603, data: { originalError: { code: 4001 } } };
      },
    });
    await expect(ensureTelcoinNetwork(provider, net)).rejects.toBeInstanceOf(UserRejectedError);
  });

  it("maps -32002 to WalletRequestPendingError", async () => {
    const { provider } = fakeProvider("0x1", {
      wallet_switchEthereumChain: () => {
        throw Object.assign(new Error("already pending"), { code: -32002 });
      },
    });
    await expect(ensureTelcoinNetwork(provider, net)).rejects.toBeInstanceOf(WalletRequestPendingError);
  });

  it("throws a typed error when the add is rejected", async () => {
    const { provider } = fakeProvider("0x1", {
      wallet_switchEthereumChain: () => {
        throw { code: 4902 };
      },
      wallet_addEthereumChain: () => {
        throw { code: 4001 };
      },
    });
    await expect(ensureTelcoinNetwork(provider, net)).rejects.toBeInstanceOf(UserRejectedError);
  });
});
