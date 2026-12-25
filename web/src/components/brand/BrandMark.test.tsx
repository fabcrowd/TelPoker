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

  it("draws the body in one brass, both halves alike, then the lid and the stem in the lighter brass", () => {
    const { container } = render(<BrandMark />);
    const parts = [...container.querySelectorAll("path")].map((path) => [path.getAttribute("fill"), path.getAttribute("d")]);
    expect(parts).toEqual([
      ["var(--brass-500)", MARK_SHADE],
      ["var(--brass-300)", MARK_LIGHT],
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
