import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARK_LIGHT, MARK_SHADE } from "../../app/BrandMark";
import { emptyTracker } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { FELT_MARK_PX, feltMarkPx, LOCKUP_MIN_PX, MAX_STAGE_SCALE } from "../../lib/table/layout";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { Stage } from "./Stage";

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The brand guide's "Felt print": the logo on the felt is the horizontal lockup, never lettering of its own. */
describe("the logo printed on the felt", () => {
  it("is the horizontal lockup: the mark and the one-word name in its two weights", () => {
    render(<Stage state={{ ...tableState(), hand: null }} result={null} mySeat={null} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
    const print = document.querySelector(".tp-felt-mark");
    expect(print?.getAttribute("aria-hidden")).toBe("true");
    expect(print?.textContent).toBe("TelcoinPoker");
    expect(print?.querySelector("b")?.textContent).toBe("Poker");
    expect([...(print?.querySelectorAll("path") ?? [])].map((path) => path.getAttribute("d"))).toEqual([MARK_SHADE, MARK_LIGHT]);
  });

  it.each([0.2, 0.33, 0.5, 0.65, 0.75, 1, MAX_STAGE_SCALE])("keeps the lockup's minimum height on screen at stage scale %s", (scale) => {
    expect(feltMarkPx(scale) * scale).toBeGreaterThanOrEqual(LOCKUP_MIN_PX);
    expect(feltMarkPx(scale)).toBeGreaterThanOrEqual(FELT_MARK_PX);
  });

  it("is faint by opacity alone, so its ink stays the light coloring of the lockup", () => {
    const css = readFileSync(join(__dirname, "../../app/table/lamplight.css"), "utf8");
    const rule = /\.tp-felt-mark\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/opacity:\s*0\.\d+/);
    expect(rule).not.toMatch(/color|font|letter-spacing|filter|shadow/);
    // The mark is brass on the site; on the felt both its paths take that ink too.
    expect(css).toMatch(/\.tp-felt-mark path\s*\{\s*fill:\s*currentColor;\s*\}/);
  });
});
