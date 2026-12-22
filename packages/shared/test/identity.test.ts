import { describe, expect, it } from "vitest";
import {
  COUNTRY_CODES,
  countryName,
  isCountryCode,
  listCountries,
} from "../src/identity/countries.js";
import {
  RESERVED_USERNAME_FRAGMENTS,
  USERNAME_RULES_TEXT,
  usernameReasonText,
  validateUsername,
} from "../src/identity/username.js";

const reason = (s: string) => {
  const r = validateUsername(s);
  return r.ok ? "ok" : r.reason;
};

describe("validateUsername", () => {
  it("accepts a valid name and keeps case, with a lowercase key", () => {
    expect(validateUsername("Ace_King")).toEqual({ ok: true, username: "Ace_King", usernameKey: "ace_king" });
  });
  it("enforces length boundaries 2/3/16/17", () => {
    expect(reason("ab")).toBe("too_short");
    expect(reason("abc")).toBe("ok");
    expect(reason("a".repeat(16))).toBe("ok");
    expect(reason("a".repeat(17))).toBe("too_long");
  });
  it("refuses bad characters", () => {
    expect(reason("ace-king")).toBe("bad_characters");
    expect(reason("ace king")).toBe("bad_characters");
    expect(reason("acé_king")).toBe("bad_characters");
  });
  it("refuses a Cyrillic look-alike", () => {
    expect(reason("p\u0430ul")).toBe("bad_characters"); // Cyrillic a
  });
  it("normalizes full-width letters with NFKC and accepts them", () => {
    const r = validateUsername("\uFF21\uFF42\uFF43\uFF44"); // full-width "Abcd"
    expect(r).toEqual({ ok: true, username: "Abcd", usernameKey: "abcd" });
  });
  it("trims whitespace", () => {
    expect(validateUsername("  Bob_7  ")).toMatchObject({ ok: true, username: "Bob_7" });
  });
  it("must start with a letter", () => {
    expect(reason("1abc")).toBe("must_start_with_letter");
    expect(reason("_abc")).toBe("must_start_with_letter");
  });
  it("refuses double or trailing underscores", () => {
    expect(reason("a__bc")).toBe("bad_underscore");
    expect(reason("abc_")).toBe("bad_underscore");
  });
  it("refuses reserved substrings case-insensitively", () => {
    expect(reason("Telcoin_Fan")).toBe("reserved");
    expect(reason("xADMINx")).toBe("reserved");
    expect(reason("telcoin_support")).toBe("reserved");
    for (const word of RESERVED_USERNAME_FRAGMENTS) expect(reason(`a${word.toUpperCase()}1`)).toBe("reserved");
  });
  it("allows ordinary names that only contain a reserved fragment", () => {
    for (const name of ["Stafford", "stafford_fc", "Groot", "GROOT_7", "Ann_Stafford"]) expect(reason(name), name).toBe("ok");
  });
  it("still refuses a reserved name hidden next to an allowed word", () => {
    for (const name of ["Stafford_Admin", "Groot_Root", "rootGroot", "staffStafford", "Staffford_staff"]) {
      expect(reason(name), name).toBe("reserved");
    }
  });
  it("refuses a reserved fragment that overlaps an allowed word", () => {
    for (const name of ["grootelcoin", "staffordealer", "grootroot", "staffordstaff", "GrootElcoin"]) {
      expect(reason(name), name).toBe("reserved");
    }
  });
  it("reserved list is frozen", () => {
    expect(Object.isFrozen(RESERVED_USERNAME_FRAGMENTS)).toBe(true);
  });
  it("has user-facing texts", () => {
    expect(USERNAME_RULES_TEXT.length).toBeGreaterThan(0);
    for (const r of ["too_short", "too_long", "bad_characters", "must_start_with_letter", "bad_underscore", "reserved"] as const) {
      expect(usernameReasonText(r).length).toBeGreaterThan(0);
    }
  });
});

describe("countries", () => {
  it("has 249 unique codes", () => {
    expect(COUNTRY_CODES).toHaveLength(249);
    expect(new Set(COUNTRY_CODES).size).toBe(249);
    expect(Object.isFrozen(COUNTRY_CODES)).toBe(true);
  });
  it("includes common codes and excludes non-assigned ones", () => {
    for (const c of ["NL", "US", "GB", "BR", "NG"]) expect(isCountryCode(c)).toBe(true);
    for (const c of ["XX", "UK", "EU", "nl", "", 5, null]) expect(isCountryCode(c)).toBe(false);
  });
  it("gives every code a name different from the code", () => {
    for (const code of COUNTRY_CODES) expect(countryName(code)).not.toBe(code);
  });
  it("lists countries sorted by name", () => {
    const list = listCountries();
    expect(list).toHaveLength(249);
    const names = list.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });
});
