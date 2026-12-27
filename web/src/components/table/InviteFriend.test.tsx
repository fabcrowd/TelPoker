import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InviteFriend } from "./InviteFriend";
import { InviteSeats } from "./InvitePanel";

const url = (): string => `${window.location.origin}/table/3`;

/** jsdom has neither `share` nor `clipboard`; each test defines what its browser has. */
function define(name: "share" | "clipboard", value: unknown): void {
  Object.defineProperty(navigator, name, { configurable: true, value });
}
const clipboard = (writeText = vi.fn(async (_text: string) => undefined)) => {
  define("clipboard", { writeText });
  return writeText;
};
async function press(id: string): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByTestId(id)));
}
const panel = (): HTMLElement | null => screen.queryByRole("dialog");
const field = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>("invite-link");
const status = (): string => screen.getByTestId("invite-status").textContent ?? "";

const view = (seats: { free: number | null; myTurn: boolean }) => (
  <InviteSeats.Provider value={seats}>
    <InviteFriend table={3} />
  </InviteSeats.Provider>
);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("invite a friend", () => {
  it("says what it does, and keeps the button outside the closed fold", () => {
    render(<InviteFriend table={3} />);
    expect(screen.getByRole("heading", { name: "Play with a friend" })).toBeTruthy();
    const details = screen.getByText("Send the link to this table. A friend can watch at once and sit down after the get-started steps.").closest("details")!;
    expect(details.open).toBe(false);
    expect(screen.getByRole("button", { name: "Invite" })).toBe(screen.getByTestId("invite-friend"));
    expect(screen.getByTestId("invite-friend").closest("details")).toBeNull();
    expect(panel()).toBeNull();
  });

  it("opens a panel with the link and nothing else in it, and moves focus into it", async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    define("share", share);
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    expect(screen.getByRole("dialog", { name: "Invite a friend to Table 3" })).toBe(panel());
    expect(field().value).toBe(url());
    expect(field().value).not.toContain("?");
    expect(field().readOnly).toBe(true);
    expect(panel()!.contains(document.activeElement)).toBe(true);
    expect(share).not.toHaveBeenCalled();
  });

  it("copies the link even where there is a share sheet, and says Copied for 3 seconds", async () => {
    const writeText = clipboard();
    const share = vi.fn(async (_data: ShareData) => undefined);
    define("share", share);
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    await press("invite-copy");
    expect(writeText).toHaveBeenCalledWith(url());
    expect(share).not.toHaveBeenCalled();
    expect(screen.getByTestId("invite-copy").textContent).toBe("Copied");
    expect(screen.getByTestId("invite-status").getAttribute("role")).toBe("status");
    expect(status()).toBe("Link copied.");
    act(() => void vi.advanceTimersByTime(2_999));
    expect(screen.getByTestId("invite-copy").textContent).toBe("Copied");
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByTestId("invite-copy").textContent).toBe("Copy link");
    expect(status()).toBe("");
  });

  it("leaves no timer behind when it goes away", async () => {
    clipboard();
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    // jsdom queues zero-length timers of its own for focus and selection: they are run before counting.
    act(() => void vi.advanceTimersByTime(0));
    await press("invite-copy");
    act(() => void vi.advanceTimersByTime(0));
    expect(vi.getTimerCount()).toBe(1);
    cleanup();
    act(() => void vi.advanceTimersByTime(0));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["refuses", () => void clipboard(vi.fn(async (_text: string) => Promise.reject(new Error("denied"))))],
    ["is missing", () => undefined],
  ])("selects the link and says how to copy it when the clipboard %s", async (_name, setUp) => {
    setUp();
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    await press("invite-copy");
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe(0);
    expect(field().selectionEnd).toBe(url().length);
    expect(status()).toBe("Press and hold to copy");
    expect(screen.getByTestId("invite-copy").textContent).toBe("Copy link");
  });

  it("offers Share only where there is a share sheet, with the link alone", async () => {
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    expect(screen.queryByTestId("invite-share")).toBeNull();
    cleanup();
    const share = vi.fn(async (_data: ShareData) => undefined);
    define("share", share);
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    await press("invite-share");
    expect(share).toHaveBeenCalledWith({ title: "TelcoinPoker", text: "Join me at table 3 on TelcoinPoker.", url: url() });
  });

  it.each([
    ["AbortError", 0],
    ["InvalidStateError", 0],
    ["NotAllowedError", 1],
  ])("after a share that fails with %s copies %i times", async (name, copies) => {
    const writeText = clipboard();
    define("share", vi.fn(async () => Promise.reject(new DOMException("x", name))));
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    await press("invite-share");
    expect(writeText).toHaveBeenCalledTimes(copies);
  });

  it.each([
    [2, "2 seats are free now."],
    [1, "1 seat is free now."],
    [0, "The table is full; your friend can watch until a seat is free."],
  ])("with %i free seats says so", async (free, line) => {
    render(view({ free, myTurn: false }));
    await press("invite-friend");
    expect(screen.getByTestId("invite-seats").textContent).toBe(line);
  });

  it.each([
    ["Escape", () => void fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
    ["a tap outside", () => void fireEvent.click(screen.getByTestId("invite-backdrop"))],
  ])("closes on %s and gives focus back", async (_name, close) => {
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    act(close);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("invite-friend"));
  });

  it("stays open for a tap inside", async () => {
    render(<InviteFriend table={3} />);
    await press("invite-friend");
    await press("invite-panel");
    expect(panel()).not.toBeNull();
  });

  it("does not open over the player's running turn", async () => {
    render(view({ free: 1, myTurn: true }));
    expect(screen.getByTestId("invite-friend").getAttribute("aria-disabled")).toBe("true");
    await press("invite-friend");
    expect(panel()).toBeNull();
  });

  it("closes by itself when the turn becomes the player's", async () => {
    const { rerender } = render(view({ free: 1, myTurn: false }));
    await press("invite-friend");
    rerender(view({ free: 1, myTurn: true }));
    expect(panel()).toBeNull();
  });
});
