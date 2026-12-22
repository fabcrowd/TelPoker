import { getAddress, type EIP1193Provider } from "viem";
import { describe, expect, it } from "vitest";
import { discoverWallets, INJECTED_RDNS, metaMaskDeepLink } from "../src/wallet/discoverWallets.js";
import { connectTelcoinWallet, ensureTelcoinNetwork, UserRejectedError, WalletNotConnectedError } from "../src/wallet/ensureTelcoinNetwork.js";
import { testConfig } from "./helpers.js";

const net = testConfig.network;
const ACCOUNT = "0x5aafc1f252d544f744d17a4e734afd6efc47ede4";

function provider(handle: (method: string) => unknown) {
  const methods: string[] = [];
  const p = {
    request: async ({ method }: { method: string }) => {
      methods.push(method);
      const r = handle(method);
      if (r instanceof Error) throw r;
      return r;
    },
  } as unknown as EIP1193Provider;
  return { p, methods };
}

const rpcError = (code: number) => Object.assign(new Error(`code ${code}`), { code });

describe("connectTelcoinWallet", () => {
  it("connects before switching, which MetaMask requires", async () => {
    const { p, methods } = provider((m) => (m === "eth_requestAccounts" ? [ACCOUNT] : m === "eth_chainId" ? "0x1" : null));
    const result = await connectTelcoinWallet(p, net);
    expect(methods).toEqual(["eth_requestAccounts", "eth_chainId", "wallet_switchEthereumChain"]);
    expect(result).toEqual({ account: getAddress(ACCOUNT), network: "switched" });
  });

  it("maps a rejected connect to UserRejectedError and never touches the chain", async () => {
    const { p, methods } = provider((m) => (m === "eth_requestAccounts" ? rpcError(4001) : null));
    await expect(connectTelcoinWallet(p, net)).rejects.toBeInstanceOf(UserRejectedError);
    expect(methods).toEqual(["eth_requestAccounts"]);
  });

  it("rejects an empty account list", async () => {
    const { p } = provider((m) => (m === "eth_requestAccounts" ? [] : null));
    await expect(connectTelcoinWallet(p, net)).rejects.toBeInstanceOf(WalletNotConnectedError);
  });

  it("adds the chain when a wallet reports an unknown chain as -32603 instead of 4902", async () => {
    let switches = 0;
    const unknownChain = Object.assign(new Error("Unrecognized chain ID 0x7e1"), { code: -32603 });
    const { p, methods } = provider((m) => {
      if (m === "eth_chainId") return "0x1";
      if (m === "wallet_switchEthereumChain") return ++switches === 1 ? unknownChain : null;
      return null;
    });
    expect(await ensureTelcoinNetwork(p, net)).toBe("added");
    expect(methods).toEqual(["eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain"]);
  });

  it("ensureTelcoinNetwork maps 4100 (site not connected) to WalletNotConnectedError", async () => {
    const { p } = provider((m) => (m === "eth_chainId" ? "0x1" : rpcError(4100)));
    await expect(ensureTelcoinNetwork(p, net)).rejects.toBeInstanceOf(WalletNotConnectedError);
  });
});

describe("discoverWallets", () => {
  const fakeProvider = { request: async () => null } as unknown as EIP1193Provider;

  function fakeWindow(announce: { rdns: string; name: string }[], ethereum?: EIP1193Provider) {
    const target = new EventTarget();
    target.addEventListener("eip6963:requestProvider", () => {
      for (const a of announce) {
        target.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: a.rdns, icon: "", ...a }, provider: fakeProvider } }));
      }
    });
    return Object.assign(target, { ethereum });
  }

  it("returns each announced wallet once, keyed by rdns", async () => {
    const win = fakeWindow([
      { rdns: "io.metamask", name: "MetaMask" },
      { rdns: "io.rabby", name: "Rabby" },
      { rdns: "io.metamask", name: "MetaMask" },
    ]);
    const wallets = await discoverWallets(win, 5);
    expect(wallets.map((w) => w.info.rdns)).toEqual(["io.metamask", "io.rabby"]);
  });

  it("falls back to window.ethereum when no wallet announces", async () => {
    const wallets = await discoverWallets(fakeWindow([], fakeProvider), 5);
    expect(wallets).toHaveLength(1);
    expect(wallets[0]!.info.rdns).toBe(INJECTED_RDNS);
  });

  it("also lists a non-announcing window.ethereum next to announced wallets", async () => {
    const legacy = { request: async () => null } as unknown as EIP1193Provider;
    const wallets = await discoverWallets(fakeWindow([{ rdns: "io.metamask", name: "MetaMask" }], legacy), 5);
    expect(wallets.map((w) => w.info.rdns)).toEqual(["io.metamask", INJECTED_RDNS]);
  });

  it("does not list window.ethereum twice when it is the announced provider", async () => {
    const wallets = await discoverWallets(fakeWindow([{ rdns: "io.metamask", name: "MetaMask" }], fakeProvider), 5);
    expect(wallets).toHaveLength(1);
  });

  it("returns nothing when there is no wallet at all", async () => {
    expect(await discoverWallets(fakeWindow([]), 5)).toEqual([]);
  });
});

describe("metaMaskDeepLink", () => {
  it("opens the page inside the MetaMask app browser", () => {
    expect(metaMaskDeepLink("https://poker.example.com/lobby?ref=1")).toBe("https://metamask.app.link/dapp/poker.example.com/lobby?ref=1");
  });
});
