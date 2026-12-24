// A player with two tabs answers one seed request twice. The first seed wins, and the copy is not an error.
import { pokerDomain, seedTypedData } from "@telcoinpoker/shared";
import { bytesToHex, type Address } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import type { Reply } from "../../src/table/handPlay";
import { LEDGER } from "./fakeLedger";
import { setup, until, type Scenario, type TestPlayer } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  await current?.loop.stop();
  current = null;
});

async function sendSeed(s: Scenario, player: TestPlayer, handId: string, from: Address = player.address): Promise<Reply> {
  const { seat } = player.spec;
  const playerSeed = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const typed = seedTypedData(pokerDomain(2017, LEDGER), { table: 1, handId: BigInt(handId), seat, playerSeed });
  const signature = await player.session.signTypedData(typed);
  return s.loop.submitSeed(from, { type: "seed", table: 1, handId, seat, playerSeed, signature });
}

async function opened(): Promise<{ s: Scenario; alice: TestPlayer; bob: TestPlayer; handId: string; other: string }> {
  const s = (current = setup([
    { seat: 0, stack: 500n, silentSeed: true, silentAction: true },
    { seat: 1, stack: 500n, silentSeed: true, silentAction: true },
  ]));
  const [alice, bob] = s.players as [TestPlayer, TestPlayer];
  await s.loop.start();
  await until(() => bob.inbox.some((m) => m.type === "seedRequest"), "the seed request");
  const handId = bob.inbox.flatMap((m) => (m.type === "seedRequest" ? [m.handId] : []))[0] as string;
  return { s, alice, bob, handId, other: String(BigInt(handId) + 1n) };
}

describe("a second copy of an accepted seed", () => {
  it("is answered without an error while other seats' seeds are awaited, and refused from anyone else", async () => {
    const { s, alice, bob, handId, other } = await opened();
    expect(await sendSeed(s, alice, handId)).toEqual({ ok: true });

    expect(await sendSeed(s, alice, handId)).toEqual({ ok: true });
    expect(await sendSeed(s, alice, handId, bob.address)).toEqual({ ok: false, code: "NOT_SEATED", message: "That seat is not yours." });
    expect(await sendSeed(s, alice, other)).toEqual({ ok: false, code: "STALE", message: "That is not the open hand." });
    expect(s.ledger.core.sent).not.toContain("startHand");
  });

  it("is answered without an error when both copies are checked at once", async () => {
    const { s, alice, handId } = await opened();
    expect(await Promise.all([sendSeed(s, alice, handId), sendSeed(s, alice, handId)])).toEqual([{ ok: true }, { ok: true }]);
  });

  it("is answered without an error after the hand has moved past the seed stage, and refused from anyone else", async () => {
    const { s, alice, bob, handId, other } = await opened();
    expect(await sendSeed(s, alice, handId)).toEqual({ ok: true });
    expect(await sendSeed(s, bob, handId)).toEqual({ ok: true });
    await until(() => s.ledger.core.sent.includes("startHand"), "the hand to start");

    expect(await sendSeed(s, alice, handId)).toEqual({ ok: true });
    const none = { ok: false, code: "STALE", message: "No seed is awaited." };
    expect(await sendSeed(s, alice, handId, bob.address)).toEqual(none);
    expect(await sendSeed(s, alice, other)).toEqual(none);
  });
});
