import type { MyProfile } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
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
});
