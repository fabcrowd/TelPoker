// A hex fallback in var(--token, #hex) is a second copy of the token's value (app/globals.css, :root). A copy that
// differs is stale and fails here.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = __dirname;

const read = (path: string): string => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");

function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return stylesheets(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

const root = [...read(join(SRC, "app/globals.css")).matchAll(/:root\s*\{([^}]*)\}/g)].map((match) => match[1]).join(";");
const TOKENS = new Map([...root.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map((match) => [match[1]!, match[2]!.trim().toLowerCase()]));

describe("a hex fallback of a token", () => {
  it("is the token's own value", () => {
    // Without the tokens nothing would be compared.
    expect(TOKENS.size).toBeGreaterThan(0);
    const stale = stylesheets(SRC).flatMap((path) =>
      [...read(path).matchAll(/var\(\s*(--[\w-]+)\s*,\s*(#[0-9a-f]+)\s*\)/gi)]
        .filter(([, token, hex]) => TOKENS.has(token!) && TOKENS.get(token!) !== hex!.toLowerCase())
        .map(([use]) => `${relative(SRC, path).replaceAll("\\", "/")} | ${use}`),
    );
    expect(stale).toEqual([]);
  });
});
