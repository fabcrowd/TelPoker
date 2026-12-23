import { describe, expect, it } from "vitest";
import {
  MAX_PORTRAIT_CODE_LENGTH,
  PORTRAIT_OPTION_COUNTS,
  PORTRAIT_PARTS,
  formatPortrait,
  isPortraitCode,
  parsePortrait,
  type PortraitChoice,
} from "../src/index.js";

const last: PortraitChoice = { disc: 13, coat: 12, skin: 8, hair: 6, hairColour: 9, detail: 6 };

describe("portrait codes", () => {
  it("reads a code into one option number per part, in the order of PORTRAIT_PARTS", () => {
    expect(parsePortrait("3.0.5.2.9.1")).toEqual({ disc: 3, coat: 0, skin: 5, hair: 2, hairColour: 9, detail: 1 });
  });

  it("writes the code it reads", () => {
    for (const code of ["0.0.0.0.0.0", "3.0.5.2.9.1", "13.12.8.6.9.6"]) {
      const choice = parsePortrait(code);
      expect(choice).not.toBeNull();
      expect(formatPortrait(choice as PortraitChoice)).toBe(code);
    }
  });

  it("accepts the last option of every part and refuses the one after it", () => {
    expect(formatPortrait(last)).toBe("13.12.8.6.9.6");
    expect(isPortraitCode(formatPortrait(last))).toBe(true);
    for (const part of PORTRAIT_PARTS) {
      expect(last[part]).toBe(PORTRAIT_OPTION_COUNTS[part] - 1);
      expect(isPortraitCode(formatPortrait({ ...last, [part]: PORTRAIT_OPTION_COUNTS[part] }))).toBe(false);
    }
  });

  it("refuses anything that is not six plain numbers joined by dots", () => {
    const bad = ["", "1", "1.2.3.4.5", "1.2.3.4.5.6.0", "01.2.3.4.5.6", "1.2.3.4.5.x", "-1.2.3.4.5.6", "1,2,3,4,5,6", " 1.2.3.4.5.6", "1.2.3.4.5.6\n", "1.2.3.4.5.", "1..3.4.5.6", "100.0.0.0.0.0", "1.2.3.4.5.6e0"];
    for (const code of bad) expect(parsePortrait(code), JSON.stringify(code)).toBeNull();
  });

  it("gives every portrait exactly one code, never longer than the limit", () => {
    expect(isPortraitCode("00.0.0.0.0.0")).toBe(false);
    expect(formatPortrait(last).length).toBeLessThanOrEqual(MAX_PORTRAIT_CODE_LENGTH);
  });
});
