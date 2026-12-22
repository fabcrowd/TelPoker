import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { createKeyFile, loadTestKey } from "../../src/key.js";

const dirs: string[] = [];
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "adiri-key-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("test key", () => {
  it("keygen creates the folder and file and returns only the address", () => {
    const file = join(tempDir(), "nested", "key.env");
    const address = createKeyFile(file);
    const key = loadTestKey({}, file);
    expect(privateKeyToAccount(key).address).toBe(address);
    expect(address).not.toContain(key.slice(2));
  });

  it("keygen refuses to overwrite an existing key", () => {
    const file = join(tempDir(), "key.env");
    createKeyFile(file);
    const before = readFileSync(file, "utf8");
    expect(() => createKeyFile(file)).toThrow(/Refusing to overwrite/);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("env var wins over the file; a malformed key is rejected without echoing it", () => {
    const file = join(tempDir(), "key.env");
    createKeyFile(file);
    const envKey = `0x${"12".repeat(32)}`;
    expect(loadTestKey({ ADIRI_TEST_PRIVATE_KEY: envKey }, file)).toBe(envKey);
    let message = "";
    try {
      loadTestKey({ ADIRI_TEST_PRIVATE_KEY: "0xnotakey-secret" }, file);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/not a 0x-prefixed/);
    expect(message).not.toContain("secret");
  });

  it("fails with guidance when no key exists, and on a malformed file", () => {
    const dir = tempDir();
    expect(() => loadTestKey({}, join(dir, "missing.env"))).toThrow(/keygen/);
    const bad = join(dir, "bad.env");
    writeFileSync(bad, "ADIRI_TEST_PRIVATE_KEY=0x1234\n");
    expect(() => loadTestKey({}, bad)).toThrow(/no valid/);
  });
});
