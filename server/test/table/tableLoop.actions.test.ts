import type { HandActionView, ServerMessage } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { callStation, setup, shover, until, type Scenario, type Strategy } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

/** The hand's last published `actions` list, by hand id (the hand leaves the state once it is settled). */
function actionsOf(s: Scenario, handId: string): HandActionView[] {
  let found: HandActionView[] = [];
  for (const m of s.sink.publicLog) {
    if (m.type === "state" && m.state.hand?.handId === handId && m.state.hand.actions !== undefined) found = m.state.hand.actions;
  }
  return found;
}

const brief = (a: HandActionView[]): string[] => a.map((x) => `${x.seq}:${x.seat}:${x.street}:${x.kind}:${x.amount}:${x.to}`);

/** Plays `moves` on its first turns, then calls or checks. */
const script = (...moves: Strategy[]): Strategy => {
  let turn = 0;
  return (legal) => {
    const move = moves[turn];
    turn += 1;
    return move === undefined ? callStation(legal) : move(legal);
  };
};
const thenCalls = (first: Strategy): Strategy => script(first);

describe("public hand actions", () => {
  it("lists blinds, call, raise, fold and a check-around in order, with amounts and street totals", async () => {
    const s = (current = setup([
      { seat: 0, stack: 1_000n },
      { seat: 1, stack: 1_000n, strategy: thenCalls(() => ({ action: 3, amount: 40n })) },
      { seat: 2, stack: 1_000n, strategy: thenCalls(() => ({ action: 0, amount: 0n })) },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const handId = s.sink.results()[0]?.handId as string;
    expect(brief(actionsOf(s, handId))).toEqual([
      "-2:1:0:smallBlind:5:5",
      "-1:2:0:bigBlind:10:10",
      "0:0:0:call:10:10",
      "1:1:0:raise:35:40",
      "2:2:0:fold:0:10",
      "3:0:0:call:30:40",
      "4:1:1:check:0:0",
      "5:0:1:check:0:0",
      "6:1:2:check:0:0",
      "7:0:2:check:0:0",
      "8:1:3:check:0:0",
      "9:0:3:check:0:0",
    ]);
  });

  it("marks an all-in with a side pot as allIn with the chips each seat added", async () => {
    const s = (current = setup([
      { seat: 0, stack: 100n, strategy: shover },
      { seat: 1, stack: 300n, strategy: shover },
      { seat: 2, stack: 1_000n, strategy: shover },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the all-in hand");
    const handId = s.sink.results()[0]?.handId as string;
    expect(brief(actionsOf(s, handId))).toEqual([
      "-2:1:0:smallBlind:5:5",
      "-1:2:0:bigBlind:10:10",
      "0:0:0:allIn:100:100",
      "1:1:0:allIn:295:300",
      "2:2:0:allIn:990:1000",
    ]);
  });

  it("reports a timeout that folds as timeoutFold", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n },
      ],
      { config: { actTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const handId = s.sink.results()[0]?.handId as string;
    expect(brief(actionsOf(s, handId))).toEqual(["-2:0:0:smallBlind:5:5", "-1:1:0:bigBlind:10:10", "0:0:0:timeoutFold:0:5"]);
  });

  it("reports a raise-to over a zero street bet as bet", async () => {
    // Heads-up: seat 0 is the button and small blind. Seat 1 checks its option, then bets 20 on the flop.
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n, strategy: script(() => ({ action: 1, amount: 0n }), () => ({ action: 3, amount: 20n })) },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const handId = s.sink.results()[0]?.handId as string;
    expect(brief(actionsOf(s, handId)).slice(0, 6)).toEqual([
      "-2:0:0:smallBlind:5:5",
      "-1:1:0:bigBlind:10:10",
      "0:0:0:call:5:10",
      "1:1:0:check:0:10",
      "2:1:1:bet:20:20",
      "3:0:1:call:20:20",
    ]);
  });

  it("gives a reconnecting client the full list in its replayed state", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 1_000n },
        { seat: 1, stack: 1_000n, silentAction: true },
        { seat: 2, stack: 1_000n },
      ],
      { config: { actTimeout: 1 } },
    ));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "seat 1 to be on the clock");
    const live = s.sink.lastState().hand?.actions;
    expect(brief(live ?? [])).toEqual(["-2:1:0:smallBlind:5:5", "-1:2:0:bigBlind:10:10", "0:0:0:call:10:10"]);
    for (const owner of [s.players[0]?.address ?? null, null]) {
      const replay: ServerMessage[] = s.loop.replayFor(owner);
      const state = replay.find((m) => m.type === "state");
      expect(state?.type === "state" && state.state.hand?.actions).toEqual(live);
    }
    // Seat 1 never acts: stop() lets the hand finish, which its short action clock does with a timeout fold.
    await s.loop.stop();
    current = null;
  });
});
