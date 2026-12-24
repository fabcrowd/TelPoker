import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InviteFriend } from "./InviteFriend";

const url = (): string => `${window.location.origin}/table/3`;

/** jsdom has neither `share` nor `clipboard`; each test defines what its browser has. */
function define(name: "share" | "clipboard", value: unknown): void {
  Object.defineProperty(navigator, name, { configurable: true, value });
}
const clipboard = (writeText = vi.fn(async (_text: string) => undefined)) => {
  define("clipboard", { writeText });
  return writeText;
};
async function press(): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByTestId("invite-friend")));
}
const status = (): string | null => screen.queryByTestId("invite-status")?.textContent ?? null;
const field = (): HTMLInputElement | null => screen.queryByTestId<HTMLInputElement>("invite-link");

beforeEach(() => {
  vi.useFakeTimers();
  render(<InviteFriend table={3} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("invite a friend", () => {
  it("says what it does", () => {
    expect(screen.getByRole("heading", { name: "Play with a friend" })).toBeTruthy();
    expect(screen.getByText("Send the link to this table. A friend can watch at once and sit down after the get-started steps.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite a friend" })).toBe(screen.getByTestId("invite-friend"));
  });

  it("folds the explanation, closed, and leaves the button outside it", () => {
    const details = screen.getByText(/^Send the link to this table/).closest("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Play with a friend");
    expect(screen.getByTestId("invite-friend").closest("details")).toBeNull();
  });

  it("hands the table's link to the share sheet, with nothing else in it", async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    const writeText = clipboard();
    define("share", share);
    await press();
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ title: "TelcoinPoker", text: "Join me at table 3 on TelcoinPoker.", url: url() });
    const sent = share.mock.calls[0]?.[0].url ?? "";
    expect(sent.endsWith("/table/3")).toBe(true);
    expect(sent).not.toContain("?");
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBeNull();
  });

  it("changes nothing when the share sheet is closed", async () => {
    const writeText = clipboard();
    define("share", vi.fn(async () => Promise.reject(new DOMException("closed", "AbortError"))));
    await press();
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBeNull();
    expect(field()).toBeNull();
  });

  it("changes nothing on a second press while the share sheet is still open", async () => {
    const writeText = clipboard();
    define("share", vi.fn(async () => Promise.reject(new DOMException("busy", "InvalidStateError"))));
    await press();
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBeNull();
    expect(field()).toBeNull();
  });

  it("copies the link when sharing fails", async () => {
    const writeText = clipboard();
    define("share", vi.fn(async () => Promise.reject(new DOMException("no", "NotAllowedError"))));
    await press();
    expect(writeText).toHaveBeenCalledWith(url());
    expect(status()).toBe("Link copied.");
  });

  it("copies the link without a share sheet, and says so for 3 seconds", async () => {
    const writeText = clipboard();
    await press();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(url());
    expect(screen.getByRole("status").textContent).toBe("Link copied.");
    act(() => void vi.advanceTimersByTime(2_999));
    expect(status()).toBe("Link copied.");
    act(() => void vi.advanceTimersByTime(1));
    expect(status()).toBeNull();
    expect(field()).toBeNull();
  });

  it("leaves no timer behind when it goes away", async () => {
    clipboard();
    await press();
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows the link to copy by hand without a clipboard", async () => {
    await press();
    expect(screen.getByLabelText("Link to this table")).toBe(field());
    expect(field()?.value).toBe(url());
    expect(field()?.readOnly).toBe(true);
    expect(document.body.textContent).toContain("Copy this link:");
    expect(status()).toBeNull();
  });

  it("shows the link to copy by hand when the clipboard refuses, selected on focus", async () => {
    clipboard(vi.fn(async (_text: string) => Promise.reject(new Error("denied"))));
    await press();
    expect(field()?.value).toBe(url());
    field()?.focus();
    expect(field()?.selectionStart).toBe(0);
    expect(field()?.selectionEnd).toBe(url().length);
    expect(status()).toBeNull();
  });
});
