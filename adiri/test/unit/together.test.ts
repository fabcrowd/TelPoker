import { describe, expect, it } from "vitest";
import { together } from "../../src/table/together.js";

const later = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

describe("steps that run together", () => {
  it("gives every result in the order of the steps", async () => {
    expect(await together([later(20, "a"), later(1, "b")])).toEqual(["a", "b"]);
  });

  it("waits for every step before it reports a failure, so no step still sends while the run cleans up", async () => {
    let ended = false;
    const slow = later(30, undefined).then(() => {
      ended = true;
    });
    await expect(together([Promise.reject(new Error("the build failed")), slow])).rejects.toThrow("the build failed");
    expect(ended).toBe(true);
  });

  it("names every failure when more than one step failed", async () => {
    await expect(together([Promise.reject(new Error("one")), Promise.reject(new Error("two"))])).rejects.toThrow("one\ntwo");
  });
});
