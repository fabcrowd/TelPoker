import { describe, expect, it } from "vitest";
import { pressAction } from "../../src/table/browser/act.js";
import type { Player } from "../../src/table/browser/player.js";

/**
 * An action bar button with the page's misclick guard: when `asks` is set the first press only arms it (data-confirm="true")
 * and the next press sends. `expires` is the number of armed states that run out before the second press lands.
 */
function bar(id: string, { asks, expires = 0 }: { asks: boolean; expires?: number }): { p: Player; presses: () => number; sent: () => number } {
  let armed = false;
  let presses = 0;
  let sent = 0;
  let toExpire = expires;
  const press = (): void => {
    presses += 1;
    if (asks && !armed) armed = true;
    else {
      sent += 1;
      armed = false;
    }
  };
  // After the action is sent the bar leaves the page.
  const button = { count: async () => (sent === 0 ? 1 : 0), isEnabled: async () => true, click: async () => press() };
  const armedButton = {
    count: async () => (armed ? 1 : 0),
    click: async () => {
      if (toExpire > 0) {
        toExpire -= 1;
        armed = false;
        throw new Error("timed out");
      }
      press();
    },
  };
  const page = {
    getByTestId: (wanted: string) => {
      expect(wanted).toBe(id);
      return button;
    },
    locator: (selector: string) => {
      expect(selector).toBe(`[data-testid="${id}"][data-confirm="true"]`);
      return armedButton;
    },
  };
  return { p: { mode: "fork", label: "player0", page } as unknown as Player, presses: () => presses, sent: () => sent };
}

describe("an action button that asks for a second press", () => {
  it("is pressed once when it does not ask", async () => {
    const b = bar("act-raise", { asks: false });
    await pressAction(b.p, "act-raise", "the Raise button");
    expect([b.presses(), b.sent()]).toEqual([1, 1]);
  });

  it("is pressed again when it asks: an all-in raise, a fold with a free check", async () => {
    for (const id of ["act-raise", "act-fold"]) {
      const b = bar(id, { asks: true });
      await pressAction(b.p, id, id);
      expect([b.presses(), b.sent()]).toEqual([2, 1]);
    }
  });

  it("starts over when the 3 s of the all-in question ran out before the second press", async () => {
    const b = bar("act-raise", { asks: true, expires: 1 });
    await pressAction(b.p, "act-raise", "the Raise button");
    expect([b.presses(), b.sent()]).toEqual([3, 1]);
  });

  it("gives up with an error instead of pressing forever", async () => {
    const b = bar("act-raise", { asks: true, expires: 99 });
    await expect(pressAction(b.p, "act-raise", "the Raise button")).rejects.toThrow(/asked for a second press/);
    expect(b.sent()).toBe(0);
  });
});
