import { describe, expect, it } from "vitest";
import { buildApiHeaders } from "./forward";

describe("buildApiHeaders", () => {
  it("forwards the visitor's cookies and x-forwarded-for chain unchanged", () => {
    expect(buildApiHeaders("tp_session=abc", "198.51.100.7, 10.0.0.2")).toEqual({
      cookie: "tp_session=abc",
      "x-forwarded-for": "198.51.100.7, 10.0.0.2",
    });
  });

  it("omits headers that are absent or empty", () => {
    expect(buildApiHeaders("", null)).toEqual({});
    expect(buildApiHeaders("", "   ")).toEqual({});
    expect(buildApiHeaders("a=b", null)).toEqual({ cookie: "a=b" });
    expect(buildApiHeaders("", "203.0.113.1")).toEqual({ "x-forwarded-for": "203.0.113.1" });
  });
});
