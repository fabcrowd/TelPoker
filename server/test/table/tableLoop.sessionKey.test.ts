import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type PlayerSpec, type Scenario, type TestPlayer } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  await current?.loop.stop();
  current = null;
});

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const seats: PlayerSpec[] = [0, 1].map((seat) => ({ seat, stack: 500n }));
const player = (s: Scenario, i: number): TestPlayer => s.players[i] as TestPlayer;
const opened = (s: Scenario): number => s.ledger.core.sent.filter((k) => k === "openHand").length;

describe("the session keys before a hand", () => {
  it("hands the sink the key the chain returned for each eligible seat", async () => {
    const s = (current = setup(seats));
    await s.loop.start();
    await until(() => opened(s) === 1, "a hand");
    expect(s.sink.keptKeys.slice(0, 2)).toEqual(s.players.map((p) => ({ owner: p.address, key: p.session.address })));
  });

  it("opens no hand on a pass that signed a seated player out", async () => {
    const s = (current = setup(seats));
    const bob = player(s, 1);
    let calls = 0;
    // What the hub does when the player's only page proved a replaced key.
    s.sink.keepKey = (owner) => {
      if (owner !== bob.address) return;
      calls += 1;
      bob.online = false;
    };
    await s.loop.start();
    await until(() => calls === 1, "the sign-out");
    await pause(100);
    expect(opened(s)).toBe(0);
    expect(s.loop.status).toBe("idle");
  });
});
