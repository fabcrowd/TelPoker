import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInWithWallet } from "./wallet";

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

  it("asks for no network when the chain is unknown", async () => {
    for (const chainId of [undefined, null]) {
      const w = wallet();
      await signInWithWallet(w, chainId);
      expect(w.calls).toEqual(["eth_requestAccounts", "personal_sign"]);
    }
  });
});
