import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPgDb } from "../../src/db/pg";
import type { Db } from "../../src/db/types";
import { until } from "../table/harness";

const NUL = Buffer.from([0]);

function frame(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(4 + body.length, 1);
  return Buffer.concat([head, body]);
}
const READY = frame("Z", Buffer.from("I"));
const AUTH_OK = frame("R", Buffer.alloc(4));
const DONE = frame("C", Buffer.concat([Buffer.from("OK"), NUL]));

/** Speaks just enough of the Postgres protocol for statements without parameters. */
class FakePostgres {
  readonly sockets: Socket[] = [];
  readonly statements: string[] = [];
  startup = "";
  acceptsLogin = true;
  /** A statement that is received and never answered; the connection then answers nothing more. */
  hangsOn: string | null = null;
  readonly #server: Server = createServer((socket) => this.#serve(socket));

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    return `postgres://u:p@127.0.0.1:${(this.#server.address() as AddressInfo).port}/d`;
  }

  /** Drops every connection the way a restart or a network reset does. */
  drop(): void {
    for (const socket of this.sockets) socket.resetAndDestroy();
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  #serve(socket: Socket): void {
    this.sockets.push(socket);
    socket.on("error", () => undefined);
    let pending = Buffer.alloc(0);
    let started = false;
    let hung = false;
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        const lengthAt = started ? 1 : 0;
        if (pending.length < lengthAt + 4) return;
        const size = lengthAt + pending.readInt32BE(lengthAt);
        if (pending.length < size) return;
        const message = pending.subarray(0, size);
        pending = pending.subarray(size);
        if (!started) {
          started = true;
          this.startup = message.subarray(8).toString("latin1").split(String.fromCharCode(0)).join(" ");
          if (this.acceptsLogin) socket.write(Buffer.concat([AUTH_OK, READY]));
        } else if (message[0] === "Q".charCodeAt(0)) {
          const sql = message.subarray(5, -1).toString();
          this.statements.push(sql);
          hung ||= sql === this.hangsOn;
          if (!hung) socket.write(Buffer.concat([DONE, READY]));
        }
      }
    });
  }
}

let server: FakePostgres;
let db: Db;
let lines: { obj: object; msg: string }[];
let uncaught: unknown[];
const onUncaught = (error: unknown): void => void uncaught.push(error);
let runnerListeners: NodeJS.UncaughtExceptionListener[];

beforeEach(async () => {
  // Node would exit on an uncaught exception; the test collects them instead of the runner.
  uncaught = [];
  runnerListeners = process.listeners("uncaughtException");
  process.removeAllListeners("uncaughtException");
  process.on("uncaughtException", onUncaught);
  lines = [];
  server = new FakePostgres();
  db = createPgDb(await server.listen(), { error: (obj, msg) => void lines.push({ obj, msg }) });
});
afterEach(async () => {
  vi.useRealTimers();
  await db.close();
  await server.close();
  process.removeListener("uncaughtException", onUncaught);
  for (const listener of runnerListeners) process.on("uncaughtException", listener);
});

describe("a dropped Postgres connection", () => {
  it("is logged when it was idle in the pool, and the next statement opens a new one", async () => {
    await db.transaction((tx) => tx.exec("select 1"));
    server.drop();
    await until(() => lines.length + uncaught.length > 0, "the drop");
    expect(uncaught).toEqual([]);
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0])).toContain("ECONNRESET");
    await db.exec("select 2");
    expect(server.sockets).toHaveLength(2);
  });

  it("rejects the transaction that holds it, between two statements and during one", async () => {
    const between = db.transaction(async (tx) => {
      await tx.exec("select 1");
      server.drop();
      await until(() => lines.length + uncaught.length > 0, "the drop");
      await tx.exec("select 2");
    });
    await expect(between).rejects.toThrow("not queryable");
    expect(server.statements).toEqual(["begin", "select 1"]);

    server.hangsOn = "select 3";
    const during = db.transaction((tx) => tx.exec("select 3"));
    const rejected = expect(during).rejects.toThrow("ECONNRESET");
    await until(() => server.statements.includes("select 3"), "the statement");
    server.drop();
    await rejected;

    expect(uncaught).toEqual([]);
    // pg may report one drop twice: the reset, then the end of the connection.
    expect(lines.filter((l) => JSON.stringify(l).includes("ECONNRESET"))).toHaveLength(2);
    await db.transaction((tx) => tx.exec("select 4"));
    expect(server.statements.at(-1)).toBe("commit");
  });

  it("leaves no listener behind on a connection that is used again", async () => {
    const warnings: Error[] = [];
    const onWarning = (warning: Error): void => void warnings.push(warning);
    process.on("warning", onWarning);
    for (let i = 0; i < 15; i++) await db.transaction((tx) => tx.exec("select 1"));
    await new Promise((resolve) => setImmediate(resolve));
    process.removeListener("warning", onWarning);
    expect(server.sockets).toHaveLength(1);
    expect(warnings.filter((w) => w.name === "MaxListenersExceededWarning")).toEqual([]);
    server.drop();
    await until(() => lines.length > 0, "the drop");
    expect(lines).toHaveLength(1);
  });
});

describe("a Postgres that does not answer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  /** `until` waits on setTimeout, which is faked here. */
  const received = async (done: () => boolean): Promise<void> => {
    while (!done()) await new Promise((resolve) => setImmediate(resolve));
  };

  it("fails a login after 5 seconds", async () => {
    server.acceptsLogin = false;
    const rejected = expect(db.exec("select 1")).rejects.toThrow("timeout");
    await received(() => server.startup !== "");
    await vi.advanceTimersByTimeAsync(5_000);
    await rejected;
  });

  it("asks the server to cancel a statement after 15 seconds, gives up on it after 20, and never reuses the stuck connection", async () => {
    server.hangsOn = "select 1";
    const rejected = expect(db.transaction((tx) => tx.exec("select 1"))).rejects.toThrow("Query read timeout");
    await received(() => server.statements.includes("select 1"));
    expect(server.startup).toContain("statement_timeout 15000");
    // The statement, then the rollback queued behind it.
    await vi.advanceTimersByTimeAsync(20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await rejected;
    server.hangsOn = null;
    await db.exec("select 2");
    expect(server.sockets).toHaveLength(2);
    expect(uncaught).toEqual([]);
  });
});
