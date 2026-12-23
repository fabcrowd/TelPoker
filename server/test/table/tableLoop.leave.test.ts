import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const farDeadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const leaveMsg = { type: "leave" as const, table: 1, nonce: "1", signature: SIG };
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("TableLoop leave races", () => {
  it("does not open a hand while a relayed leave is still queued behind it", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    const [alice, bob] = s.players;
    if (alice === undefined || bob === undefined) throw new Error("players");
    alice.online = false;
    await s.loop.start();
    await pause(40);

    // Bob's leave is accepted and queued, but not yet in a block. Alice then comes online: with the leave still ahead of
    // it in the relayer's queue, an openHand sent now would find one seat and revert, and the relayer would halt.
    const release = s.ledger.holdWrites();
    expect(await s.loop.requestLeave(bob.address, { ...leaveMsg, deadline: farDeadline() })).toEqual({ ok: true });
    alice.online = true;
    s.loop.clientOnline();
    await pause(120);
    release();
    await until(() => !s.ledger.core.seats.has(1), "bob's leave to be included");
    await pause(80);

    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.sent).not.toContain("openHand");
  });

  it("does not send openHand when a leave arrives after the seats were read but before the hand is sent", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    const bob = s.players[1];
    if (bob === undefined) throw new Error("players");
    // The loop has read two eligible seats and is checking their session keys when bob's leave is relayed.
    const releaseKeys = s.ledger.holdKeyReads();
    await s.loop.start();
    await pause(60);
    const releaseWrites = s.ledger.holdWrites();
    expect(await s.loop.requestLeave(bob.address, { ...leaveMsg, deadline: farDeadline() })).toEqual({ ok: true });
    releaseKeys();
    await pause(120);
    releaseWrites();
    await until(() => !s.ledger.core.seats.has(1), "bob's leave to be included");
    await pause(100);

    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.sent).not.toContain("openHand");
  });

  it("does not halt when a direct leave lands before the openHand, and opens a hand once two sit again", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    const bob = s.players[1];
    if (bob === undefined) throw new Error("players");
    // openHand passed its simulation and waits for a block; bob leaves from his own wallet, and that lands first.
    const release = s.ledger.holdWrites();
    await s.loop.start();
    await until(() => s.sink.publicLog.some((m) => m.type === "state" && m.state.hand !== null), "a hand being opened");
    await pause(30);
    s.ledger.externalLeave(1);
    release();
    await pause(100);

    expect(s.ledger.core.sent).toContain("openHand"); // it was sent, and reverted
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.openHandId).toBe(0n);

    s.ledger.seatPlayer(1, bob.address, 500n, bob.session.address);
    await until(() => s.sink.results().length >= 1, "a hand after bob sat down again");
    expect(s.ledger.core.halted).toBeNull();
  });

  it("does not remove a seat that left while its hand was voided for a missing seed", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n },
        { seat: 2, stack: 500n, silentSeed: true },
      ],
      { seedWaitMs: 150, config: { seedTimeout: 1 } },
    ));
    const carol = s.players[2];
    if (carol === undefined) throw new Error("players");
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n && s.sink.lastState().hand?.stage === "seeds", "a hand waiting for seeds");
    // Carol never sends her seed but asks to leave: the open hand marks her, the void pays and frees her.
    expect(await s.loop.requestLeave(carol.address, { ...leaveMsg, deadline: farDeadline() })).toEqual({ ok: true });
    await until(() => s.sink.results().some((r) => r.voided), "the hand to be voided");
    await until(() => s.sink.results().some((r) => !r.voided), "a played hand after the void");

    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.sent).not.toContain("removeSeat");
    expect(s.ledger.core.seats.has(2)).toBe(false);
  });
});
