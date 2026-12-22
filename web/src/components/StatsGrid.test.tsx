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

  it("gives every stat a definition", () => {
    render(<StatsGrid stats={base} />);
    expect(screen.getByTitle(/VPIP: share of hands where the player put money in preflop by choice/)).toBeTruthy();
  });
});
