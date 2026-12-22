import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PeriodTabs } from "./Tabs";

afterEach(cleanup);

describe("PeriodTabs", () => {
  it("is one named group with a link per period and the current one marked", () => {
    render(<PeriodTabs current="30d" hrefFor={(p) => `/x?period=${p}`} />);
    expect(screen.getByRole("navigation", { name: "Time period" })).toBeTruthy();
    const links = screen.getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["7 days", "/x?period=7d", null],
      ["30 days", "/x?period=30d", "page"],
      ["All time", "/x?period=all", null],
    ]);
  });
});
