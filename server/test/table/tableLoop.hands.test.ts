import type { ServerMessage } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { callStation, folder, minRaiser, setup, shover, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const total = (xs: readonly string[]): bigint => xs.reduce((s, x) => s + BigInt(x), 0n);

describe("the start burst", () => {
  it("sends no hole card and opens no turn until all four of its transactions are included", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { handGapMs: 5_000 }));
    const real = s.ledger.startAndDeal.bind(s.ledger);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let included = false;
    s.ledger.startAndDeal = async (start) => {
      const done = await real(start);
      included = true;
      await held;
      return done;
    };
    await s.loop.start();
    await until(() => included, "the burst");
    await new Promise((r) => setTimeout(r, 50));
    expect(s.players.flatMap((p) => p.inbox).some((m) => m.type === "hole")).toBe(false);
    expect(s.sink.publicLog.some((m) => m.type === "state" && m.state.hand?.turn != null)).toBe(false);
    release();
    await until(() => s.sink.results().length >= 1, "the hand to finish");
    expect(s.players.every((p) => p.inbox.some((m) => m.type === "hole"))).toBe(true);
  });
});

describe("the run-out of a pre-flop all-in", () => {
  const allIn = (): Scenario => setup([{ seat: 0, stack: 500n, strategy: shover }, { seat: 1, stack: 500n, strategy: shover }], { handGapMs: 5_000 });

  it("sends flop, turn and river in one burst, and shows the board and settles only after all three receipts", async () => {
    const s = (current = allIn());
    const real = s.ledger.dealStreets.bind(s.ledger);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bursts: number[][] = [];
    s.ledger.dealStreets = async (handId, streets) => {
      const done = await real(handId, streets);
      bursts.push(streets.map((x) => x.street));
      await held;
      return done;
    };
    await s.loop.start();
    await until(() => bursts.length > 0, "the run-out");
    await new Promise((r) => setTimeout(r, 50));
    expect(bursts).toEqual([[1, 2, 3]]);
    expect(s.ledger.core.sent.slice(-3)).toEqual(["dealStreet", "dealStreet", "dealStreet"]);
    expect(s.sink.lastState().hand?.board).toEqual([]);
    release();
    await until(() => s.sink.results().length >= 1, "the settle");
    expect(s.ledger.core.sent.slice(-4)).toEqual(["dealStreet", "dealStreet", "dealStreet", "settle"]);
    expect(s.sink.results()[0]?.board).toHaveLength(5);
  });

  it("halts when the turn is refused: neither the river nor the settle is sent", async () => {
    const s = (current = allIn());
    const real = s.ledger.dealStreet.bind(s.ledger);
    s.ledger.dealStreet = (handId, street, data) => {
      if (street === 2) s.ledger.core.failNext.add("dealStreet");
      return real(handId, street, data);
    };
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the table to halt");
    // The hole commitments, the flop and the refused turn.
    expect(s.ledger.core.sent.filter((k) => k === "dealStreet")).toHaveLength(3);
    expect(s.ledger.core.sent).not.toContain("settle");
    expect(s.sink.lastState()).toMatchObject({ status: "halted", hand: null });
  });
});

describe("TableLoop hands", () => {
  it("plays showdowns, conserves chips and never emits the seed or another seat's cards before the result", async () => {
    const s = (current = setup([
      { seat: 0, stack: 1_000n },
      { seat: 2, stack: 1_000n },
      { seat: 4, stack: 1_000n },
    ]));
    const initial = s.ledger.totalChips();
    await s.loop.start();
    await until(() => s.sink.results().length >= 3, "three hands");
    await s.loop.stop();
    expect(s.ledger.totalChips()).toBe(initial);

    const showdown = s.sink.results().find((r) => r.board.length === 5);
    expect(showdown).toBeDefined();
    expect(total(showdown?.seats.map((x) => x.payout) ?? [])).toBe(total(showdown?.seats.map((x) => x.committed) ?? []) - BigInt(showdown?.rake ?? "0"));

    // Secrecy: no message carries a server seed, a salt outside a hole message, or a hole card before the result.
    const everything: ServerMessage[] = [...s.sink.publicLog, ...s.sink.privateLog.map((p) => p.msg)];
    for (const seed of s.seeds) {
      for (const msg of everything) expect(JSON.stringify(msg).toLowerCase()).not.toContain(seed.slice(2).toLowerCase());
    }
    for (const msg of s.sink.publicLog) {
      const text = JSON.stringify(msg);
      expect(text).not.toContain('"salt"');
      if (msg.type === "state") {
        const { lastResult, ...rest } = msg.state;
        expect(JSON.stringify(rest)).not.toContain('"hole"');
        void lastResult;
      }
    }
    for (const p of s.players) {
      const holes = p.inbox.filter((m) => m.type === "hole");
      for (const h of holes) expect(h.type === "hole" && h.seat).toBe(p.spec.seat);
      const last = holes.at(-1);
      const result = s.sink.results().find((r) => last?.type === "hole" && r.handId === last.handId);
      const mine = result?.seats.find((x) => x.seat === p.spec.seat);
      if (last?.type === "hole") expect(mine?.hole).toEqual(last.cards);
    }
  });

  it("ends a fold-around before the flop with no rake", async () => {
    const s = (current = setup([
      { seat: 0, stack: 1_000n, strategy: minRaiser },
      { seat: 1, stack: 1_000n, strategy: folder },
      { seat: 2, stack: 1_000n, strategy: folder },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().some((r) => r.board.length === 0), "a fold-around");
    const result = s.sink.results().find((r) => r.board.length === 0);
    expect(result?.rake).toBe("0");
    expect(result?.seats.filter((x) => !x.folded).length).toBe(1);
  });

  it("runs out an all-in with a side pot, returns the uncalled bet and sweeps rake", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 100n, strategy: shover },
        { seat: 1, stack: 300n, strategy: shover },
        { seat: 2, stack: 1_000n, strategy: shover },
      ],
      { sweepEveryRakedHands: 1 },
    ));
    const initial = s.ledger.totalChips();
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the all-in hand");
    const result = s.sink.results()[0];
    expect(result?.board.length).toBe(5);
    expect(result?.uncalled).toBe("700");
    expect(result?.rake).toBe("20");
    expect([...(result?.seats.map((x) => x.committed) ?? [])].sort()).toEqual(["100", "1000", "300"]);
    await until(() => s.ledger.core.swept > 0n, "the rake sweep");
    await s.loop.stop();
    expect(s.ledger.core.unswept).toBe(0n);
    expect(s.ledger.totalChips()).toBe(initial);
  });

  it("opens no hand until every eligible seat is online", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    (s.players[1] as { online: boolean }).online = false;
    await s.loop.start();
    await new Promise((r) => setTimeout(r, 120));
    expect(s.ledger.core.sent).not.toContain("openHand");
    (s.players[1] as { online: boolean }).online = true;
    s.loop.clientOnline();
    await until(() => s.sink.results().length >= 1, "a hand once everyone is online");
  });

  it("uses the shared engine for a heads-up hand with call stations", async () => {
    const s = (current = setup([
      { seat: 3, stack: 400n, strategy: callStation },
      { seat: 5, stack: 400n, strategy: callStation },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 2, "two heads-up hands");
    expect(s.sink.results()[0]?.seats.map((x) => x.seat)).toEqual([3, 5]);
  });
});
