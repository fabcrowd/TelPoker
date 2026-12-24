import { afterEach, describe, expect, it, vi } from "vitest";
import { haltAll } from "../../src/table/service";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import { FakeLedger } from "./fakeLedger";
import { setup, TEST_LOOP_OPTIONS, TestSink, until } from "./harness";

let running: TableLoop[] = [];
afterEach(async () => {
  await Promise.all(running.map((loop) => loop.stop()));
  running = [];
});

const SIG = `0x${"11".repeat(65)}` as const;
const STRANGER = `0x${"22".repeat(20)}` as const;
const buyInMsg = () => ({ type: "buyIn" as const, table: 1, seat: 0, amount: "500", nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: SIG });

describe("a halt of the shared relayer", () => {
  it("halts an idle table at once and refuses a buy-in, without halting the chain again", async () => {
    const s = setup([]);
    running = [s.loop];
    const halt = vi.spyOn(s.ledger, "halt");
    await s.loop.start();
    await until(() => s.loop.status === "idle", "the table to idle");

    s.loop.relayerHalted("x");

    expect(s.loop.status).toBe("halted");
    expect(s.sink.lastState()).toMatchObject({ status: "halted", haltReason: "x" });
    expect(await s.loop.requestBuyIn(STRANGER, buyInMsg())).toEqual({ ok: false, code: "HALTED", message: "This table is halted." });
    expect(halt).not.toHaveBeenCalled();
  });

  it("halts every table of the service", async () => {
    const ledger = new FakeLedger();
    const sinks = [new TestSink(), new TestSink()];
    const handIds = createHandIdGenerator();
    running = sinks.map((sink, i) => new TableLoop({ table: i + 1, chain: ledger, sink, identity: async () => null, handIds, options: TEST_LOOP_OPTIONS }));
    for (const loop of running) await loop.start();

    haltAll(running, "x");

    expect(running.map((loop) => loop.status)).toEqual(["halted", "halted"]);
    expect(sinks.map((sink) => sink.lastState().haltReason)).toEqual(["x", "x"]);
  });

  it("logs and publishes once, and leaves a stopped table alone", async () => {
    const error = vi.fn();
    const s = setup([], {}, new FakeLedger(), { warn: vi.fn(), error });
    const stopped = setup([]);
    running = [s.loop, stopped.loop];
    await s.loop.start();
    await until(() => s.loop.status === "idle", "the table to idle");
    await stopped.loop.start();
    await stopped.loop.stop();

    s.loop.relayerHalted("x");
    const published = s.sink.publicLog.length;
    s.loop.relayerHalted("y");
    stopped.loop.relayerHalted("x");

    expect(s.sink.publicLog.length).toBe(published);
    expect(error).toHaveBeenCalledTimes(1);
    expect(s.sink.lastState().haltReason).toBe("x");
    expect(stopped.loop.status).toBe("stopped");
  });

  it("ends a running hand at its next send, as a failed send of its own would", async () => {
    const s = setup(
      [
        { seat: 0, stack: 500n, silentSeed: true },
        { seat: 1, stack: 500n, silentSeed: true },
      ],
      { seedWaitMs: 100, config: { seedTimeout: 1 } },
    );
    running = [s.loop];
    const halt = vi.spyOn(s.ledger, "halt");
    await s.loop.start();
    await until(() => s.sink.publicLog.length > 0 && s.sink.lastState().hand !== null, "a hand to open");

    s.ledger.core.halted = "x";
    s.loop.relayerHalted("x");
    // At once, before any send of this table has failed.
    expect(s.sink.lastState()).toMatchObject({ status: "halted", haltReason: "x" });
    expect(s.sink.lastState().hand).not.toBeNull();

    await until(() => s.sink.lastState().hand === null, "the hand to end");
    expect(s.sink.lastState()).toMatchObject({ status: "halted", haltReason: "x" });
    expect(halt).not.toHaveBeenCalled();
  });
});
