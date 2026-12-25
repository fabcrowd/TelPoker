import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ path: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

import { HideAtTable } from "./HideAtTable";

afterEach(cleanup);

describe("HideAtTable", () => {
  it("hides the site header at a table and the practice table only", () => {
    const shown = (path: string | null): boolean => {
      mocks.path = path;
      const view = render(<HideAtTable><p>header</p></HideAtTable>);
      const there = screen.queryByText("header") !== null;
      view.unmount();
      return there;
    };
    for (const path of ["/table/1", "/table/42", "/table/1/", "/practice", "/practice/"]) expect(shown(path)).toBe(false);
    // An address that is no table shows the not-found page, which needs the header.
    for (const path of ["/", "/leaderboard", "/account", "/login", "/players/table", "/table/abc", "/table/0", null]) expect(shown(path)).toBe(true);
  });
});
