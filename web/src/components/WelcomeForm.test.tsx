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

  it("labels the select Country", () => {
    render(<WelcomeForm />);
    expect(screen.getByLabelText("Country")).toBe(screen.getByTestId("country-select"));
  });
});
