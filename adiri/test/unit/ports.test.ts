import { describe, expect, it } from "vitest";
import { portOffset } from "../../src/ports.js";

describe("portOffset", () => {
  it("is 0 when nothing is set, so every run keeps its usual ports", () => {
    expect(portOffset({})).toBe(0);
    expect(portOffset({ TP_PORT_OFFSET: "" })).toBe(0);
  });

  it("takes a whole number", () => {
    expect(portOffset({ TP_PORT_OFFSET: "10" })).toBe(10);
    expect(portOffset({ TP_PORT_OFFSET: "0" })).toBe(0);
  });

  it("refuses anything else, so a typing slip cannot move a run onto a random port", () => {
    for (const bad of ["-1", "1.5", "ten", "1000", " 10"]) {
      expect(() => portOffset({ TP_PORT_OFFSET: bad }), bad).toThrow("TP_PORT_OFFSET");
    }
  });
});
