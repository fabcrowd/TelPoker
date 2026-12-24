import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../../src/table/handPlay";
import type { PlayerCall } from "../../src/table/types";
import { FakeLedger } from "./fakeLedger";
import { setup, until, type Scenario, type SetupOptions } from "./harness";

/** The most buy-ins and claims a table lets wait: the contract's largest table. */
const CEILING = 9;

/** A chain whose buy-in and leave simulations wait until the test answers them, like a slow RPC. */
class HeldLedger extends FakeLedger {
  readonly asked: PlayerCall["kind"][] = [];
  readonly #held: { resolve: (why: string | null) => void; reject: (error: Error) => void }[] = [];
  holding = true;

  override simulate(call: PlayerCall): Promise<string | null> {
    if (call.kind === "act") return super.simulate(call);
    this.asked.push(call.kind);
    if (!this.holding) return Promise.resolve(null);
    return new Promise((resolve, reject) => this.#held.push({ resolve, reject }));
  }

  /** Answers the oldest held simulation: null lets it through, a string is the chain's refusal. */
  answer(why: string | null): void {
    this.#next().resolve(why);
  }

  fail(): void {
    this.#next().reject(new Error("rpc down"));
  }

  /** From now on nothing waits, and what waits is refused, so the loop can stop. */
  open(): void {
    this.holding = false;
    for (const held of this.#held.splice(0)) held.resolve("test over");
  }

  #next() {
    const held = this.#held.shift();
    if (held === undefined) throw new Error("no simulation is waiting");
    return held;
  }
}

let current: { s: Scenario; ledger: HeldLedger } | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") });
});
afterEach(async () => {
  if (current !== null) {
    current.ledger.open();
    await current.s.loop.stop();
  }
  current = null;
  vi.useRealTimers();
});

const SIG = `0x${"11".repeat(65)}` as const;
const deadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const buyIn = (seat: number, nonce = "1") => ({ type: "buyIn" as const, table: 1, seat, amount: "500", nonce, deadline: deadline(), signature: SIG });
const leave = (nonce = "1") => ({ type: "leave" as const, table: 1, nonce, deadline: deadline(), signature: SIG });
const claim = (seat: number) => ({ type: "claimSeat" as const, table: 1, seat, claimId: "claim-1" });
const stranger = (): Address => privateKeyToAccount(generatePrivateKey()).address;
const RATE_LIMITED = { ok: false, code: "RATE_LIMITED" };

/** Alice sits alone in seat 0, so no hand opens and only requests use the queue. */
async function table(options: SetupOptions = {}) {
  const ledger = new HeldLedger();
  const identity = options.identity ?? (async () => ({ username: "guest", country: "US" }));
  const s = setup([{ seat: 0, stack: 500n }], { ...options, identity }, ledger);
  current = { s, ledger };
  await s.loop.start();
  const alice = s.players[0];
  if (alice === undefined) throw new Error("players");
  return { s, ledger, alice: alice.address };
}

/** The replies that have come in so far, by the order of asking; undefined for one still waiting. */
function track(requests: Promise<Reply>[]): (Reply | undefined)[] {
  const replies: (Reply | undefined)[] = requests.map(() => undefined);
  requests.forEach((request, i) => void request.then((reply) => (replies[i] = reply), () => undefined));
  return replies;
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

describe("a player's requests at a table", () => {
  it("refuses repeated buy-ins of one owner at once, so a leave is simulated right after the first", async () => {
    const { s, ledger, alice } = await table();
    const carol = stranger();
    const replies = track([1, 2, 3, 4, 5].map((n) => s.loop.requestBuyIn(carol, buyIn(2, String(n)))));
    // A buy-in reads the identity before it queues, so the leave is sent once the buy-ins have their places.
    await until(() => ledger.asked.length === 1, "the first simulation");
    await settle();
    const left = s.loop.requestLeave(alice, leave());
    expect(replies.slice(1)).toEqual([1, 2, 3, 4].map(() => expect.objectContaining({ ...RATE_LIMITED, message: "Your earlier request is still being handled." })));
    expect(replies[0]).toBeUndefined();

    ledger.answer("BadSignature");
    await until(() => ledger.asked.length === 2, "the second simulation");
    expect(ledger.asked[1]).toBe("leave");
    ledger.answer(null);
    expect(await left).toEqual({ ok: true });
  });

  it("lets the same owner ask again once the earlier buy-in is answered", async () => {
    const { s, ledger } = await table();
    const carol = stranger();
    const first = s.loop.requestBuyIn(carol, buyIn(2, "1"));
    await until(() => ledger.asked.length === 1, "the first simulation");
    ledger.answer("BadSignature");
    expect(await first).toMatchObject({ ok: false, code: "REJECTED" });

    const second = s.loop.requestBuyIn(carol, buyIn(2, "2"));
    await until(() => ledger.asked.length === 2, "the second simulation");
    ledger.answer(null);
    expect(await second).toEqual({ ok: true });
  });

  it("counts each kind by itself: a waiting buy-in blocks neither the owner's claim nor the owner's leave, and each waits once", async () => {
    const { s, ledger, alice } = await table();
    const carol = stranger();
    const first = s.loop.requestBuyIn(carol, buyIn(2));
    await until(() => ledger.asked.length === 1, "the buy-in's simulation");
    const replies = track([
      first,
      s.loop.requestLeave(carol, leave("1")),
      s.loop.requestLeave(carol, leave("2")),
      s.loop.requestClaim(carol, claim(0)),
      s.loop.requestClaim(carol, claim(0)),
      s.loop.requestLeave(alice, leave()),
    ]);
    await settle();
    expect(replies).toEqual([undefined, undefined, expect.objectContaining(RATE_LIMITED), undefined, expect.objectContaining(RATE_LIMITED), undefined]);
  });

  it("refuses buy-ins and claims past the ceiling of a table, and never a leave", async () => {
    const { s, ledger, alice } = await table();
    const replies = track(Array.from({ length: CEILING + 2 }, () => s.loop.requestBuyIn(stranger(), buyIn(2))));
    await until(() => ledger.asked.length === 1, "the first simulation");
    await settle();
    expect(replies.slice(0, CEILING)).toEqual(Array.from({ length: CEILING }, () => undefined));
    expect(replies.slice(CEILING)).toEqual([expect.objectContaining(RATE_LIMITED), expect.objectContaining(RATE_LIMITED)]);
    expect(await s.loop.requestClaim(stranger(), claim(0))).toMatchObject(RATE_LIMITED);

    const left = s.loop.requestLeave(alice, leave());
    for (let i = 1; i <= CEILING; i++) {
      await until(() => ledger.asked.length === i, `simulation ${i}`);
      ledger.answer("BadSignature");
    }
    await until(() => ledger.asked.length === CEILING + 1, "the leave's simulation");
    ledger.answer(null);
    expect(await left).toEqual({ ok: true });

    // The places come free with the queue.
    const next = s.loop.requestBuyIn(stranger(), buyIn(2));
    await until(() => ledger.asked.length === CEILING + 2, "the next buy-in's simulation");
    ledger.answer(null);
    expect(await next).toEqual({ ok: true });
  });

  it("frees an owner's mark when the simulation throws", async () => {
    const { s, ledger } = await table();
    const carol = stranger();
    const first = s.loop.requestBuyIn(carol, buyIn(2, "1"));
    const failed = expect(first).rejects.toThrow("rpc down");
    await until(() => ledger.asked.length === 1, "the first simulation");
    ledger.fail();
    await failed;

    const second = s.loop.requestBuyIn(carol, buyIn(2, "2"));
    await until(() => ledger.asked.length === 2, "the second simulation");
    ledger.answer(null);
    expect(await second).toEqual({ ok: true });
  });

  it("frees an owner's mark when the identity read before the queue throws", async () => {
    let broken = false;
    const { s, ledger } = await table({
      identity: async () => {
        if (broken) throw new Error("database down");
        return { username: "guest", country: "US" };
      },
    });
    const carol = stranger();
    broken = true;
    await expect(s.loop.requestBuyIn(carol, buyIn(2, "1"))).rejects.toThrow("database down");
    broken = false;
    const second = s.loop.requestBuyIn(carol, buyIn(2, "2"));
    await until(() => ledger.asked.length === 1, "the simulation");
    ledger.answer(null);
    expect(await second).toEqual({ ok: true });
  });
});
