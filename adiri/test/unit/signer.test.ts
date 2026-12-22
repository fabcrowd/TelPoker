import { custom, numberToHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { ADIRI } from "../../src/network.js";
import { redactKey, createSigner, SignerError } from "../../src/signer.js";

const chainIdHex = (id: number): string => numberToHex(id);

describe("signer", () => {
  it("refuses a transport that answers another chain ID", async () => {
    const transport = custom({ request: async () => chainIdHex(ADIRI.chainId + 1) });
    await expect(createSigner({ mode: "real", transport, key: generatePrivateKey() })).rejects.toThrow(/Refusing to sign/);
  });

  it("returns a signer when the chain ID equals the preset", async () => {
    const key = generatePrivateKey();
    const transport = custom({ request: async () => chainIdHex(ADIRI.chainId) });
    const signer = await createSigner({ mode: "real", transport, key });
    expect(signer.address).toBe(privateKeyToAccount(key).address);
    expect(signer.chain.id).toBe(ADIRI.chainId);
  });

  it("an error from a failing transport carries no key text", async () => {
    const key = generatePrivateKey();
    const transport = custom({
      request: async ({ method }) => {
        if (method === "eth_chainId") return chainIdHex(ADIRI.chainId);
        throw new Error(`upstream rejected ${key} and ${key.slice(2)}`);
      },
    });
    const signer = await createSigner({ mode: "real", transport, key });
    const error = await signer.send({ to: "0x2222222222222222222222222222222222222222", value: 1n }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SignerError);
    const e = error as SignerError;
    const everything = [e.message, e.stack ?? "", (e.cause as Error | undefined)?.message ?? "", (e.cause as Error | undefined)?.stack ?? ""].join("\n").toLowerCase();
    expect(everything).not.toContain(key.slice(2).toLowerCase());
    expect(everything).toContain("[key]");
  });

  it("redactKey removes every form of the key", () => {
    const key = generatePrivateKey();
    const text = `a ${key} b ${key.slice(2)} c ${key.toUpperCase().replace("0X", "0x")}`;
    expect(redactKey(text, key).toLowerCase()).not.toContain(key.slice(2).toLowerCase());
  });
});
