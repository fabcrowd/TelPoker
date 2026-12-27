// The AuthorizeSessionKey typed data must stay what PlayerVault hashes.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authorizeSessionKeyTypedData, authorizeSessionKeyTypes, pokerDomain, POKER_DOMAIN_NAME, POKER_DOMAIN_VERSION } from "../src/index.js";

const SOURCE = readFileSync(fileURLToPath(new URL("../../../contracts/src/PlayerVault.sol", import.meta.url)), "utf8");
const VAULT = "0x00000000000000000000000000000000000000aa";

describe("AuthorizeSessionKey typed data", () => {
  it("has the contract's type string", () => {
    const fields = authorizeSessionKeyTypes.AuthorizeSessionKey.map((f) => `${f.type} ${f.name}`).join(",");
    expect(SOURCE).toContain(`keccak256("AuthorizeSessionKey(${fields})")`);
  });

  it("uses the contract's domain name and version, with the vault as verifying contract", () => {
    expect(SOURCE).toContain(`NAME_HASH = keccak256("${POKER_DOMAIN_NAME}")`);
    expect(SOURCE).toContain(`VERSION_HASH = keccak256("${POKER_DOMAIN_VERSION}")`);
    const message = { owner: VAULT, key: VAULT, expiry: 1n, nonce: 2n, deadline: 3n } as const;
    const data = authorizeSessionKeyTypedData(pokerDomain(2017, VAULT), message);
    expect(data.primaryType).toBe("AuthorizeSessionKey");
    expect(data.domain).toEqual({ name: POKER_DOMAIN_NAME, version: POKER_DOMAIN_VERSION, chainId: 2017, verifyingContract: VAULT });
    expect(data.message).toBe(message);
  });
});
