import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// src/reference and scripts/gen-vectors.ts belong to the evaluator vector work and hold no network values.
const SKIP = [join("src", "reference"), join("scripts", "gen-vectors.ts")];
const FORBIDDEN = [/\b2017\b/, /\b731\b/, /rpc\.adiri\.tel/, /rpc\.telcoin\.network/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

describe("network values come only from the shared presets", () => {
  const all = [...files(join(ROOT, "src")), ...files(join(ROOT, "scripts"))].filter((f) => !SKIP.some((s) => relative(ROOT, f).startsWith(s)));

  it("scans the source and script files", () => {
    expect(all.length).toBeGreaterThan(10);
  });

  it.each(FORBIDDEN.map((re) => [String(re), re] as const))("no file contains %s", (_label, re) => {
    const offenders = all.filter((f) => re.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });
});
