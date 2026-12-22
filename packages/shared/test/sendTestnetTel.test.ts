import { describe, expect, it } from "vitest";
import type { EIP1193Provider } from "viem";
import { loadTelcoinNetwork } from "../src/config.js";
import { UserRejectedError } from "../src/wallet/ensureTelcoinNetwork.js";
import {
  InvalidRecipientError,
  InvalidTestnetAmountError,
  NoConnectedAccountError,
  sendTestnetTel,
  WalletOnWrongChainError,
  WrongNetworkError,
} from "../src/wallet/sendTestnetTel.js";

type Call = { method: string; params?: unknown[] };

interface FakeOptions {
  chainId?: string;
  accounts?: string[];
  sendError?: unknown;
}

function fakeProvider({ chainId = "0x7e1", accounts = [FROM], sendError }: FakeOptions = {}) {
  const calls: Call[] = [];
  const provider = {
    request: async (args: Call) => {
      calls.push(args);
      if (args.method === "eth_chainId") return chainId;
      if (args.method === "eth_accounts") return accounts;
      if (args.method === "eth_sendTransaction") {
        if (sendError) throw sendError;
        return "0xabc123";
      }
      return null;
    },
  } as unknown as EIP1193Provider;
  return { provider, calls };
}

const FROM = "0x6666666666666666666666666666666666666666";
const TO = "0x7777777777777777777777777777777777777777";
const adiri = loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" });
const mainnet = loadTelcoinNetwork({ TELCOIN_NETWORK: "mainnet" });
const sent = (calls: Call[]) => calls.filter((c) => c.method === "eth_sendTransaction");

describe("sendTestnetTel", () => {
  it("sends native TEL from the connected account and returns the hash", async () => {
    const { provider, calls } = fakeProvider();
    const hash = await sendTestnetTel(provider, adiri, { to: TO, amountWei: 10n ** 18n });
    expect(hash).toBe("0xabc123");
    expect(sent(calls)).toEqual([
      { method: "eth_sendTransaction", params: [{ from: FROM, to: TO, value: "0xde0b6b3a7640000" }] },
    ]);
  });

  it("sends an amount above 2^53 with no precision loss", async () => {
    const { provider, calls } = fakeProvider();
    const amountWei = 2n ** 53n + 1n;
    await sendTestnetTel(provider, adiri, { to: TO, amountWei });
    const tx = (sent(calls)[0]!.params![0]) as { value: string };
    expect(BigInt(tx.value)).toBe(amountWei);
    expect(tx.value).toBe("0x20000000000001");
  });

  it("refuses a network that is not Adiri", async () => {
    const { provider, calls } = fakeProvider({ chainId: "0x2db" });
    await expect(sendTestnetTel(provider, mainnet, { to: TO, amountWei: 1n })).rejects.toBeInstanceOf(WrongNetworkError);
    expect(sent(calls)).toHaveLength(0);
  });

  it.each([
    ["mainnet 731", "0x2db"],
    ["chain 1", "0x1"],
  ])("refuses and sends nothing when the wallet is on %s", async (_label, chainId) => {
    const { provider, calls } = fakeProvider({ chainId });
    await expect(sendTestnetTel(provider, adiri, { to: TO, amountWei: 1n })).rejects.toBeInstanceOf(WalletOnWrongChainError);
    expect(sent(calls)).toHaveLength(0);
  });

  it("reads the wallet chain immediately before sending", async () => {
    const { provider, calls } = fakeProvider();
    await sendTestnetTel(provider, adiri, { to: TO, amountWei: 1n });
    const methods = calls.map((c) => c.method);
    expect(methods.indexOf("eth_chainId")).toBeLessThan(methods.indexOf("eth_sendTransaction"));
  });

  it.each([
    ["not an address", "0x1234"],
    ["empty", ""],
    ["the zero address", "0x0000000000000000000000000000000000000000"],
  ])("refuses a recipient that is %s", async (_label, to) => {
    const { provider, calls } = fakeProvider();
    await expect(sendTestnetTel(provider, adiri, { to, amountWei: 1n })).rejects.toBeInstanceOf(InvalidRecipientError);
    expect(sent(calls)).toHaveLength(0);
  });

  it.each([0n, -1n])("refuses amount %s", async (amountWei) => {
    const { provider, calls } = fakeProvider();
    await expect(sendTestnetTel(provider, adiri, { to: TO, amountWei })).rejects.toBeInstanceOf(InvalidTestnetAmountError);
    expect(sent(calls)).toHaveLength(0);
  });

  it("refuses when the wallet has no connected account", async () => {
    const { provider, calls } = fakeProvider({ accounts: [] });
    await expect(sendTestnetTel(provider, adiri, { to: TO, amountWei: 1n })).rejects.toBeInstanceOf(NoConnectedAccountError);
    expect(sent(calls)).toHaveLength(0);
  });

  it("maps a wallet rejection (4001) to UserRejectedError", async () => {
    const { provider } = fakeProvider({ sendError: Object.assign(new Error("denied"), { code: 4001 }) });
    await expect(sendTestnetTel(provider, adiri, { to: TO, amountWei: 1n })).rejects.toBeInstanceOf(UserRejectedError);
  });

  it("rethrows other wallet errors unchanged", async () => {
    const boom = Object.assign(new Error("boom"), { code: -32000 });
    const { provider } = fakeProvider({ sendError: boom });
    await expect(sendTestnetTel(provider, adiri, { to: TO, amountWei: 1n })).rejects.toBe(boom);
  });
});
