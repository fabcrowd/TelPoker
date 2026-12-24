import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ path: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

import { SkipLink } from "./SkipLink";

afterEach(cleanup);

describe("SkipLink", () => {
  it("is the first link of a site page and points at the page's content", () => {
    mocks.path = "/";
    render(<><SkipLink /><a href="/">Cash games</a></>);
    const first = screen.getAllByRole("link")[0]!;
    expect(first.textContent).toBe("Skip to content");
    expect(first.getAttribute("href")).toBe("#main");
    expect(first.className).toBe("skip-link");
  });

  it("is not there at a table", () => {
    mocks.path = "/table/1";
    render(<SkipLink />);
    expect(screen.queryByRole("link", { name: "Skip to content" })).toBeNull();
  });
});
