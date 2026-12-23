import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettings } from "./settings";

describe("parseSettings", () => {
  it("keeps sound off by default and accepts the prototype's four speeds", () => {
    expect(DEFAULT_SETTINGS.sound).toBe(false);
    for (const motion of ["off", "fast", "normal", "cinematic"]) expect(parseSettings(JSON.stringify({ motion })).motion).toBe(motion);
    expect(parseSettings(JSON.stringify({ motion: "weird", sound: "yes" }))).toMatchObject({ motion: "normal", sound: false });
    expect(parseSettings(JSON.stringify({ sound: true })).sound).toBe(true);
  });

  it("shows amounts in TEL unless big blinds were stored", () => {
    expect(DEFAULT_SETTINGS.units).toBe("tel");
    expect(parseSettings(JSON.stringify({ units: "bb" })).units).toBe("bb");
    expect(parseSettings(JSON.stringify({ units: "usd" })).units).toBe("tel");
    expect(parseSettings(JSON.stringify({ felt: "blue" })).units).toBe("tel");
  });

  it("tops up by itself only when exactly true was stored", () => {
    expect(DEFAULT_SETTINGS.autoTopUp).toBe(false);
    expect(parseSettings(JSON.stringify({ autoTopUp: true })).autoTopUp).toBe(true);
    for (const autoTopUp of ["true", 1, "on", null, {}]) expect(parseSettings(JSON.stringify({ autoTopUp })).autoTopUp).toBe(false);
    expect(parseSettings("not json").autoTopUp).toBe(false);
  });

  it("asks about my cards after a hand unless a choice was stored", () => {
    expect(DEFAULT_SETTINGS.afterHand).toBe("ask");
    for (const afterHand of ["ask", "muck", "show"]) expect(parseSettings(JSON.stringify({ afterHand })).afterHand).toBe(afterHand);
    expect(parseSettings(JSON.stringify({ afterHand: "maybe" })).afterHand).toBe("ask");
  });
});
