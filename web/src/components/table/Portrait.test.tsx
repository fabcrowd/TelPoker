import { formatPortrait, parsePortrait, PORTRAIT_OPTION_COUNTS, PORTRAIT_PARTS } from "@telcoinpoker/shared";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { automaticPortrait, Portrait, PORTRAIT_COUNT, PORTRAIT_OPTIONS } from "./Portrait";

afterEach(cleanup);

const markup = (node: Parameters<typeof render>[0]): string => {
  const html = render(node).container.innerHTML;
  cleanup();
  return html;
};

const fills = (code: string) => {
  const { container } = render(<Portrait name="alice" code={code} />);
  const svg = container.querySelector("svg")!;
  const [disc, skin] = svg.querySelectorAll("circle");
  const [coat, hair] = svg.querySelectorAll(":scope > path");
  const found = {
    portrait: svg.getAttribute("data-portrait"),
    code: svg.getAttribute("data-portrait-code"),
    disc: disc!.getAttribute("fill"),
    coat: coat!.getAttribute("fill"),
    skin: skin!.getAttribute("fill"),
    hair: hair!.getAttribute("fill"),
    path: hair!.getAttribute("d"),
    glasses: svg.querySelector(":scope > g") !== null,
  };
  cleanup();
  return found;
};

/** Usernames until every one of the drawn looks has come up. */
function oneNamePerLook(): string[] {
  const names = new Map<string, string>();
  for (let i = 0; names.size < PORTRAIT_COUNT && i < 2000; i++) {
    const { container } = render(<Portrait name={`player${i}`} />);
    names.set(container.querySelector("svg")!.getAttribute("data-portrait")!, `player${i}`);
    cleanup();
  }
  return [...names.values()];
}

describe("a chosen portrait", () => {
  it("draws the parts the code names", () => {
    expect(fills("0.0.0.0.0.0")).toMatchObject({
      portrait: "custom", code: "0.0.0.0.0.0", disc: "#c9963a", coat: "#3d2c22", skin: "#d9a77e", hair: "#3d2c22", glasses: false,
      path: "M19 23c0-8 5-12 11-12s11 4 11 12c-3-4-7-6-11-6s-8 2-11 6z",
    });
    expect(fills("13.12.8.6.9.1")).toMatchObject({
      portrait: "custom", code: "13.12.8.6.9.1", disc: "#8f5a3a", coat: "#40281a", skin: "#5c3825", hair: "#0b0f12", glasses: true,
      path: "M17 40c-3-14-1-30 13-30s16 16 13 30l-4-1c2-9 1-19-9-20-10 1-11 11-9 20z",
    });
  });

  it.each([null, undefined, "", "junk", "14.0.0.0.0.0"])("draws the automatic portrait for %s", (code) => {
    expect(markup(<Portrait name="alice" code={code} />)).toBe(markup(<Portrait name="alice" />));
  });
});

describe("the portrait options", () => {
  it("has as many of each part as the shared contract says, each with its own name and value", () => {
    for (const part of PORTRAIT_PARTS) {
      const options = PORTRAIT_OPTIONS[part];
      expect(options.length).toBe(PORTRAIT_OPTION_COUNTS[part]);
      expect(new Set(options.map((o) => o.name)).size).toBe(options.length);
      expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    }
  });

  // Stored codes hold these positions, so a change here redraws players' saved portraits.
  it("keeps every option at its number", () => {
    const pinned = Object.fromEntries(PORTRAIT_PARTS.map((part) => [part, PORTRAIT_OPTIONS[part].map((o) => o.value).join(" ")]));
    expect(pinned).toEqual({
      disc: "#c9963a #8a3345 #1f6f5c #5b4a7a #2a5f8f #46525a #1b6e78 #7a5a24 #33506b #6b2433 #2a8a5a #3f3a66 #1f4687 #8f5a3a",
      coat: "#3d2c22 #40131d #0f3d33 #2c2540 #162f48 #1e252a #0c3d45 #14181b #8a3345 #0f4029 #c9963a #112a55 #40281a",
      skin: "#d9a77e #f3d9c0 #7a4a2e #e8c4a2 #f0d2b6 #e2b998 #c68a5e #8d5a3a #5c3825",
      hair: "short bob crop swept parted tall long",
      hairColour: "#3d2c22 #14181b #17110d #c9963a #6b4a2a #8d9ca6 #2b1a12 #a3532b #46525a #0b0f12",
      detail: "none glasses beard band cap shades hat",
    });
  });

  it("can write every drawn look as a choice that draws the same picture", () => {
    const names = oneNamePerLook();
    expect(names.length).toBe(PORTRAIT_COUNT);
    for (const name of names) {
      const code = formatPortrait(automaticPortrait(name));
      expect(parsePortrait(code)).not.toBeNull();
      const strip = (html: string) => html.replace(/ data-portrait(-code)?="[^"]*"/g, "");
      expect(strip(markup(<Portrait name={name} code={code} />))).toBe(strip(markup(<Portrait name={name} />)));
    }
  });
});
