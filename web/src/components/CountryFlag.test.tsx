import { COUNTRY_CODES } from "@telcoinpoker/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CountryFlag } from "./CountryFlag";
import { FLAG_LOADERS } from "./flagLoaders";

afterEach(cleanup);

describe("CountryFlag", () => {
  it("renders data-country and a name label for NL", async () => {
    render(<CountryFlag code="NL" />);
    const flag = screen.getByTestId("country-flag");
    expect(flag.getAttribute("data-country")).toBe("NL");
    expect(flag.getAttribute("role")).toBe("img");
    expect(flag.getAttribute("aria-label")).toBe("Netherlands");
    await waitFor(() => expect(flag.querySelectorAll("svg")).toHaveLength(1));
  });

  it("shows the new flag, never the old one, when the code changes", async () => {
    const { rerender } = render(<CountryFlag code="NL" />);
    const flag = screen.getByTestId("country-flag");
    await waitFor(() => expect(flag.querySelector("svg")).not.toBeNull());
    const dutch = flag.innerHTML;
    rerender(<CountryFlag code="US" />);
    expect(flag.innerHTML).not.toBe(dutch);
    await waitFor(() => expect(flag.querySelector("svg")).not.toBeNull());
    expect(flag.innerHTML).not.toBe(dutch);
  });

  it("renders nothing for an unknown code", () => {
    const { container } = render(<CountryFlag code="XX" />);
    expect(container.innerHTML).toBe("");
  });

  it("has an SVG for every country a player can pick", async () => {
    const files = await Promise.all(COUNTRY_CODES.map((code) => FLAG_LOADERS[code]()));
    expect(files.every((f) => f.default.startsWith("<svg") && f.default.includes("viewBox"))).toBe(true);
  });
});
