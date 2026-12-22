import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { createRecorder, resultsFileSchema, serializeResults, type ResultsFile } from "../../src/results.js";

const base: ResultsFile = {
  mode: "real",
  suite: "read",
  chainId: 1,
  rpcUrl: "https://example.invalid",
  clientVersion: "test/1",
  startedAt: "2026-12-20T00:00:00.000Z",
  finishedAt: "2026-12-20T00:01:00.000Z",
  rateLimitPerSecond: 10,
  entries: [
    {
      id: "chain.identity",
      label: "Chain",
      value: "1",
      unit: "text",
      sampleSize: 1,
      method: "eth_chainId",
      conditions: "unit test",
      date: "2026-12-20T00:00:00.000Z",
    },
  ],
  features: { "opcode.PUSH0": "present" },
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("results writer", () => {
  it("serialises a valid file", () => {
    expect(JSON.parse(serializeResults(base)).suite).toBe("read");
  });

  it("refuses text that contains the key, with or without 0x", () => {
    const key = generatePrivateKey();
    const leaky = { ...base, clientVersion: `client ${key}` };
    expect(() => serializeResults(leaky, key)).toThrow(/test key/);
    const bare = { ...base, clientVersion: `client ${key.slice(2)}` };
    expect(() => serializeResults(bare, key)).toThrow(/test key/);
  });

  it("schema rejects a missing field", () => {
    const { suite: _suite, ...withoutSuite } = base;
    expect(resultsFileSchema.safeParse(withoutSuite).success).toBe(false);
    const entry = { ...base.entries[0]!, conditions: undefined };
    expect(resultsFileSchema.safeParse({ ...base, entries: [entry] }).success).toBe(false);
  });

  it("recorder writes results/<mode>/<suite>.json and stringifies bigint values", () => {
    const dir = mkdtempSync(join(tmpdir(), "adiri-results-"));
    dirs.push(dir);
    const recorder = createRecorder({ mode: "fork", suite: "unit", chainId: 1, rpcUrl: "http://x", dir });
    recorder.setClientVersion("v1");
    recorder.record({ id: "a.b", label: "L", value: 12345678901234567890n, unit: "wei", sampleSize: 1, method: "m", conditions: "c" });
    recorder.feature("x", "absent");
    const path = recorder.flush();
    expect(path).toBe(join(dir, "fork", "unit.json"));
    const written = JSON.parse(readFileSync(path, "utf8"));
    expect(written.entries[0].value).toBe("12345678901234567890");
    expect(written.features).toEqual({ x: "absent" });
  });

  it("recorder refuses to write when an entry contains the key", () => {
    const dir = mkdtempSync(join(tmpdir(), "adiri-results-"));
    dirs.push(dir);
    const key = generatePrivateKey();
    const recorder = createRecorder({ mode: "real", suite: "leak", chainId: 1, rpcUrl: "http://x", dir, key });
    recorder.record({ id: "a.b", label: "L", value: key, unit: "text", sampleSize: 1, method: "m", conditions: "c" });
    expect(() => recorder.flush()).toThrow(/test key/);
    expect(existsSync(join(dir, "real", "leak.json"))).toBe(false);
  });
});
