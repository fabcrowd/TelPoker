import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useTurnTitle } from "./useTurnTitle";

const BASE = "Table 1 | TelcoinPoker";
const TURN = "Your turn · Table 1 | TelcoinPoker";
const open = (myTurn: boolean) => renderHook((on: boolean) => useTurnTitle(on), { initialProps: myTurn });

beforeEach(() => {
  document.title = BASE;
});
afterEach(cleanup);

describe("useTurnTitle", () => {
  it("sets the title for the turn and restores it after", () => {
    const hook = open(false);
    expect(document.title).toBe(BASE);
    hook.rerender(true);
    expect(document.title).toBe(TURN);
    hook.rerender(true);
    expect(document.title).toBe(TURN);
    hook.rerender(false);
    expect(document.title).toBe(BASE);
  });

  it("does not restore over a title someone else set", () => {
    const hook = open(true);
    document.title = "Leaderboard | TelcoinPoker";
    hook.rerender(false);
    expect(document.title).toBe("Leaderboard | TelcoinPoker");
  });

  it("works again on a second turn", () => {
    const hook = open(true);
    hook.rerender(false);
    hook.rerender(true);
    expect(document.title).toBe(TURN);
    hook.rerender(false);
    expect(document.title).toBe(BASE);
  });

  it("restores on unmount", () => {
    const hook = open(true);
    expect(document.title).toBe(TURN);
    hook.unmount();
    expect(document.title).toBe(BASE);
  });
});
