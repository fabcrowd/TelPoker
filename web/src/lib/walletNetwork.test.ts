import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInWithWallet, UNPERMITTED_MESSAGE } from "./wallet";

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ADIRI = 2017;
const ADIRI_HEX = "0x7e1";

/** A wallet on Ethereum that does not know Adiri; `fail` makes one method throw. */
function wallet(fail?: { method: string; code: number }) {
  const calls: string[] = [];
  let known = false;
  const request = async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
    calls.push(method);
    if (method === fail?.method) throw Object.assign(new Error("no"), { code: fail.code });
    if (method === "eth_requestAccounts") return [ADDRESS];
    if (method === "eth_chainId") return "0x1";
    if (method === "wallet_switchEthereumChain" && !known) throw Object.assign(new Error("unknown chain"), { code: 4902 });
    if (method === "wallet_addEthereumChain") {
      expect((params?.[0] as { chainId: string }).chainId).toBe(ADIRI_HEX);
      known = true;
    }
    return method === "personal_sign" ? "0xsigned" : null;
  };
  return { calls, request };
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { message: "sign me" } })))));
afterEach(() => vi.unstubAllGlobals());

describe("signInWithWallet and the table's network", () => {
  it("connects, adds and switches to Adiri, and only then signs", async () => {
    const w = wallet();
    await signInWithWallet(w, ADIRI);
    expect(w.calls).toEqual(["eth_requestAccounts", "eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain", "personal_sign"]);
  });

  it.each([["the player declines the switch", 4001], ["the wallet cannot switch", -32601]])("still signs in when %s", async (_name, code) => {
    const w = wallet({ method: "wallet_switchEthereumChain", code });
    await signInWithWallet(w, ADIRI);
    expect(w.calls.at(-1)).toBe("personal_sign");
  });

  it("asks the wallet to sign the message as hex-encoded UTF-8, the form every wallet accepts, and sends the server the text", async () => {
    const seen: unknown[][] = [];
    const base = wallet();
    const w = {
      request: async (args: { method: string; params?: unknown[] }) => {
        if (args.method === "personal_sign") seen.push(args.params ?? []);
        return base.request(args);
      },
    };
    await signInWithWallet(w, null);
    // "sign me" as UTF-8 bytes.
    expect(seen).toEqual([["0x7369676e206d65", ADDRESS]]);
    const verify = vi.mocked(fetch).mock.calls.at(-1)!;
    expect(String(verify[0])).toContain("/api/auth/verify");
    expect(JSON.parse(String((verify[1] as RequestInit).body))).toEqual({ message: "sign me", signature: "0xsigned" });
  });

  describe("a wallet that added the network without permitting the account on it (MetaMask mobile 8.18 and later)", () => {
    const REFUSAL = { code: -32602, message: "Invalid parameters: must provide an Ethereum address." };

    /** Refuses to sign until the site reconnects (`repair` names the call that must come before `eth_requestAccounts`); `fail` makes one method throw. */
    function unpermitted(options: { repair?: string; healed?: boolean; fail?: { method: string; error: unknown }; next?: string; refusal?: { code: number; message: string } } = {}) {
      const { repair = "wallet_revokePermissions", healed = true, fail, next = ADDRESS, refusal = REFUSAL } = options;
      const calls: string[] = [];
      let chain = ADIRI_HEX;
      let state: "broken" | "revoked" | "ok" = "broken";
      let account = ADDRESS;
      const request = async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
        calls.push(method);
        if (method === fail?.method) throw fail.error;
        if (method === "eth_chainId") return chain;
        if (method === repair) {
          state = "revoked";
          chain = "0x1";
          return null;
        }
        if (method === "eth_requestAccounts") {
          if (state === "revoked") {
            state = healed ? "ok" : "broken";
            account = next;
          }
          return [account];
        }
        if (method === "wallet_switchEthereumChain") {
          chain = (params?.[0] as { chainId: string }).chainId;
          return null;
        }
        if (method === "personal_sign") {
          if (state !== "ok") throw refusal;
          expect(params?.[1]).toBe(account);
          return "0xsigned";
        }
        return null;
      };
      return { calls, request };
    }

    const challengedAddresses = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/auth/challenge")).map(([, init]) => JSON.parse(String((init as RequestInit).body)).address);

    it("reconnects once when the wallet has not authorized this site for the account (code 4100), then signs", async () => {
      const w = unpermitted({ refusal: { code: 4100, message: "The requested account and/or method has not been authorized by the user." } });
      await signInWithWallet(w, null);
      expect(w.calls.filter((method) => method === "personal_sign")).toHaveLength(2);
      expect(w.calls.filter((method) => method === "wallet_revokePermissions")).toHaveLength(1);
      expect(String(vi.mocked(fetch).mock.calls.at(-1)![0])).toContain("/api/auth/verify");
    });

    it("reconnects the site once, signs on the network the new connection starts on, then puts the wallet back on the one it was on", async () => {
      const w = unpermitted();
      await signInWithWallet(w, null);
      expect(w.calls).toEqual([
        "eth_requestAccounts", "personal_sign",
        "eth_chainId", "wallet_revokePermissions", "eth_requestAccounts",
        "personal_sign",
        "eth_chainId", "wallet_switchEthereumChain", "eth_chainId",
      ]);
      expect(String(vi.mocked(fetch).mock.calls.at(-1)![0])).toContain("/api/auth/verify");
    });

    it("asks the server for a message for the account the player chose when reconnecting", async () => {
      const other = "0x00000000000000000000000000000000000000e5";
      await signInWithWallet(unpermitted({ next: other }), null);
      expect(challengedAddresses()).toEqual([ADDRESS, other]);
    });

    it("asks for the permission again in a wallet that cannot revoke it", async () => {
      const w = unpermitted({ repair: "wallet_requestPermissions", fail: { method: "wallet_revokePermissions", error: { code: -32601, message: "no such method" } } });
      await signInWithWallet(w, null);
      expect(w.calls).toContain("wallet_requestPermissions");
      expect(w.calls.filter((m) => m === "personal_sign")).toHaveLength(2);
      expect(String(vi.mocked(fetch).mock.calls.at(-1)![0])).toContain("/api/auth/verify");
    });

    it("says what to do in the wallet when reconnecting did not help, and reconnects only once", async () => {
      const w = unpermitted({ healed: false });
      await expect(signInWithWallet(w, null)).rejects.toThrow(UNPERMITTED_MESSAGE);
      expect(w.calls.filter((m) => m === "wallet_revokePermissions")).toHaveLength(1);
    });

    it("says what to do in the wallet when the reconnection itself fails, with a code that says nothing was signed", async () => {
      const busy = { code: -32002, message: "Request of type 'wallet_requestPermissions' already pending." };
      const w = unpermitted({ fail: { method: "eth_requestAccounts", error: busy } });
      // The first eth_requestAccounts is the connection itself, so only the second one may fail.
      let connected = false;
      const request = async (args: { method: string; params?: unknown[] }): Promise<unknown> => {
        if (args.method === "eth_requestAccounts" && !connected) {
          connected = true;
          return [ADDRESS];
        }
        return w.request(args);
      };
      await expect(signInWithWallet({ request }, null)).rejects.toMatchObject({ message: UNPERMITTED_MESSAGE, code: -32602 });
    });

    it("passes on the player's refusal to reconnect", async () => {
      const w = unpermitted({ fail: { method: "wallet_revokePermissions", error: { code: 4001, message: "User rejected the request." } } });
      await expect(signInWithWallet(w, null)).rejects.toMatchObject({ code: 4001 });
      expect(w.calls).not.toContain("wallet_requestPermissions");
    });

    it("does not reconnect for any other refusal", async () => {
      for (const error of [{ code: -32602, message: "Invalid parameters: must provide a permitted Ethereum address." }, { code: -32603, message: "Internal error" }]) {
        const w = unpermitted({ fail: { method: "personal_sign", error } });
        await expect(signInWithWallet(w, null)).rejects.toBe(error);
        expect(w.calls).toEqual(["eth_requestAccounts", "personal_sign"]);
      }
    });
  });

  it("asks for no network when the chain is unknown", async () => {
    for (const chainId of [undefined, null]) {
      const w = wallet();
      await signInWithWallet(w, chainId);
      expect(w.calls).toEqual(["eth_requestAccounts", "personal_sign"]);
    }
  });
});
