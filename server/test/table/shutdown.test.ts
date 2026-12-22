import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import type { TableStatus } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOSE_LIMIT_MS, onStopLine, shutDown, STOP_TABLES_LIMIT_MS, type ShutdownDeps } from "../../src/table/shutdown";

afterEach(() => {
  vi.useRealTimers();
});

const nothing = async (): Promise<void> => undefined;
const never = (): Promise<void> => new Promise(() => undefined);
const tables = (status: TableStatus, stop: () => Promise<void> = nothing) => ({ stop, loops: new Map([[1, { status }]]) });
const deps = (over: Partial<ShutdownDeps>): ShutdownDeps => ({ tables: null, closeApp: nothing, closeDb: nothing, warn: () => undefined, ...over });

describe("shutDown", () => {
  it("stops the tables, then closes the server and the database, and reports a clean stop", async () => {
    const order: string[] = [];
    const step = (name: string) => async (): Promise<void> => void order.push(name);
    expect(await shutDown(deps({ tables: tables("stopped", step("tables")), closeApp: step("app"), closeDb: step("db") }))).toBe(true);
    expect(order).toEqual(["tables", "app", "db"]);
  });

  it("ends at its bound, not clean, when nothing ever finishes", async () => {
    vi.useFakeTimers();
    const warnings: string[] = [];
    let clean: boolean | null = null;
    void shutDown(deps({ tables: tables("running", never), closeApp: never, closeDb: never, warn: (_o, msg) => warnings.push(msg) })).then((v) => (clean = v));
    await vi.advanceTimersByTimeAsync(STOP_TABLES_LIMIT_MS + 2 * CLOSE_LIMIT_MS - 1);
    expect(clean).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(clean).toBe(false);
    expect(warnings).toHaveLength(3);
  });

  it("closes the database and stays clean when a dead client's socket does not close", async () => {
    vi.useFakeTimers();
    const closeDb = vi.fn(nothing);
    const done = shutDown(deps({ tables: tables("stopped"), closeApp: never, closeDb }));
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS);
    expect(await done).toBe(true);
    expect(closeDb).toHaveBeenCalledOnce();
  });

  it("is not clean when a table is halted: its rake and fees could not be collected", async () => {
    expect(await shutDown(deps({ tables: tables("halted") }))).toBe(false);
  });

  it("still closes, not clean, when stopping the tables fails", async () => {
    const closeDb = vi.fn(nothing);
    expect(await shutDown(deps({ tables: tables("stopped", () => Promise.reject(new Error("rpc"))), closeDb }))).toBe(false);
    expect(closeDb).toHaveBeenCalledOnce();
  });
});

describe("onStopLine", () => {
  it("reacts to the line `stop` only, whole and with either line ending", async () => {
    const input = new PassThrough();
    const stop = vi.fn();
    onStopLine(input, stop);
    input.write("hello\nstopping\nst");
    await new Promise((r) => setTimeout(r, 10));
    expect(stop).not.toHaveBeenCalled();
    input.write("op\r\n");
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });
});

describe("the server process", () => {
  it("stops on `stop` from stdin with TABLE_STDIN_STOP=1: exit code 0, and the stop line last", async () => {
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as AddressInfo;
        probe.close(() => resolve(free));
      });
    });
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      // Only what this server needs, so no table service or key can come from the caller's environment.
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, DATABASE_URL: "pglite:memory", WEB_ORIGIN: "http://localhost:3000", TELCOIN_NETWORK: "adiri", NODE_ENV: "test", PORT: String(port), TABLE_STDIN_STOP: "1" },
      windowsHide: true,
    });
    try {
      let out = "";
      child.stdout.on("data", (data: Buffer) => (out += data.toString()));
      const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
      await vi.waitFor(() => expect(out).toContain("listening"), { timeout: 25_000, interval: 50 });
      child.stdin.write("stop\n"); // stdin stays open, as it does with the run tooling
      expect(await exited).toBe(0);
      expect(out.trimEnd().split("\n").at(-1)).toBe("table server stopped cleanly");
    } finally {
      child.kill();
    }
  }, 40_000);
});
