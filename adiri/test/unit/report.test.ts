import { describe, expect, it } from "vitest";
import { buildReport } from "../../src/report.js";
import { serializeResults, type ResultsFile } from "../../src/results.js";
import { sha256Hex, type Verified } from "../../src/verify.js";

const file: ResultsFile = {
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
      id: "blocks.interval",
      label: "Mean seconds per block",
      value: "1.0000",
      unit: "seconds",
      sampleSize: 119,
      method: "span / intervals",
      conditions: "unit test",
      date: "2026-12-20T00:00:00.000Z",
    },
  ],
  features: { "opcode.PUSH0": "present" },
};

function verifiedFor(name: string, text: string): Verified {
  return { verifiedAt: "2026-12-20T00:02:00.000Z", rpcUrl: "https://example.invalid", chainId: 1, transactionsChecked: 0, files: { [name]: sha256Hex(text) } };
}

describe("buildReport", () => {
  it("builds a page with the three disclaimers and one table per group", () => {
    const text = serializeResults(file);
    const page = buildReport([{ name: "read.json", text }], verifiedFor("read.json", text), "2026-12-20");
    expect(page).toContain("not through our own observer node");
    expect(page).toContain("not the production contracts");
    expect(page).toContain("2026-12-20");
    expect(page).toContain("### blocks");
    expect(page).toContain("| Mean seconds per block | 1.0000 |");
  });

  it("refuses fork mode", () => {
    const text = serializeResults({ ...file, mode: "fork" });
    expect(() => buildReport([{ name: "read.json", text }], verifiedFor("read.json", text), "2026-12-20")).toThrow(/only real/);
  });

  it("refuses a file that is not in verified.json, or whose bytes changed after verification", () => {
    const text = serializeResults(file);
    expect(() => buildReport([{ name: "read.json", text }], { ...verifiedFor("read.json", text), files: {} }, "2026-12-20")).toThrow(/not verified/);
    expect(() => buildReport([{ name: "read.json", text: `${text} ` }], verifiedFor("read.json", text), "2026-12-20")).toThrow(/not verified/);
  });

  it.each(["date", "sampleSize", "conditions"])("refuses an entry without %s", (field) => {
    const broken = JSON.parse(serializeResults(file)) as { entries: Record<string, unknown>[] };
    delete broken.entries[0]![field];
    const text = JSON.stringify(broken);
    expect(() => buildReport([{ name: "read.json", text }], verifiedFor("read.json", text), "2026-12-20")).toThrow(new RegExp(`no ${field}`));
  });
});
