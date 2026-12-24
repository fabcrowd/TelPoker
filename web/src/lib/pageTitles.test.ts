import { describe, expect, it } from "vitest";
import { playerTitle, tableTitle, turnTitle } from "./pageTitles";

describe("tableTitle", () => {
  it("names a table the route accepts", () => {
    expect(tableTitle("2")).toBe("Table 2");
    expect(tableTitle("123456789")).toBe("Table 123456789");
  });

  it("is null for an id the route refuses", () => {
    for (const id of ["0", "02", "-1", "1.5", "abc", "", "1234567890"]) expect(tableTitle(id)).toBeNull();
  });
});

describe("playerTitle", () => {
  it("is the username when it is one by the project's rule", () => {
    expect(playerTitle("river_rat")).toBe("river_rat");
  });

  it("reads a URL-encoded param", () => {
    expect(playerTitle("river%5Frat")).toBe("river_rat");
  });

  it("is Player for anything else", () => {
    for (const param of ["ab", "1abc", "a%20b", "%3Cscript%3E", "%E0%A4%A", "telcoin_support"]) expect(playerTitle(param)).toBe("Player");
  });
});

describe("turnTitle", () => {
  it("puts Your turn before the page's title", () => {
    expect(turnTitle("Table 1 | TelcoinPoker")).toBe("Your turn · Table 1 | TelcoinPoker");
  });
});
