import type { Address } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { createHandIdGenerator, MISSED_REMOVAL_MS, TableLoop } from"../../src/table/tableLoop";
import { DEFAULT_LOOP_OPTIONS } from "../../src/table/types";
import { TEST_LOOP_OPTIONS, refuseRemovals, setup,until, type PlayerSpec, type Scenario, type SetupOptions, type TestPlayer } from "./harness";

let current: Scenario | null = null;
let second: TableLoop | null = null;
afterEach(async () => {
  await second?.stop();
  await current?.loop.stop();
  second = null;
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const OFFLINE_REASON = "You were offline for a minute, so you were removed from the table. Your chips are in your lobby balance.";
const GRACE_MS = 200;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const seats = (n: number, extra: Partial<PlayerSpec> = {}): PlayerSpec[] => Array.from({ length: n }, (_, seat) => ({ seat, stack: 500n, ...extra }));
const player = (s: Scenario, i: number): TestPlayer => s.players[i] as TestPlayer;
const removals = (s: Scenario): number => s.ledger.core.sent.filter((k) => k === "removeSeat").length;
const notices = (s: Scenario, i: number): string[] => player(s, i).inbox.flatMap((m) => (m.type === "error" && m.code === "REMOVED" ? [m.message] : []));
const lobby = (s: Scenario, i: number): bigint | undefined => s.ledger.core.lobby.get(player(s, i).address.toLowerCase());
const start = (specs: PlayerSpec[], options: SetupOptions = {}): Scenario => (current = setup(specs, { offlineGraceMs: GRACE_MS, ...options }));
/** Records the open hand at every removeSeat. */
function openHandsAtRemoval(s: Scenario): bigint[] {
  const open: bigint[] = [];
  const removeSeat = s.ledger.removeSeat.bind(s.ledger);
  s.ledger.removeSeat = (table, seat) => {
    open.push(s.ledger.core.openHandId);
    return removeSeat(table, seat);
  };
  return open;
}

describe("a seat whose player is offline", () => {
  it("has a grace of one minute", () => {
    expect(DEFAULT_LOOP_OPTIONS.offlineGraceMs).toBe(60_000);
  });

  it("is removed after the grace, and the others play on", async () => {
    const s = start(seats(3));
    player(s, 1).online = false;
    const offlineAt = Date.now();
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand of the others");

    expect(s.ledger.core.sentAt[s.ledger.core.sent.indexOf("removeSeat")]).toBeGreaterThanOrEqual(offlineAt + GRACE_MS);
    expect(s.ledger.core.sent.indexOf("removeSeat")).toBeLessThan(s.ledger.core.sent.indexOf("openHand"));
    expect(removals(s)).toBe(1);
    expect(notices(s, 1)).toEqual([]);
    expect(s.loop.takeMissedRemoval(player(s, 1).address)).toBe(OFFLINE_REASON);
    expect(s.loop.takeMissedRemoval(player(s, 1).address)).toBeNull();
    expect(lobby(s, 1)).toBe(500n);
    expect(s.sink.results()[0]?.seats.map((x) => x.seat)).toEqual([0, 2]);
  });

  it("starts a new grace when it reconnected in between", async () => {
    // The loop's clock moves only when the test moves it, so a late timer cannot end a grace early.
    let clock = Date.now();
    const s = start(seats(3), { now: () => clock });
    const bob = player(s, 1);
    const goOffline = (p: TestPlayer): void => {
      p.online = false;
      p.offlineSince = clock;
    };
    let reads = 0;
    const loadTable = s.ledger.loadTable.bind(s.ledger);
    s.ledger.loadTable = () => {
      reads += 1;
      return loadTable();
    };
    // Carol comes back only once Bob is offline again, so no hand opens in between.
    goOffline(bob);
    goOffline(player(s, 2));
    await s.loop.start();
    clock += GRACE_MS * 0.6;
    bob.online = true;
    goOffline(bob);
    const again = clock;
    player(s, 2).online = true;
    clock = again + GRACE_MS - 1; // the first grace is long over, the new one not quite
    const before = reads;
    await until(() => reads >= before + 3, "the loop to look at the seats again");
    expect(removals(s)).toBe(0);
    clock = again + GRACE_MS;
    let told: string | null = null;
    await until(() => (told = s.loop.takeMissedRemoval(bob.address)) !== null, "bob's removal");
    expect(told).toBe(OFFLINE_REASON);
  });

  it("is never removed during a hand", async () => {
    const s = start([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentAction: true }, { seat: 2, stack: 500n }], { config: { actTimeout: 1 } });
    const open = openHandsAtRemoval(s);
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "bob's turn");
    player(s, 1).online = false;
    await until(() => removals(s) === 1, "bob's removal", 20_000);
    expect(open).toEqual([0n]);
    expect(s.sink.results().length).toBeGreaterThanOrEqual(1); // the hand was finished by the turn clock first
    expect(s.loop.status).not.toBe("halted");
  }, 25_000);

  it("is not removed when it already asked to leave", async () => {
    const s = start(seats(3));
    const bob = player(s, 1);
    bob.online = false;
    await s.loop.start();
    const release = s.ledger.holdWrites();
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    expect(await s.loop.requestLeave(bob.address, { type: "leave", table: 1, nonce: "1", deadline, signature: SIG })).toEqual({ ok: true });
    await pause(GRACE_MS * 2); // the grace ends while the leave is still queued
    release();
    await until(() => s.sink.results().length >= 1, "a hand of the others");
    expect(removals(s)).toBe(0);
    expect(lobby(s, 1)).toBe(500n);
  });

  it("is not removed once the table is stopping", async () => {
    const s = start(seats(2));
    player(s, 1).online = false;
    await s.loop.start();
    await s.loop.stop();
    await pause(GRACE_MS * 2);
    expect(removals(s)).toBe(0);
  });
});

describe("a removal the owner missed", () => {
  it("is not kept for an owner who was online and got it", async () => {
    const s = start([...seats(2), { seat: 2, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } });
    await s.loop.start();
    await until(() => removals(s) === 1 && notices(s, 2).length > 0, "carol's removal", 20_000);
    expect(notices(s, 2)).toEqual(["You timed out two hands in a row, so you were removed from the table. Your chips are in your lobby balance."]);
    expect(s.loop.takeMissedRemoval(player(s, 2).address)).toBeNull();
  }, 25_000);

  it("is kept, and not sent, for an owner who is online but watches another table", async () => {
    const s = start([...seats(2), { seat: 2, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } });
    player(s, 2).watching = false;
    await s.loop.start();
    await until(() => removals(s) === 1 && s.sink.lastState().seats.length === 2, "carol's removal", 20_000);
    expect(notices(s, 2)).toEqual([]);
    expect(s.loop.takeMissedRemoval(player(s, 2).address)).toBe("You timed out two hands in a row, so you were removed from the table. Your chips are in your lobby balance.");
  }, 25_000);

  it.each<[string, number, string | null]>([
    ["is still there just inside a day", MISSED_REMOVAL_MS - 60_000, OFFLINE_REASON],
    ["is dropped after a day", MISSED_REMOVAL_MS + 1, null],
  ])("%s", async (_name, later, expected) => {
    let skew = 0;
    const s = start(seats(3), { now: () => Date.now() + skew });
    player(s, 1).online = false;
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand of the others");
    await s.loop.stop(); // no hand may be running when the clock jumps: its action deadlines would lie in the past
    skew = later;
    expect(s.loop.takeMissedRemoval(player(s, 1).address)).toBe(expected);
  });

  it("is not kept for a removal without a reason", async () => {
    const s = start([...seats(2), { seat: 2, stack: 10n }], { config: { handFee: 10n } });
    player(s, 2).online = false;
    await s.loop.start();
    await until(() => (s.loop.state().holds ?? []).length === 1, "the silent removal and the hold");
    expect(s.loop.takeMissedRemoval(player(s, 2).address)).toBeNull();
  });
});

describe("after a restart with nobody connected", () => {
  it("voids the hand the earlier process left open first, then clears every seat after the grace", async () => {
    const s = (current = setup(seats(2, { silentAction: true }), { config: { actTimeout: 1, settleTimeout: 1 } }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn != null, "a hand in Betting");
    const old = s.ledger.core.openHandId;
    s.ledger.hang = true; // the first process is gone

    const chain = s.ledger.fork();
    second = new TableLoop({
      table: 1,
      chain,
      // A new process: its hub has seen no connection at all.
      sink: { publish: () => undefined, sendTo: () => undefined, isOnline: () => false, isWatching: () => false, offlineSince: () => null, keepKey: () => undefined },
      identity: async () => null,
      handIds: createHandIdGenerator(),
      options: { ...TEST_LOOP_OPTIONS, offlineGraceMs: GRACE_MS },
    });
    await second.start();
    await until(() => s.ledger.core.seats.size === 0, "every seat to be cleared", 20_000);

    const { sent } = s.ledger.core;
    expect(s.ledger.core.hands.get(old)?.done).not.toBeNull();
    expect(sent.indexOf("removeSeat")).toBeGreaterThan(Math.max(sent.lastIndexOf("timeout"), sent.lastIndexOf("voidHand")));
    expect(removals(s)).toBe(2);
    expect(s.ledger.core.halted).toBeNull();
    expect((lobby(s, 0) ?? 0n) + (lobby(s, 1) ?? 0n)).toBe(1_000n);
    current = null; // the first loop is hung on purpose and cannot stop
  }, 25_000);

  it("counts a seat that never connected from the moment it was first seen seated", async () => {
    const s = start(seats(2));
    for (const p of s.players) {
      p.online = false;
      p.offlineSince = null;
    }
    const startedAt = Date.now();
    await s.loop.start();
    await until(() => s.ledger.core.seats.size === 0, "every seat to be cleared");
    expect(s.ledger.core.sentAt[0]).toBeGreaterThanOrEqual(startedAt + GRACE_MS);
  });
});

describe("the fake chain's removeSeat, like the contract's", () => {
  it("refuses a seat dealt into the open hand, while the player's own leave marks it", async () => {
    const s = start(seats(2, { silentAction: true }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn != null, "a hand in Betting");
    await expect(s.ledger.removeSeat(1, 1)).rejects.toThrow("removeSeat");
    expect(s.ledger.core.seats.get(1)?.leaving).toBe(false);
    s.ledger.externalLeave(1);
    expect(s.ledger.core.seats.get(1)?.leaving).toBe(true);
    expect(s.ledger.core.halted).toBeNull();
  });
});

describe("a removeSeat that reverts", () => {
  /** The seat changes on the chain between the server's reload and its removeSeat, which then reverts. */
  const beforeRemoval = (s: Scenario, change: () => void): void => {
    const removeSeat = s.ledger.removeSeat.bind(s.ledger);
    s.ledger.removeSeat = (table, seat) => {
      change();
      s.ledger.removeSeat = removeSeat;
      return removeSeat(table, seat);
    };
  };
  const playsOn = async (s: Scenario): Promise<void> => {
    await until(() => s.sink.results().some((r) => !r.voided && r.seats.length === 2), "a hand of the others", 20_000);
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.halted).toBeNull();
    expect(removals(s)).toBe(1);
    expect(notices(s, 2)).toEqual([]);
    expect(s.loop.takeMissedRemoval(player(s, 2).address)).toBeNull();
  };

  it.each<[string, Partial<PlayerSpec>, SetupOptions]>([
    ["a missing session key", { noSessionKey: true }, {}],
    ["a missing seed", { silentSeed: true }, { seedWaitMs: 60, config: { seedTimeout: 1 } }],
    ["two timed-out hands", { silentAction: true }, { config: { actTimeout: 1 } }],
  ])("after the player left from their own wallet does not halt the table: %s", async (_why, spec, options) => {
    const s = start([...seats(2), { seat: 2, stack: 500n, ...spec }], options);
    beforeRemoval(s, () => s.ledger.externalLeave(2));
    await s.loop.start();
    await playsOn(s);
    expect(s.ledger.core.seats.has(2)).toBe(false);
  }, 25_000);

  it("does not halt the table when an offline player left from their own wallet", async () => {
    const s = start(seats(3));
    player(s, 2).online = false;
    beforeRemoval(s, () => s.ledger.externalLeave(2));
    await s.loop.start();
    await playsOn(s);
  });

  it("does not halt the table when the seat is already marked as leaving", async () => {
    const s = start(seats(3));
    player(s, 2).online = false;
    beforeRemoval(s, () => {
      const seat = s.ledger.core.seats.get(2);
      if (seat !== undefined) seat.leaving = true;
    });
    await s.loop.start();
    await playsOn(s);
  });

  it("leaves a new owner of the seat alone", async () => {
    const s = start(seats(2));
    const newcomer: Address = "0x00000000000000000000000000000000000000f7";
    player(s, 1).online = false;
    beforeRemoval(s, () => {
      s.ledger.externalLeave(1);
      s.ledger.core.failNext.add("removeSeat");
      s.ledger.seatPlayer(1, newcomer, 300n, null);
    });
    await s.loop.start();
    await until(() => removals(s) === 1, "the refused removal");
    await pause(50);
    expect(s.ledger.core.seats.get(1)?.owner).toBe(newcomer);
    expect(s.loop.status).not.toBe("halted");
  });

  it("reads again when the first read still shows the seat: that node may lag", async () => {
    const s = start(seats(3));
    player(s, 2).online = false;
    beforeRemoval(s, () => {
      const loadTable = s.ledger.loadTable.bind(s.ledger);
      const stale = loadTable();
      s.ledger.externalLeave(2);
      s.ledger.loadTable = () => {
        s.ledger.loadTable = loadTable;
        return stale;
      };
    });
    await s.loop.start();
    await playsOn(s);
  });

  it("tries again when a removal is refused once after a hand: a node a block behind still shows the hand open", async () => {
    const s = start([...seats(2), { seat: 2, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } });
    s.ledger.core.failNext.add("removeSeat"); // the first removal only, which follows carol's second timed-out hand
    await s.loop.start();
    await until(() => notices(s, 2).length > 0 || s.loop.status === "halted", "carol's removal or a halt", 20_000);
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.halted).toBeNull();
    expect(s.ledger.core.seats.has(2)).toBe(false);
    expect(removals(s)).toBe(2);
  }, 25_000);

  it("still halts the table when the same owner keeps the seat", async () => {
    const s = start(seats(3));
    player(s, 2).online = false;
    refuseRemovals(s.ledger);
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the halt");
    expect(s.sink.lastState().haltReason).toContain("removeSeat of seat 2 reverted");
    expect(s.ledger.core.halted).not.toBeNull();
    expect(notices(s, 2)).toEqual([]);
    expect(s.loop.takeMissedRemoval(player(s, 2).address)).toBeNull();
  });
});
