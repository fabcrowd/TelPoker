import { describe, expect, it } from "vitest";
import { queryText, replacedBy, tableNumber } from "./tableNumbers";

const tables = [{ id: 11, number: 1 }, { id: 3 }, { id: 12, number: 3 }];

describe("table numbers", () => {
  it("names a table by its number, else by its id", () => {
    expect([11, 3, 99].map((id) => tableNumber(id, tables))).toEqual([1, 3, 99]);
  });

  it("leads an old id to the table with that number, and never away from one in service", () => {
    expect([1, 3, 11, 2].map((id) => replacedBy(id, tables))).toEqual([11, null, null, null]);
  });

  it("keeps the query of the old link", () => {
    expect(queryText({})).toBe("");
    expect(queryText({ from: "invite", a: ["1", "2"], none: undefined })).toBe("?from=invite&a=1&a=2");
  });
});
