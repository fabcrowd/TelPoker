import { formatPortrait, type MyProfile } from "@telcoinpoker/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { AccountSettings } from "../AccountSettings";
import { automaticPortrait } from "../table/Portrait";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../lib/api", () => ({ apiRequest: vi.fn() }));

beforeEach(() => {
  // The API answers with the stored profile, so a save is confirmed by what comes back.
  vi.mocked(apiRequest).mockImplementation(async (_path, init) => answer({ ...profile, ...(init?.body as Partial<MyProfile>) }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const profile: MyProfile = {
  bot: false, username: "night_owl", country: "NL", memberSince: "2026-12-20T00:00:00.000Z", showOnLeaderboards: true, portrait: null,
};
/** What `apiRequest` resolves to for an account with this profile. */
const answer = (stored: MyProfile) => ({ data: { profile: stored }, meta: undefined }) as never;
const automatic = formatPortrait(automaticPortrait("night_owl"));
const drawn = () => screen.getByTestId("portrait-preview").querySelector("svg")!.getAttribute("data-portrait-code");
const radio = (part: string, n: number) => screen.getByTestId(`portrait-${part}-${n}`) as HTMLInputElement;
const save = () => screen.getByTestId("portrait-save") as HTMLButtonElement;
/** A hair style that the automatic portrait does not have. */
const otherHair = (automaticPortrait("night_owl").hair + 1) % 7;

describe("the portrait setting", () => {
  it("starts on the automatic portrait when none is stored, with nothing to save or reset", () => {
    render(<AccountSettings profile={profile} />);
    expect(drawn()).toBe(automatic);
    expect(radio("hair", automaticPortrait("night_owl").hair).checked).toBe(true);
    expect(save().disabled).toBe(true);
    expect(screen.queryByTestId("portrait-reset")).toBeNull();
  });

  it("starts on the stored choice", () => {
    render(<AccountSettings profile={{ ...profile, portrait: "3.0.5.2.9.1" }} />);
    expect(drawn()).toBe("3.0.5.2.9.1");
    expect(radio("disc", 3).checked).toBe(true);
    expect(radio("detail", 1).checked).toBe(true);
    expect(save().disabled).toBe(true);
    expect(screen.getByTestId("portrait-reset")).toBeTruthy();
  });

  it("names its radios and groups them by part", () => {
    render(<AccountSettings profile={profile} />);
    expect(screen.getByRole("group", { name: "Hair color" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Glasses" })).toBe(radio("detail", 1));
    expect(screen.getByRole("radio", { name: "Golden blond" })).toBe(radio("hairColour", 3));
    expect(radio("disc", 0).name).not.toBe(radio("coat", 0).name);
  });

  it("redraws the preview on each choice and saves exactly the code", async () => {
    render(<AccountSettings profile={{ ...profile, portrait: "3.0.5.2.9.1" }} />);
    fireEvent.click(radio("disc", 0));
    fireEvent.click(radio("hair", 6));
    expect(drawn()).toBe("0.0.5.6.9.1");
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    expect(apiRequest).toHaveBeenCalledWith("/api/me/profile", { method: "PATCH", body: { portrait: "0.0.5.6.9.1" } });
  });

  it("shows the new stored state once the page has the saved profile", async () => {
    const { rerender } = render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn()!;
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    rerender(<AccountSettings profile={{ ...profile, portrait: code }} />);
    expect(drawn()).toBe(code);
    expect(save().disabled).toBe(true);
    expect(screen.getByTestId("portrait-reset")).toBeTruthy();
  });

  it("goes back to the automatic portrait", async () => {
    const { rerender } = render(<AccountSettings profile={{ ...profile, portrait: "3.0.5.2.9.1" }} />);
    fireEvent.click(screen.getByTestId("portrait-reset"));
    await screen.findByText("Automatic portrait restored.");
    expect(apiRequest).toHaveBeenCalledWith("/api/me/profile", { method: "PATCH", body: { portrait: null } });
    rerender(<AccountSettings profile={profile} />);
    await waitFor(() => expect(drawn()).toBe(automatic));
    expect(screen.queryByTestId("portrait-reset")).toBeNull();
  });

  it("shows an API error and keeps the choice", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("That portrait was refused."));
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn();
    fireEvent.click(save());
    expect((await screen.findByTestId("account-error")).textContent).toBe("That portrait was refused.");
    expect(drawn()).toBe(code);
    expect(save().disabled).toBe(false);
  });

  it("does not say saved when the server answers without the portrait", async () => {
    vi.mocked(apiRequest).mockResolvedValue(answer({ ...profile, portrait: undefined }));
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn();
    fireEvent.click(save());
    expect((await screen.findByTestId("account-error")).textContent).toBe("Your portrait could not be saved. Try again later.");
    expect(screen.queryByText("Portrait saved.")).toBeNull();
    expect(drawn()).toBe(code);
    expect(save().disabled).toBe(false);
  });

  it("does not say restored when the server still has a code after a reset", async () => {
    vi.mocked(apiRequest).mockResolvedValue(answer({ ...profile, portrait: "3.0.5.2.9.1" }));
    render(<AccountSettings profile={{ ...profile, portrait: "3.0.5.2.9.1" }} />);
    fireEvent.click(screen.getByTestId("portrait-reset"));
    expect((await screen.findByTestId("account-error")).textContent).toBe("Your portrait could not be saved. Try again later.");
    expect(screen.queryByText("Automatic portrait restored.")).toBeNull();
  });

  const row = () => within(screen.getByTestId("portrait-editor"));

  it("says a portrait was saved inside the portrait row, and only there", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    expect(row().getByTestId("account-message").textContent).toBe("Portrait saved.");
    expect(screen.getAllByTestId("account-message")).toHaveLength(1);
  });

  it("shows a portrait error inside the portrait row, and only there", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("That portrait was refused."));
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByTestId("account-error");
    expect(row().getByTestId("account-error").textContent).toBe("That portrait was refused.");
    expect(screen.getAllByTestId("account-error")).toHaveLength(1);
  });

  it("takes the saved message away when the choice changes again", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    fireEvent.click(radio("hair", automaticPortrait("night_owl").hair));
    expect(screen.queryByTestId("account-message")).toBeNull();
  });

  it("says a country or leaderboard save outside the portrait row, also after a portrait save", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    fireEvent.change(screen.getByTestId("account-country-select"), { target: { value: "US" } });
    fireEvent.click(screen.getByTestId("account-country-save"));
    await screen.findByText("Country saved.");
    expect(row().queryByTestId("account-message")).toBeNull();
    expect(screen.getAllByTestId("account-message")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("show-on-leaderboards"));
    await screen.findByText("Leaderboard setting saved.");
    expect(row().queryByTestId("account-message")).toBeNull();
    expect(screen.getAllByTestId("account-message")).toHaveLength(1);
  });

  it("shows a sign-out error outside the portrait row, without moving an earlier portrait message there", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    vi.mocked(apiRequest).mockRejectedValue(new Error("Sign out failed."));
    fireEvent.click(screen.getByTestId("sign-out"));
    await screen.findByText("Sign out failed.");
    expect(row().queryByTestId("account-error")).toBeNull();
    expect(screen.queryByTestId("account-message")).toBeNull();
  });

  /** A save the server has not answered yet, and the answer when the test is ready to give it. */
  function pending() {
    let resolve!: (value: never) => void;
    vi.mocked(apiRequest).mockReturnValue(new Promise<never>((done) => (resolve = done)));
    return (stored: MyProfile) => resolve(answer(stored));
  }
  const resultArea = () => screen.getByTestId("portrait-editor").querySelector("[aria-live]") as HTMLElement;
  const stored = { ...profile, portrait: "3.0.5.2.9.1" };

  it("moves focus to the result after a save", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    save().focus();
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    await waitFor(() => expect(document.activeElement).toBe(resultArea()));
  });

  it("moves focus to the result after a reset", async () => {
    render(<AccountSettings profile={stored} />);
    screen.getByTestId("portrait-reset").focus();
    fireEvent.click(screen.getByTestId("portrait-reset"));
    await screen.findByText("Automatic portrait restored.");
    await waitFor(() => expect(document.activeElement).toBe(resultArea()));
  });

  it("moves focus to the result after a save that failed", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("That portrait was refused."));
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    fireEvent.click(save());
    await screen.findByTestId("account-error");
    await waitFor(() => expect(document.activeElement).toBe(resultArea()));
  });

  it("takes no choice while a reset is on its way", async () => {
    const respond = pending();
    render(<AccountSettings profile={stored} />);
    fireEvent.click(screen.getByTestId("portrait-reset"));
    const radios = screen.getByTestId("portrait-editor").querySelectorAll<HTMLInputElement>("input[type=radio]");
    expect([...radios].every((input) => input.matches(":disabled"))).toBe(true);
    respond(profile);
    await screen.findByText("Automatic portrait restored.");
    expect([...radios].some((input) => input.matches(":disabled"))).toBe(false);
  });

  it("says Saving while the save is on its way, in the same area as the result", async () => {
    const respond = pending();
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn()!;
    fireEvent.click(save());
    expect(resultArea().textContent).toBe("Saving\u2026");
    expect(screen.getByTestId("portrait-editor").querySelectorAll("[aria-live]")).toHaveLength(1);
    respond({ ...profile, portrait: code });
    await screen.findByText("Portrait saved.");
    expect(resultArea().textContent).toBe("Portrait saved.");
  });

  it("does not say Saving in the portrait row for another setting", () => {
    pending();
    render(<AccountSettings profile={profile} />);
    fireEvent.click(screen.getByTestId("show-on-leaderboards"));
    expect(resultArea().textContent).toBe("");
  });

  it("shows the automatic portrait as soon as a reset is stored, with nothing to save", async () => {
    render(<AccountSettings profile={stored} />);
    fireEvent.click(screen.getByTestId("portrait-reset"));
    await screen.findByText("Automatic portrait restored.");
    expect(drawn()).toBe(automatic);
    expect(save().disabled).toBe(true);
  });

  it("has nothing to save after a save, before the page has the saved profile", async () => {
    render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn();
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    expect(drawn()).toBe(code);
    expect(save().disabled).toBe(true);
    // Choosing something else makes it unsaved, and choosing the saved one again does not.
    fireEvent.click(radio("hair", automaticPortrait("night_owl").hair));
    expect(save().disabled).toBe(false);
    fireEvent.click(radio("hair", otherHair));
    expect(save().disabled).toBe(true);
  });

  /** Saves another hair style and lets the page catch up with what was saved. */
  async function saveAndCatchUp() {
    const view = render(<AccountSettings profile={profile} />);
    fireEvent.click(radio("hair", otherHair));
    const code = drawn()!;
    fireEvent.click(save());
    await screen.findByText("Portrait saved.");
    view.rerender(<AccountSettings profile={{ ...profile, portrait: code }} />);
    return view;
  }

  it("does not bring a saved choice back after the portrait is reset elsewhere", async () => {
    const { rerender } = await saveAndCatchUp();
    rerender(<AccountSettings profile={profile} />);
    expect(drawn()).toBe(automatic);
    expect(screen.queryByTestId("portrait-reset")).toBeNull();
  });

  it("follows a portrait saved elsewhere after this page saved one", async () => {
    const { rerender } = await saveAndCatchUp();
    rerender(<AccountSettings profile={stored} />);
    expect(drawn()).toBe(stored.portrait);
    expect(save().disabled).toBe(true);
  });

  it("leaves focus where the player moved it while the save was on its way", async () => {
    const respond = pending();
    render(
      <>
        <AccountSettings profile={profile} />
        <button type="button">Elsewhere</button>
      </>,
    );
    fireEvent.click(radio("hair", otherHair));
    const code = drawn()!;
    save().focus();
    fireEvent.click(save());
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    respond({ ...profile, portrait: code });
    await screen.findByText("Portrait saved.");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("has no row when the server is older than the feature", () => {
    render(<AccountSettings profile={{ ...profile, portrait: undefined }} />);
    expect(screen.queryByTestId("portrait-editor")).toBeNull();
  });
});
