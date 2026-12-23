import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The text link's negative margin lets the block after it paint over its lower edge, which leaves a phone less than 44 px to
// tap (the lobby's "Open the cashier"). A positioned link is painted above that block.
describe("the lobby's text link", () => {
  it("keeps its whole 44 px hit area", () => {
    const css = readFileSync("src/components/lobby/Lobby.module.css", "utf8");
    expect(css).toMatch(/^\.link \{ position: relative; .*min-height: 44px;/m);
  });
});
