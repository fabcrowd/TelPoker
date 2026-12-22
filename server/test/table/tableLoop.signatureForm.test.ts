// A signature can recover to the session key and still be one the contract refuses (SigLib: v 27 or 28, s at most n/2).
// The server must refuse it too: startHand is sent without a simulation, and a revert there halts the table.
import { actionTypedData, pokerDomain, seedTypedData } from "@telcoinpoker/shared";
import { bytesToHex, type Hex } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import type { Reply } from "../../src/table/handPlay";
import { LEDGER } from "./fakeLedger";
import { highS, lowV, setup, until, type Scenario, type TestPlayer } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  await current?.loop.stop();
  current = null;
});

const domain = pokerDomain(2017, LEDGER);
const FORMS = [
  ["high s", highS],
  ["v 0 or 1", lowV],
] as const;

async function sendSeed(s: Scenario, player: TestPlayer, handId: string, rewrite: (sig: Hex) => Hex): Promise<Reply> {
  const { seat } = player.spec;
  const playerSeed = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const signature = rewrite(await player.session.signTypedData(seedTypedData(domain, { table: 1, handId: BigInt(handId), seat, playerSeed })));
  return s.loop.submitSeed(player.address, { type: "seed", table: 1, handId, seat, playerSeed, signature });
}

async function sendFold(s: Scenario, player: TestPlayer, handId: string, seq: number, rewrite: (sig: Hex) => Hex): Promise<Reply> {
  const deadline = Math.floor(Date.now() / 1000) + 3600;
  const signature = rewrite(await player.session.signTypedData(actionTypedData(domain, { table: 1, handId: BigInt(handId), seq, action: 0, amount: 0n, deadline: BigInt(deadline) })));
  return s.loop.submitAction(player.address, { type: "action", table: 1, handId, seq, action: 0, amount: "0", deadline, signature });
}

const same = (sig: Hex): Hex => sig;

describe.each(FORMS)("a signature rewritten to %s", (_name, rewrite) => {
  it("is refused as a seed, and the normal signature then starts the hand", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentSeed: true }]));
    const bob = s.players[1] as TestPlayer;
    await s.loop.start();
    await until(() => bob.inbox.some((m) => m.type === "seedRequest"), "the seed request");
    const handId = bob.inbox.flatMap((m) => (m.type === "seedRequest" ? [m.handId] : []))[0] as string;

    const refused = await sendSeed(s, bob, handId, rewrite);
    await new Promise((r) => setTimeout(r, 100)); // time for a startHand, if one were sent
    expect(s.ledger.core.halted).toBeNull();
    expect(refused).toEqual({ ok: false, code: "AUTH_FAILED", message: "The seed is not signed by your session key." });
    expect(s.ledger.core.sent).not.toContain("startHand");
    expect(s.loop.status).toBe("running");

    expect(await sendSeed(s, bob, handId, same)).toEqual({ ok: true });
    bob.spec.silentSeed = false; // later hands go on by script, so stop() need not wait for the clock
    await until(() => s.sink.results().length >= 1, "the hand to be played");
    expect(s.sink.results()[0]).toMatchObject({ handId, voided: false });
    expect(s.loop.status).not.toBe("halted");
  });

  it("is refused as an action, and the normal signature is then relayed", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n, silentAction: true }, { seat: 1, stack: 500n }]));
    const alice = s.players[0] as TestPlayer;
    await s.loop.start();
    await until(() => s.sink.publicLog.length > 0 && s.sink.lastState().hand?.turn?.seat === 0, "alice's turn");
    const hand = s.sink.lastState().hand;
    const handId = hand?.handId as string;
    const seq = hand?.turn?.seq as number;

    expect(await sendFold(s, alice, handId, seq, rewrite)).toEqual({ ok: false, code: "AUTH_FAILED", message: "The action is not signed by your session key." });
    expect(s.ledger.core.sent).not.toContain("act");
    expect(s.loop.status).toBe("running");

    expect(await sendFold(s, alice, handId, seq, same)).toEqual({ ok: true });
    alice.spec.silentAction = false; // later hands go on by script, so stop() need not wait for the clock
    await until(() => s.sink.results().length >= 1, "the hand to be played");
    expect(s.sink.results()[0]).toMatchObject({ handId, voided: false });
    expect(s.loop.status).not.toBe("halted");
  });
});
