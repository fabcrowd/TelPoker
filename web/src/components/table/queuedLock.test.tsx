import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { PENDING_TIMEOUT_MS } from "./ActionBar";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const TWO = (2n * 10n ** 18n).toString();
const spot = (seat: number, seq: number): PublicTableState => ({
  ...tableState(),
  hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: TWO, betToMatch: TWO, turn: { seat, seq, legal: { fold: true, check: false, call: TWO, raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 90_000 } },
});
const pending = (): string | null => screen.getByTestId("action-bar").getAttribute("data-pending");

/** Queues Call any on the other player's turn, then gives me the turn, so the queued call goes out. */
async function sendQueued(refusalSeq: number) {
  const onAct = vi.fn(async () => true);
  const mine = spot(0, 2);
  const at = (state: PublicTableState, seq: number) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" refusal={seq > 0 ? "Refused." : null} refusalSeq={seq} onAct={onAct} />;
  const { rerender } = render(at(spot(1, 1), refusalSeq));
  fireEvent.click(screen.getByTestId("pre-callany"));
  rerender(at(mine, refusalSeq));
  await act(async () => undefined);
  expect(onAct).toHaveBeenCalledTimes(1);
  return { onAct, refuse: (seq: number) => rerender(at(mine, seq)) };
}

describe("the lock after a queued action was sent", () => {
  it("ends when the server refuses it, also with the same words as an earlier refusal, and does not send it again", async () => {
    const { onAct, refuse } = await sendQueued(3);
    expect(pending()).toBe("true");
    refuse(4);
    expect(pending()).toBe("false");
    expect(onAct).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("act-call"));
    expect(onAct).toHaveBeenCalledTimes(2);
  });

  it("ends after the bar's own pending timeout when nothing comes back", async () => {
    await sendQueued(0);
    act(() => void vi.advanceTimersByTime(PENDING_TIMEOUT_MS - 100));
    expect(pending()).toBe("true");
    act(() => void vi.advanceTimersByTime(200));
    expect(pending()).toBe("false");
  });
});
