import { readFileSync } from "node:fs";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, trackState } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { ActionLog } from "./ActionLog";
import { SeatView, type SeatViewProps } from "./SeatView";

afterEach(cleanup);

const seat = tableState().seats[0];
const base: SeatViewProps = {
  seatNo: 0, at: [0, 0], side: "c", seat, isHero: false, isTurn: false, clock: null, clockLow: false,
  pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: vi.fn(),
};

describe("SeatView feedback", () => {
  it("draws my sent action as a pending tag in place of the earlier one", () => {
    render(<SeatView {...base} isHero action={{ kind: "bb", text: "Big blind 2.00" }} pendingAction={{ kind: "check", text: "Check" }} />);
    const tag = screen.getByTestId("seat-0-action-pending");
    expect(tag.className).toBe("tp-act check is-pending");
    expect(tag.textContent).toBe("Check, sent");
    expect(tag.querySelector(".tp-spinner")).not.toBeNull();
    expect(screen.queryByTestId("seat-0-action")).toBeNull();
  });

  it("draws a pending fold as a Fold tag before the seat has folded", () => {
    render(<SeatView {...base} isHero pendingAction={{ kind: "fold", text: "Fold" }} />);
    const tag = screen.getByTestId("seat-0-action-pending");
    expect(tag.className).toBe("tp-act fold is-pending");
    expect(tag.textContent).toBe("Fold, sent");
  });

  it("shows a short Joining label with a spinner while another player's buy-in is pending", () => {
    render(<SeatView {...base} seat={undefined} pendingBuyIn />);
    expect(screen.getByTestId("seat-0-pending").textContent).toContain("Joining");
    expect(screen.getByTestId("seat-0-plate")).toBeTruthy();
  });


  it("tags a house bot by its name, and nobody else", () => {
    const { rerender } = render(<SeatView {...base} seat={{ ...seat!, bot: true }} />);
    expect(screen.getByTestId("seat-0-bot").textContent).toBe("BOT");
    rerender(<SeatView {...base} />);
    expect(screen.queryByTestId("seat-0-bot")).toBeNull();
  });

  it("on a phone moves the tag to the avatar, so a bot's name has the whole row", () => {
    render(<SeatView {...base} seat={{ ...seat!, username: "bot_ada", bot: true }} />);
    const badge = screen.getByTestId("seat-0-bot-badge");
    const nameRow = screen.getByTitle("bot_ada").closest(".name")!;
    expect(badge.textContent).toBe("BOT");
    expect(nameRow.contains(badge)).toBe(false);
    expect(badge.closest(".tp-avatar")).not.toBeNull();
    // jsdom applies no stylesheet, so the two rules that pick one of the tags by width are read from the file.
    const css = readFileSync("src/components/table/Table.module.css", "utf8");
    expect(css).toMatch(/^\.botBadge \{ display: none; \}/m);
    expect(css).toMatch(/\.tp-stage\.portrait\) \.botBadge \{[^}]*display: block/);
    expect(css).toMatch(/\.tp-stage\.portrait\) \.botRowTag \{ display: none; \}/);
  });

  // The plate grows by the button and the seat is centred on its spot: at the top of the phone's felt the BOT tag left it.
  it("on a phone makes room at a top seat with the Take button, so its BOT tag stays on the felt", () => {
    const css = readFileSync("src/components/table/Table.module.css", "utf8");
    expect(css).toMatch(/^:global\(\.tp-stage\.portrait \.tp-seat\[data-side="t"\]\):has\(\.takeSeat\) \{ translate: 0 \d+px; \}/m);
  });

  // Every seat, tag, bet and dealer position is tuned to the plate without the button.
  it("gives the Take button the room of the stack line, so the plate keeps its height", () => {
    render(<SeatView {...base} seat={{ ...seat!, bot: true }} take />);
    // The figure stays in the page, unseen: the browser run reads a seat's stack to know that it is occupied.
    expect(screen.getByTestId("seat-0-plate").contains(screen.getByTestId("seat-0-stack"))).toBe(true);
    const css = readFileSync("src/components/table/Table.module.css", "utf8");
    expect(css).toMatch(/^:global\(\.tp-plate\):has\(\.takeSeat\) :global\(\.stack\) \{ display: none; \}/m);
    const lamp = readFileSync("src/app/table/lamplight.css", "utf8");
    const size = /^\.tp-stage \.tp-plate \.stack \{ font-size: (.+); \}/m.exec(lamp)?.[1];
    expect(size).toBeDefined();
    expect(css).toContain(`:global(.tp-stage:not(.portrait)) .takeSeat { min-height: 0; height: calc(1.15 * ${size}); vertical-align: top; }`);
  });

  it("names the Take button by its seat, as two bot seats offer two", () => {
    render(<SeatView {...base} seatNo={2} seat={{ ...seat!, bot: true }} take />);
    expect(screen.getByRole("button", { name: "Take this seat, seat 3" }).textContent).toBe("Take this seat");
  });

  it("draws the Take button above the bot's cards, which lie over its edge on a phone", () => {
    const css = readFileSync("src/components/table/Table.module.css", "utf8");
    const cards = Number(/^\.cardsBox \{[^}]*z-index: (\d+)/m.exec(css)?.[1]);
    expect(Number(/^\.takeSeat \{[^}]*z-index: (\d+)/m.exec(css)?.[1])).toBeGreaterThan(cards);
  });

  it("has no badge for a visitor", () => {
    render(<SeatView {...base} />);
    expect(screen.queryByTestId("seat-0-bot-badge")).toBeNull();
  });

  it("shows the seat's last action with its amount", () => {
    render(<SeatView {...base} action={{ kind: "raise", text: "Raise to 6.00" }} />);
    expect(screen.getByTestId("seat-0-action").textContent).toBe("Raise to 6.00");
  });

  it("shows seconds on the acting seat only", () => {
    const { rerender } = render(<SeatView {...base} isTurn clock={0.5} seconds={12} />);
    expect(screen.getByTestId("seat-0-seconds").textContent).toBe("12");
    rerender(<SeatView {...base} seconds={12} />);
    expect(screen.queryByTestId("seat-0-seconds")).toBeNull();
  });

  it("shows Sitting down on an empty seat after the click", () => {
    render(<SeatView {...base} seat={undefined} canSit sitting />);
    expect(screen.getByTestId("seat-0-sitting").textContent).toContain("Sitting");
    expect(screen.queryByTestId("sit-here-0")).toBeNull();
  });

  it("shows Leaving after this hand at once", () => {
    render(<SeatView {...base} pendingLeave />);
    expect(screen.getByTestId("seat-0").textContent).toContain("Leaving after this hand");
  });
});

describe("ActionLog", () => {
  it("lists the hand and opens the previous hand", () => {
    let t = trackState(emptyTracker(), tableState({ hand: { handId: "1", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } }));
    t = trackState(t, tableState({ hand: { handId: "2", stage: "betting", buttonSeat: 0, street: 1, board: [0, 14, 27], pot: "0", betToMatch: "0", turn: null } }));
    render(<ActionLog tracker={t} defaultOpen />);
    expect(screen.getByText("Flop")).toBeTruthy();
    expect(screen.getByTestId("action-log-previous").textContent).toContain("Previous hand 1");
    fireEvent.click(screen.getByTestId("action-log-toggle"));
    expect(screen.queryByText("Flop")).toBeNull();
  });
});
