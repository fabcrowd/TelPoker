import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { TableLoading } from "./TableLoading";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

const LINE = "A hand starts when a second player sits.";

function alone(patch: Partial<PublicTableState> = {}): PublicTableState {
  const s = tableState();
  return { ...s, status: "idle", seats: [{ ...s.seats[0]!, inHand: false }], ...patch };
}

const area = (state: PublicTableState, mySeat: number | null = 0) => <ActionArea state={state} mySeat={mySeat} nowMs={Date.now()} hint="watching" onAct={() => undefined} />;

describe("alone at a table", () => {
  it("says what starts a hand and offers the invite and the tables with bots", () => {
    render(area(alone()));
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite a friend" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tables with bots" }).getAttribute("href")).toBe("/#tables");
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Waiting for the next hand.");
  });

  it("hands over the table's link", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(area(alone()));
    await act(async () => void fireEvent.click(screen.getByTestId("alone-invite")));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/table/1`);
    expect(screen.getByTestId("alone-invite-status").textContent).toBe("Link copied.");
    // The dock's own status region announces it; a region inside it would say it twice.
    expect(screen.getByTestId("alone-invite-status").getAttribute("role")).toBeNull();
    expect(screen.getByTestId("alone-invite-status").closest("[role=status]")).not.toBeNull();
  });

  it("offers no other table where this one has bots", () => {
    render(area(alone({ houseBots: 2 })));
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Tables with bots" })).toBeNull();
  });

  it.each([
    ["a second player sits", tableState({ status: "idle" }), 0],
    ["another buy-in is on its way", alone({ pending: [{ seat: 1, username: "bob", kind: "buyIn" } as never] }), 0],
    ["I only watch", alone(), null],
    ["the table is closed", alone({ status: "stopped" }), 0],
  ])("says nothing when %s", (_name, state, mySeat) => {
    render(area(state, mySeat));
    expect(screen.queryByText(LINE)).toBeNull();
  });
});

describe("the loading placeholder", () => {
  it("keeps its words for screen readers and says it is busy", () => {
    render(<TableLoading bar />);
    const box = screen.getByTestId("table-loading");
    expect(box.getAttribute("aria-busy")).toBe("true");
    expect(box.textContent).toBe("Loading the table...");
    expect(screen.getByText("Loading the table...").className).toContain("sr-only");
  });
});
