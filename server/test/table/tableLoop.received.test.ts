import type { PublicTableState, ServerMessage, TurnView } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const states = (s: Scenario): PublicTableState[] =>
  s.sink.publicLog.filter((m): m is Extract<ServerMessage, { type: "state" }> => m.type === "state").map((m) => m.state);
const turns = (s: Scenario): { handId: string; turn: TurnView }[] =>
  states(s).flatMap((state) => (state.hand?.turn ? [{ handId: state.hand.handId, turn: state.hand.turn }] : []));

describe("the public turn after an action arrived", () => {
  it("says received at once, before the chain has the action, and the next turn starts without it", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n, silentAction: true },
      { seat: 1, stack: 500n, silentAction: true },
    ], { config: { actTimeout: 5 } }));
    await s.loop.start();
    await until(() => turns(s).length > 0, "the first turn");
    const first = turns(s)[0]!;
    expect("received" in first.turn).toBe(false);

    const release = s.ledger.holdWrites();
    const player = s.players.find((p) => p.spec.seat === first.turn.seat)!;
    player.spec.silentAction = false;
    player.onState(s.sink.lastState());
    await until(() => s.sink.lastState().hand?.turn?.received === true, "the received turn");
    player.spec.silentAction = true;
    expect(s.sink.lastState().hand?.turn?.seq).toBe(first.turn.seq);
    expect(s.loop.state().hand?.turn?.received).toBe(true);
    expect(s.ledger.core.sent).not.toContain("act");

    release();
    await until(() => turns(s).some((t) => t.turn.seq !== first.turn.seq), "the next turn");
    const next = turns(s).find((t) => t.turn.seq !== first.turn.seq)!;
    expect("received" in next.turn).toBe(false);
  });

  it("does not say it for a refused action", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n, silentAction: true },
      { seat: 1, stack: 500n, silentAction: true },
    ], { config: { actTimeout: 5 } }));
    await s.loop.start();
    await until(() => turns(s).length > 0, "the first turn");
    const { handId, turn } = turns(s)[0]!;
    const player = s.players.find((p) => p.spec.seat === turn.seat)!;
    const reply = await s.loop.submitAction(player.address, {
      type: "action", table: 1, handId, seq: turn.seq, action: 0, amount: "0", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}`,
    });
    expect(reply.ok).toBe(false);
    expect(turns(s).every((t) => !("received" in t.turn))).toBe(true);
  });

  it("never says it for a turn that ends by timeout", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n },
      ],
      { config: { actTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const handId = s.sink.results()[0]?.handId;
    const timedOut = turns(s).filter((t) => t.handId === handId);
    expect(timedOut.length).toBeGreaterThan(0);
    expect(timedOut.every((t) => !("received" in t.turn))).toBe(true);
  });
});
