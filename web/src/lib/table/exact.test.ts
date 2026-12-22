import type { PublicTableState } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { emptyTracker, trackState } from "./actionLog";
import { tableState } from "./fixtures";
import { handName, handPhrase } from "./handName";
import { keepPre, resolvePre } from "./preAction";
import { readActions, readPots } from "./serverFields";
import { resultLines } from "./resultLines";

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n * 1000) * (E / 1000n)).toString();
const act = (seq: number, seat: number, kind: string, amount: number, to: number, street = 0) => ({ seq, seat, street, kind, amount: w(amount), to: w(to) });

function withActions(actions: unknown[], street = 0, board: number[] = [], handId = "5"): PublicTableState {
  const s = tableState();
  return { ...s, hand: { handId, stage: "betting", buttonSeat: 0, street, board, pot: "0", betToMatch: "0", turn: null, actions } as never };
}

describe("exact actions from the server", () => {
  it("names every action exactly, including a timeout fold and the blinds", () => {
    const t = trackState(emptyTracker(), withActions([act(1, 1, "smallBlind", 1, 1), act(2, 0, "bigBlind", 2, 2), act(3, 1, "call", 1, 2), act(4, 0, "check", 0, 2), act(5, 1, "timeoutFold", 0, 2)]));
    const text = t.entries.flatMap((e) => (e.type === "action" ? [`${e.username}: ${e.tag.text}`] : []));
    expect(text).toEqual(["bob: Small blind 1.00", "alice: Big blind 2.00", "bob: Call 1.00", "alice: Check", "bob: Fold (timed out)"]);
  });

  it("folds in only the actions it has not seen, and clears tags on a new street", () => {
    const a = trackState(emptyTracker(), withActions([act(1, 0, "raise", 4, 6)]));
    const b = trackState(a, withActions([act(1, 0, "raise", 4, 6), act(2, 1, "call", 4, 6)]));
    expect(b.entries.filter((e) => e.type === "action")).toHaveLength(2);
    const c = trackState(b, withActions([act(1, 0, "raise", 4, 6), act(2, 1, "call", 4, 6), act(3, 0, "check", 0, 0, 1)], 1, [1, 2, 3]));
    expect(c.tags[1]).toBeUndefined();
    expect(c.tags[0]?.text).toBe("Check");
    expect(c.entries.filter((e) => e.type === "street")).toHaveLength(2);
  });

  it("ignores a malformed actions field and falls back", () => {
    expect(readActions(withActions([{ seq: "x" }]).hand!)).toBeNull();
    expect(readActions(tableState({ hand: { handId: "1", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } }).hand!)).toBeNull();
  });

  it("reads pots in award order and rejects a bad shape", () => {
    const good = { pots: [{ amount: w(3), winners: [{ seat: 1, amount: w(3) }] }] };
    expect(readPots(good as never)?.[0]?.winners[0]?.seat).toBe(1);
    expect(readPots({ pots: [{ amount: 3 }] } as never)).toBeNull();
    expect(readPots({} as never)).toBeNull();
  });
});

describe("hand names from public cards", () => {
  // card = suit * 13 + rank (0 = deuce ... 12 = ace)
  it("names a pair, a flush and a royal flush", () => {
    expect(handName([12, 25, 0, 1, 3])).toBe("Pair");
    expect(handName([0, 2, 4, 6, 8])).toBe("Flush");
    expect(handName([8, 9, 10, 11, 12])).toBe("Royal flush");
    expect(handName([1, 2])).toBeNull();
  });
  it("words the phrase", () => {
    expect(handPhrase("Flush")).toBe("a flush");
    expect(handPhrase("Two pair")).toBe("two pair");
  });
});

describe("pre-actions", () => {
  const legal = (o: object) => ({ fold: true, check: false, call: null, raiseMin: null, raiseMax: null, ...o }) as never;
  it("check/fold becomes check when free and fold otherwise", () => {
    expect(resolvePre({ kind: "checkfold" }, legal({ check: true }))?.action).toBe(1);
    expect(resolvePre({ kind: "checkfold" }, legal({ call: w(2) }))?.action).toBe(0);
  });
  it("a queued call is cancelled when the amount to call changed", () => {
    expect(resolvePre({ kind: "call", amount: w(2) }, legal({ call: w(2) }))?.action).toBe(2);
    expect(resolvePre({ kind: "call", amount: w(2) }, legal({ call: w(6) }))).toBeNull();
    expect(keepPre({ kind: "call", amount: w(2) }, 2n * E)).toBe(true);
    expect(keepPre({ kind: "call", amount: w(2) }, 6n * E)).toBe(false);
    expect(keepPre({ kind: "check" }, E)).toBe(false);
    expect(keepPre({ kind: "checkfold" }, 5n * E)).toBe(true);
  });
});

describe("server conventions (negative blind seq, per-hand reset, uncalled chips)", () => {
  it("accepts the blinds' seq -2 and -1 and orders them before seq 0", () => {
    const acts = [act(0, 1, "call", 1, 2), act(-1, 0, "bigBlind", 2, 2), act(-2, 1, "smallBlind", 1, 1)];
    expect(readActions(withActions(acts).hand!)?.map((a) => a.seq)).toEqual([-2, -1, 0]);
    const t = trackState(emptyTracker(), withActions(acts));
    const text = t.entries.flatMap((e) => (e.type === "action" ? [e.tag.text] : []));
    expect(text).toEqual(["Small blind 1.00", "Big blind 2.00", "Call 1.00"]);
  });

  it("does not replay the blinds, and a new hand id starts again from the blinds", () => {
    const first = trackState(emptyTracker(), withActions([act(-2, 1, "smallBlind", 1, 1), act(-1, 0, "bigBlind", 2, 2)], 0, [], "5"));
    const again = trackState(first, withActions([act(-2, 1, "smallBlind", 1, 1), act(-1, 0, "bigBlind", 2, 2), act(0, 1, "call", 1, 2)], 0, [], "5"));
    expect(again.entries.filter((e) => e.type === "action")).toHaveLength(3);
    const next = trackState(again, withActions([act(-2, 0, "smallBlind", 1, 1), act(-1, 1, "bigBlind", 2, 2)], 0, [], "6"));
    expect(next.entries.filter((e) => e.type === "action")).toHaveLength(2);
    expect(next.previous?.handId).toBe("5");
  });

  it("shows a call that emptied the stack as the server names it, all in, and a timeout check as a check", () => {
    const t = trackState(emptyTracker(), withActions([act(0, 1, "allIn", 5, 5), act(1, 0, "check", 0, 0)]));
    const text = t.entries.flatMap((e) => (e.type === "action" ? [e.tag.text] : []));
    expect(text).toEqual(["All in 5.00", "Check"]);
  });

  it("a per-pot line never needs the pots to sum to the payouts (uncalled chips are in the payout, not in a pot)", () => {
    const result = {
      handId: "9", voided: false, board: [], rake: "0", uncalled: w(3),
      seats: [
        { seat: 0, username: "alice", folded: true, hole: null, committed: w(2), payout: "0" },
        { seat: 1, username: "bob", folded: false, hole: null, committed: w(5), payout: w(5) },
      ],
      pots: [{ amount: w(2), winners: [{ seat: 1, amount: w(2) }] }],
    };
    const lines = resultLines(result as never, null);
    expect(lines).toEqual(["bob wins 2.00"]);
  });
});
