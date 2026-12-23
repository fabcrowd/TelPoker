import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safeNext";

describe("safeNextPath", () => {
  it("keeps a same-origin path, with its query", () => {
    expect(safeNextPath("/table/1", "/account")).toBe("/table/1");
    expect(safeNextPath("/table/1?x=2", "/account")).toBe("/table/1?x=2");
  });

  it("falls back when dot segments leave a path that starts with two slashes", () => {
    for (const bad of ["/.//evil.com", "/..//evil.com", "/a/..//evil.com"]) {
      expect(safeNextPath(bad, "/account")).toBe("/account");
    }
  });

  it("keeps a query and a dot segment that stays on a plain path", () => {
    expect(safeNextPath("/players/river_rat?period=week", "/account")).toBe("/players/river_rat?period=week");
    expect(safeNextPath("/a/../b", "/account")).toBe("/a/../b");
  });

  it("falls back for another site, a protocol-relative URL, a backslash, a control character or nothing", () => {
    for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example", "table/1", "/ta\nble", "javascript:alert(1)", "", null, undefined]) {
      expect(safeNextPath(bad as string | null | undefined, "/account")).toBe("/account");
    }
  });
});
