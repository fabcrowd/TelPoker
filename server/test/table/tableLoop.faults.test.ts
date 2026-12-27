import { Phase } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import { TEST_LOOP_OPTIONS, setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const farDeadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const timedOut = (s: Scenario): boolean => [...s.ledger.core.acted.values()].flat().some((e) => e.timedOut);

describe("TableLoop faults", () => {
  it("times out a silent seat when the clock passes lastProgress + actTimeout, with no block made in between", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n, silentAction: true },
      ],
      { config: { actTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.ledger.core.sent.includes("timeout"), "the timeout call");
    // Nothing but the timeout itself made the block after the last progress: the call went out when the clock passed it.
    const at = s.ledger.core.sent.indexOf("timeout");
    const lastProgressS = Math.floor((s.ledger.core.sentAt[at - 1] as number) / 1000);
    expect(Math.floor((s.ledger.core.sentAt[at] as number) / 1000)).toBeGreaterThanOrEqual(lastProgressS + 1);
    await until(() => s.sink.results().length >= 1 && timedOut(s), "a timeout and a result");
    // The hand waits out real seconds (actTimeout 1 plus the skew allowance): about 5.1 s alone, over vitest's 5 s default.
  }, 15_000);

  it("times a leaver out at once and pays it when the hand settles", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n, silentAction: true },
        { seat: 2, stack: 500n },
      ],
    ));
    await s.loop.start();
    const bob = s.players[1];
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "bob's turn");
    const reply = await s.loop.requestLeave(bob?.address as `0x${string}`, { type: "leave", table: 1, nonce: "1", deadline: farDeadline(), signature: SIG });
    expect(reply.ok).toBe(true);
    await until(() => s.sink.results().length >= 1, "the hand to finish without waiting for the clock");
    await until(() => !s.ledger.core.seats.has(1), "bob's seat to be paid and freed");
    expect(timedOut(s)).toBe(true);
    expect(s.ledger.core.lobby.get(bob?.address.toLowerCase() ?? "")).toBeGreaterThan(0n);
  });

  it("voids a hand when a seed is missing, removes that seat and opens the next hand without it", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n },
        { seat: 2, stack: 500n, silentSeed: true },
      ],
      { seedWaitMs: 80, config: { seedTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.sink.results().some((r) => !r.voided), "a played hand after the void");
    const sent = s.ledger.core.sent;
    // The silent seed is voided by the clock alone: openHand is followed straight by voidHand, no block in between.
    expect(sent.slice(sent.indexOf("openHand"), sent.indexOf("voidHand") + 1)).toEqual(["openHand", "voidHand"]);
    const openedS = Math.floor((s.ledger.core.sentAt[sent.indexOf("openHand")] as number) / 1000);
    expect(Math.floor((s.ledger.core.sentAt[sent.indexOf("voidHand")] as number) / 1000)).toBeGreaterThanOrEqual(openedS + 1);
    expect(sent.indexOf("voidHand")).toBeGreaterThan(-1);
    expect(sent.indexOf("removeSeat")).toBeGreaterThan(sent.indexOf("voidHand"));
    expect(s.ledger.core.seats.has(2)).toBe(false);
    expect(s.players[2]?.inbox.some((m) => m.type === "error" && m.code === "REMOVED")).toBe(true);
    const played = s.sink.results().find((r) => !r.voided);
    expect(played?.seats.map((x) => x.seat)).toEqual([0, 1]);
  });

  it("removes a seat whose session key is missing, with a message, and plays on", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n, noSessionKey: true },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand");
    expect(s.ledger.core.sent).toContain("removeSeat");
    expect(s.players[2]?.inbox.find((m) => m.type === "error" && m.code === "REMOVED")).toMatchObject({ table: 1 });
  });

  it("reloads the step from the chain when another submission won the seq (act returns false)", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
    ]));
    s.ledger.core.beforeAct = () => s.ledger.externalTimeout(s.ledger.core.openHandId);
    await s.loop.start();
    await until(() => s.sink.results().length >= 2, "two hands");
    expect(s.loop.status).not.toBe("halted");
    expect([...s.ledger.core.acted.values()].flat()[0]?.timedOut).toBe(true);
  });

  it("halts on a revert, reports it, and refuses later requests", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    s.ledger.core.failNext.add("dealStreet");
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the table to halt");
    expect(s.sink.lastState().haltReason).toContain("dealStreet reverted");
    const writes = s.ledger.core.sent.length;
    const reply = await s.loop.requestBuyIn(s.players[0]?.address as `0x${string}`, {
      type: "buyIn", table: 1, seat: 3, amount: "100", nonce: "2", deadline: farDeadline(), signature: SIG,
    });
    expect(reply).toMatchObject({ ok: false, code: "HALTED" });
    await new Promise((r) => setTimeout(r, 60));
    expect(s.ledger.core.sent.length).toBe(writes);
  });

  it("waits out and voids a hand left open by an earlier process, with a fresh hand id after", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n, silentAction: true },
      ],
      // The second loop's later hands get no seeds (the players answer the first loop) and are voided by the clock.
      { config: { actTimeout: 1, settleTimeout: 2, seedTimeout: 2 } },
    ));
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n && s.sink.lastState().hand?.turn !== null && s.sink.lastState().hand?.turn !== undefined, "a hand in Betting");
    const oldId = s.ledger.core.openHandId;
    s.ledger.hang = true; // the first process is gone

    const second = new TableLoop({
      table: 1,
      chain: s.ledger.fork(),
      sink: s.sink,
      identity: async () => ({ username: "x", country: "US" }),
      handIds: createHandIdGenerator(),
      options: { ...TEST_LOOP_OPTIONS, seedWaitMs: 100 },
    });
    const before = Date.now();
    await second.start();
    // The table says why nothing moves, and about when it goes on.
    await until(() => second.state().recovering !== undefined, "the table to say it is recovering");
    expect(second.state().recovering!.untilMs).toBeGreaterThan(before);
    expect(second.status).toBe("running");
    await until(() => s.ledger.core.hands.get(oldId)?.done === Phase.Voided, "the old hand to be voided");
    expect(s.ledger.core.sent).toContain("timeout");
    await until(() => second.state().recovering === undefined, "the interrupted hand to be over");
    await until(() => s.ledger.core.hands.size >= 2, "a new hand");
    expect([...s.ledger.core.hands.keys()].every((id, i, all) => all.indexOf(id) === i)).toBe(true);
    expect([...s.ledger.core.hands.keys()].filter((id) => id !== oldId).every((id) => id > oldId)).toBe(true);
    await second.stop();
    current = null; // the first loop is hung on purpose and cannot stop
  }, 20_000);

  it("shows buy-ins as pending until included, in arrival order, and refuses bad ones", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 0n, silentSeed: true },
    ]));
    s.ledger.core.seats.delete(2);
    const carol = s.players[2];
    const address = carol?.address as `0x${string}`;
    const msg = (seat: number, amount: string) => ({ type: "buyIn" as const, table: 1, seat, amount, nonce: String(seat), deadline: farDeadline(), signature: SIG });
    await s.loop.start();
    expect(await s.loop.requestBuyIn(address, msg(0, "200"))).toMatchObject({ ok: false, code: "REJECTED" });
    expect(await s.loop.requestBuyIn(address, msg(3, "50"))).toMatchObject({ ok: false, code: "REJECTED" });
    expect(await s.loop.requestBuyIn("0x00000000000000000000000000000000000000f1", msg(3, "200"))).toMatchObject({ ok: false, code: "NO_PROFILE" });
    expect(await s.loop.requestBuyIn(address, msg(3, "200"))).toEqual({ ok: true });
    expect(await s.loop.requestBuyIn(address, msg(4, "200"))).toMatchObject({ ok: false, code: "REJECTED" });
    expect(s.sink.lastState().pending).toEqual([expect.objectContaining({ kind: "buyIn", username: "carol", seat: 3, amount: "200" })]);
    await until(() => s.ledger.core.seats.has(3) && s.sink.lastState().pending.length === 0, "the buy-in to be included");
    expect(s.sink.lastState().seats.some((x) => x.username === "carol")).toBe(true);
  });
});
