import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApiHeaders, visitorProof } from "./forward";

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

describe("visitorProof", () => {
  const SECRET = "test-secret-value";

  it("is the HMAC-SHA256 of the address in lowercase hex, as Node computes it", async () => {
    const proof = await visitorProof(SECRET, "203.0.113.9");
    expect(proof).toMatch(/^[0-9a-f]{64}$/);
    expect(proof).toBe(createHmac("sha256", SECRET).update("203.0.113.9").digest("hex"));
  });

  it("is stable, and differs with the secret and with the address", async () => {
    const proof = await visitorProof(SECRET, "203.0.113.9");
    expect(await visitorProof(SECRET, "203.0.113.9")).toBe(proof);
    expect(await visitorProof("another-secret", "203.0.113.9")).not.toBe(proof);
    expect(await visitorProof(SECRET, "203.0.113.10")).not.toBe(proof);
  });
});
