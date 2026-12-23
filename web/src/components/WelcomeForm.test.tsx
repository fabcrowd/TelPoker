import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WelcomeForm } from "./WelcomeForm";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WelcomeForm", () => {
  it("shows the reserved-name reason and never calls fetch for Telcoin_Fan", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<WelcomeForm />);
    fireEvent.change(screen.getByTestId("username-input"), { target: { value: "Telcoin_Fan" } });
    expect(screen.getByTestId("username-availability").textContent).toBe(
      "That name contains a word we reserve. Please pick another.",
    );
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marks a refused username on the input itself", () => {
    render(<WelcomeForm />);
    const input = screen.getByTestId("username-input");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    fireEvent.change(input, { target: { value: "Telcoin_Fan" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("data-state")).toBe("bad");
  });

  it("previews the name and flag as they are filled in, hidden from screen readers", () => {
    render(<WelcomeForm />);
    const preview = screen.getByText("How other players see you").closest("[aria-hidden=true]");
    expect(preview?.textContent).toContain("Your username");
    fireEvent.change(screen.getByTestId("username-input"), { target: { value: "night_owl" } });
    fireEvent.change(screen.getByTestId("country-select"), { target: { value: "NL" } });
    expect(preview?.textContent).toContain("night_owl");
    expect(preview?.querySelector("[data-country=NL]")).toBeTruthy();
  });

  it("says a username is permanent, tied to the input", () => {
    render(<WelcomeForm />);
    const note = screen.getByText("You can't change your username later.");
    expect(screen.getByTestId("username-input").getAttribute("aria-describedby")).toContain(note.id);
  });

  it("labels the select Country", () => {
    render(<WelcomeForm />);
    expect(screen.getByLabelText("Country")).toBe(screen.getByTestId("country-select"));
  });
});
