import { describe, expect, it } from "vitest";
import { dayKey, dayLabel, fullTime } from "./days";

const ZONE = { locale: "en-US", timeZone: "America/New_York" };
/** 25 December, 10:00 in New York. */
const NOW = Date.parse("2026-12-25T15:00:00.000Z");

describe("chat days", () => {
  it("names today, yesterday and older days by the visitor's own calendar", () => {
    expect(dayLabel("2026-12-25T14:00:00.000Z", NOW, ZONE)).toBe("Today");
    // 03:00 UTC on the 25th is still the 24th in New York.
    expect(dayLabel("2026-12-25T03:00:00.000Z", NOW, ZONE)).toBe("Yesterday");
    expect(dayLabel("2026-12-23T12:00:00.000Z", NOW, ZONE)).toBe("Dec 23");
  });

  it("finds yesterday across the start of a year", () => {
    expect(dayLabel("2025-12-31T17:00:00.000Z", Date.parse("2026-01-01T17:00:00.000Z"), ZONE)).toBe("Yesterday");
  });

  it("gives two moments one key only on the same local day", () => {
    expect(dayKey("2026-12-25T03:00:00.000Z", ZONE)).toBe(dayKey("2026-12-24T12:00:00.000Z", ZONE));
    expect(dayKey("2026-12-25T14:00:00.000Z", ZONE)).not.toBe(dayKey("2026-12-25T03:00:00.000Z", ZONE));
  });

  it("writes the full date and time", () => {
    expect(fullTime("2026-12-23T12:00:00.000Z", ZONE)).toMatch(/^Wednesday, December 23, 2026.+7:00/);
  });
});
