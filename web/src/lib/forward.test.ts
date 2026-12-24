import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApiHeaders, lastForwardedAddress, visitorProof } from "./forward";

describe("lastForwardedAddress", () => {
  it("takes the last entry, trimmed, which the nearest proxy wrote", () => {
    expect(lastForwardedAddress("203.0.113.9")).toBe("203.0.113.9");
    expect(lastForwardedAddress("198.51.100.50,  203.0.113.9 ")).toBe("203.0.113.9");
  });

  it("accepts IPv6 addresses", () => {
    for (const address of ["::1", "2001:db8::7", "2001:DB8:0:0:0:0:0:7", "::ffff:203.0.113.9"]) {
      expect(lastForwardedAddress(address)).toBe(address);
    }
  });

  it.each([
    null,
    "",
    "   ",
    "203.0.113.9,",
    "unknown",
    "203.0.113",
    "203.0.113.256",
    "203.0.113.09",
    "203.0.113.9.1",
    "203.0.113.9:443",
    "[2001:db8::7]",
    "[2001:db8::7]:443",
    "2001:db8::7]",
    "2001:db8:::7",
    "1:2:3:4:5:6:7:8:9",
    "fe80::1%eth0",
    "cafe",
  ])("gives null for %j", (header) => {
    expect(lastForwardedAddress(header)).toBeNull();
  });
});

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
