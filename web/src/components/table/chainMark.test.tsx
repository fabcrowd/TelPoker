// What the felt says about the viewer's cards and the chain: a check mark when they match, words only when something needs a look.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { Stage, type StageProps } from "./Stage";

const CHECKED = "Your cards match the commitment posted on chain for this hand.";
const hole = { handId: "9", seat: 0, cards: [12, 25], salt: "0x11" } as unknown as NonNullable<StageProps["hole"]>;
const state = { ...tableState(), hand: { handId: "9", stage: "betting" as const, buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } };
const stage = (commitment: StageProps["commitment"]) => render(<Stage state={state} mySeat={0} hole={hole} commitment={commitment} result={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={0} onSit={() => undefined} />);

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the chain check beside the viewer's cards", () => {
  it("is a mark named Cards match chain, with no words on the felt", () => {
    stage("match");
    const mark = screen.getByRole("button", { name: "Cards match chain" });
    expect(screen.getByTestId("commitment-ok").contains(mark)).toBe(true);
    expect(mark.querySelector("span")?.className).toBe("sr-only");
    expect(document.body.textContent).not.toContain(CHECKED);
  });

  it.each([
    ["hovering", (mark: HTMLElement) => fireEvent.mouseEnter(mark.parentElement!)],
    ["focusing", (mark: HTMLElement) => fireEvent.focus(mark)],
    ["a tap", (mark: HTMLElement) => fireEvent.click(mark)],
  ])("says what was checked on %s, outside the scaled stage", (_how, act) => {
    stage("match");
    act(screen.getByRole("button", { name: "Cards match chain" }));
    const said = screen.getByText(CHECKED, { exact: false });
    expect(said.textContent).toContain("Cards match chain");
    expect(screen.getByTestId("stage").contains(said)).toBe(false);
  });

  it("draws nothing while it checks, or when it cannot run: no mark that could read as checked", () => {
    stage(null);
    const waiting = screen.getByTestId("commitment-unknown");
    expect(waiting.className).toBe("sr-only");
    expect(waiting.textContent).toBe("Checking chain...");
    expect(screen.getByTestId("own-hole").querySelector("p, button, [data-testid^='commitment-'] svg")).toBeNull();
  });

  it("stays open while its own popover is pressed", () => {
    stage("match");
    const mark = screen.getByRole("button", { name: "Cards match chain" });
    fireEvent.focus(mark);
    const pop = screen.getByText(CHECKED, { exact: false }).closest<HTMLElement>("[tabindex='-1']")!;
    fireEvent.blur(mark, { relatedTarget: pop });
    expect(pop.isConnected).toBe(true);
    fireEvent.blur(pop, { relatedTarget: document.body });
    expect(screen.queryByText(CHECKED, { exact: false })).toBeNull();
  });

  it("closes on Escape when the pointer alone opened it", () => {
    stage("match");
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Cards match chain" }).parentElement!);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByText(CHECKED, { exact: false })).toBeNull();
  });

  it("keeps its words when the chain could not be read, and when the cards do not match", () => {
    stage("unavailable");
    expect(screen.getByTestId("commitment-unknown").textContent).toBe("Chain check unavailable");
    expect(screen.getByTestId("commitment-unknown").querySelector(".sr-only")).toBeNull();
    cleanup();
    stage("mismatch");
    expect(screen.getByRole("alert").textContent).toContain("Warning: these cards do not match");
  });
});
