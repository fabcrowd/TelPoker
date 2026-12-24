import type { PlayerStats } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StatsGrid } from "./StatsGrid";

afterEach(cleanup);

const base: PlayerStats = {
  hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null,
  cbet: null, wtsd: null, wsd: null, wwsf: null, af: null,
};
const text = (key: string) => screen.getByTestId(`stat-${key}`).textContent;

describe("StatsGrid", () => {
  it("shows an en dash for null values", () => {
    render(<StatsGrid stats={base} />);
    expect(text("vpip")).toBe("–");
    expect(text("bb100")).toBe("–");
    expect(text("af")).toBe("–");
    expect(text("netWei")).toBe("0.00 TEL");
  });

  it("formats ratios as percentages with one decimal", () => {
    render(<StatsGrid stats={{ ...base, vpip: 0.2345, pfr: 0 }} />);
    expect(text("vpip")).toBe("23.5%");
    expect(text("pfr")).toBe("0.0%");
  });

  it("formats negative and positive net with a visible sign", () => {
    const { rerender } = render(<StatsGrid stats={{ ...base, netWei: "-1500000000000000000" }} />);
    expect(text("netWei")).toBe("−1.50 TEL");
    rerender(<StatsGrid stats={{ ...base, netWei: "2500000000000000000" }} />);
    expect(text("netWei")).toBe("+2.50 TEL");
  });

  it("keeps precision above 2^53", () => {
    // 9007199254740993 TEL is 2^53 + 1 whole TEL; a float would round it.
    render(<StatsGrid stats={{ ...base, netWei: "9007199254740993000000000000000000" }} />);
    expect(text("netWei")).toBe("+9,007,199,254,740,993.00 TEL");
  });

  it("renders a very large net as one unbroken value that the CSS keeps on one line", () => {
    render(<StatsGrid stats={{ ...base, netWei: "123456789012345678901234567890123456" }} />);
    const value = screen.getByTestId("stat-netWei");
    expect(value.textContent).toBe("+123,456,789,012,345,678.90 TEL");
    expect(value.childNodes).toHaveLength(1);
    const css = readFileSync(resolve(process.cwd(), "src/components/StatsGrid.module.css"), "utf8");
    const rule = /\.value\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("white-space: nowrap");
  });

  it("shows every number with its name, and keeps what they mean in one closed fold", () => {
    render(<StatsGrid stats={base} />);
    const fold = screen.getByText("What these numbers mean").closest("details") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    for (const key of Object.keys(base)) expect(screen.getByTestId(`stat-${key}`).closest("details"), key).toBeNull();
    expect(fold.contains(screen.getByText(/Share of hands where the player put money in preflop by choice/))).toBe(true);
    // Every stat but "Hands", whose name and period already say it all.
    const named = [...fold.querySelectorAll("dt")].map((term) => term.textContent);
    expect(named).toEqual(["Net won", "BB/100", "VPIP", "PFR", "3-bet", "C-bet", "AF", "WWSF", "WTSD", "W$SD"]);
    for (const meaning of fold.querySelectorAll("dd")) expect(meaning.textContent).toMatch(/\w+\.$|\)\.$/);
  });

  it("puts the result before how the player plays", () => {
    render(<StatsGrid stats={base} />);
    const order = [...screen.getByTestId("stats-grid").querySelectorAll("[data-testid^=stat-]")].map((el) => el.getAttribute("data-testid"));
    expect(order.slice(0, 3)).toEqual(["stat-netWei", "stat-bb100", "stat-hands"]);
    expect(order).toHaveLength(Object.keys(base).length);
  });

  it("says so when there are no hands, and only then", () => {
    const { rerender } = render(<StatsGrid stats={base} />);
    expect(screen.getByTestId("stats-empty").textContent).toContain("No hands in this period.");
    rerender(<StatsGrid stats={{ ...base, hands: 1 }} />);
    expect(screen.queryByTestId("stats-empty")).toBeNull();
  });

  it("writes a losing BB/100 with the same minus sign as the net", () => {
    render(<StatsGrid stats={{ ...base, hands: 10, bb100: -2.31 }} />);
    expect(text("bb100")).toBe("−2.31");
  });
});
