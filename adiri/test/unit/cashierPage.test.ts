import { describe, expect, it } from "vitest";
import { dismissKeyPrompt, withdrawalsPending } from "../../src/table/browser/onboard.js";
import type { Player } from "../../src/table/browser/player.js";

/** A page that holds the given test ids; a hidden one stays in the DOM, as the key prompt does while the cashier is open. */
function pageWith(elements: Record<string, { visible: boolean }>): { p: Player; clicks: string[] } {
  const clicks: string[] = [];
  const getByTestId = (id: string): unknown => ({
    count: async () => (id in elements ? 1 : 0),
    isVisible: async () => elements[id]?.visible === true,
    getByRole: (_role: string, o: { name: string }) => ({
      click: async () => {
        clicks.push(o.name);
      },
    }),
  });
  return { p: { page: { getByTestId } } as unknown as Player, clicks };
}

describe("the session-key prompt", () => {
  it("is dismissed when it is on screen", async () => {
    const { p, clicks } = pageWith({ "session-key-prompt": { visible: true } });
    expect(await dismissKeyPrompt(p)).toBe(true);
    expect(clicks).toEqual(["Not now"]);
  });

  it("is skipped at once when it is hidden behind the cashier or not there", async () => {
    const hidden = pageWith({ "session-key-prompt": { visible: false } });
    expect(await dismissKeyPrompt(hidden.p)).toBe(false);
    expect(hidden.clicks).toEqual([]);
    expect(await dismissKeyPrompt(pageWith({}).p)).toBe(false);
  });
});

describe("the withdraw button, which is never disabled", () => {
  it("shows a withdrawal in flight through the withdraw-pending line", async () => {
    expect(await withdrawalsPending(pageWith({ "withdraw-pending": { visible: true } }).p)).toBe(true);
    expect(await withdrawalsPending(pageWith({ "withdraw-button": { visible: true } }).p)).toBe(false);
  });
});
