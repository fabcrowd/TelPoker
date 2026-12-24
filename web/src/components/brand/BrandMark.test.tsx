import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BrandLockup, BrandMark, MARK_LIGHT, MARK_SHADE } from "../../app/BrandMark";

afterEach(cleanup);

describe("BrandMark", () => {
  it("is decorative, and takes a size", () => {
    const { container, rerender } = render(<BrandMark />);
    const svg = (): SVGSVGElement | null => container.querySelector("svg");
    expect(svg()?.getAttribute("aria-hidden")).toBe("true");
    expect(svg()?.getAttribute("width")).toBe("28");
    rerender(<BrandMark size={96} />);
    expect(svg()?.getAttribute("width")).toBe("96");
  });

  it("draws the body, then the lid and the stem, in the ink of the text around it, so the mark and the name are one color", () => {
    const { container } = render(<BrandMark />);
    const parts = [...container.querySelectorAll("path")].map((path) => [path.getAttribute("fill"), path.getAttribute("d")]);
    expect(parts).toEqual([
      ["currentColor", MARK_SHADE],
      ["currentColor", MARK_LIGHT],
    ]);
  });
});

describe("BrandLockup", () => {
  it.each(["horizontal", "stacked"] as const)("names a link TelcoinPoker in its %s form", (form) => {
    render(
      <a href="/">
        <BrandLockup form={form} />
      </a>,
    );
    expect(screen.getByRole("link", { name: "TelcoinPoker" })).not.toBeNull();
  });
});
