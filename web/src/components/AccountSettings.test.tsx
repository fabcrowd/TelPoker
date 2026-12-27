import type { MyProfile } from "@telcoinpoker/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettings } from "./AccountSettings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

const profile: MyProfile = {
  bot: false, username: "Wording_Check",
  country: "NL",
  memberSince: "2026-12-20T00:00:00.000Z",
  showOnLeaderboards: true,
};

describe("AccountSettings", () => {
  it("says the leaderboard toggle hides only from leaderboards and the profile page stays visible", () => {
    render(<AccountSettings profile={profile} />);
    const note = screen.getByTestId("leaderboard-toggle-note").textContent ?? "";
    expect(note).toContain("hides you from leaderboards only");
    expect(note).toContain("public profile page stays visible");
    expect(screen.getByTestId("show-on-leaderboards")).toBeTruthy();
  });

  it("offers to disconnect the wallet as well as to sign out", () => {
    render(<AccountSettings profile={profile} />);
    expect(screen.getByTestId("sign-out")).toBeTruthy();
    expect(screen.getByTestId("disconnect-wallet").textContent).toBe("Disconnect wallet");
  });

  it("labels each control and keeps Save off until the country changes", () => {
    render(<AccountSettings profile={profile} />);
    expect(screen.getByLabelText("Country")).toBe(screen.getByTestId("account-country-select"));
    expect(screen.getByLabelText("Show me on leaderboards")).toBe(screen.getByTestId("show-on-leaderboards"));
    const save = screen.getByTestId("account-country-save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("account-country-select"), { target: { value: "US" } });
    expect(save.disabled).toBe(false);
  });
});
